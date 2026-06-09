import { Request, Response } from 'express';
import { gmail_v1, sheets_v4 } from 'googleapis';
import Anthropic from '@anthropic-ai/sdk';
import { StateStore } from './state';
import { fetchMessage } from './ingest';
import { extractFromEmail } from './extractor';
import { appendRow } from './writer';
import { ApplicationRow } from './types';

interface PubSubEnvelope {
  message: {
    data: string;
    messageId: string;
    publishTime: string;
  };
  subscription: string;
}

async function processNotification(
  data: { historyId: string; emailAddress: string },
  gmailClient: gmail_v1.Gmail,
  sheetsClient: sheets_v4.Sheets,
  anthropicClient: Anthropic,
  store: StateStore,
  userId: string
): Promise<void> {
  const storedHistoryId = store.getHistoryId(userId);

  let historyResponse;
  try {
    historyResponse = await gmailClient.users.history.list({
      userId,
      startHistoryId: storedHistoryId ?? data.historyId,
      historyTypes: ['messageAdded'],
    });
  } catch (err) {
    console.error('history.list failed:', err);
    return;
  }

  const historyItems = historyResponse.data.history ?? [];
  const messageIds: string[] = [];
  for (const item of historyItems) {
    for (const added of item.messagesAdded ?? []) {
      if (added.message?.id) messageIds.push(added.message.id);
    }
  }

  let batchFullyProcessed = true;

  for (const messageId of messageIds) {
    if (store.isProcessed(messageId)) continue;

    let email;
    try {
      email = await fetchMessage(gmailClient, userId, messageId);
    } catch (err) {
      console.error(`Failed to fetch message ${messageId}:`, err);
      batchFullyProcessed = false;
      continue;
    }

    let result;
    try {
      result = await extractFromEmail(anthropicClient, email.from, email.subject, email.plainBody);
    } catch (err) {
      console.error(`LLM extraction failed for ${messageId}:`, err);
      batchFullyProcessed = false;
      continue;
    }

    if (!result.is_application) {
      store.markProcessed(messageId);
      continue;
    }

    const row: ApplicationRow = {
      dateApplied: email.dateApplied,
      company: result.company,
      role: result.role,
      jobId: result.job_id,
      recruiterName: result.recruiter_name,
      recruiterEmail: result.recruiter_email,
      companyDetails: result.company_details,
      notes: result.notes,
      from: email.from,
      emailLink: `https://mail.google.com/mail/u/0/#all/${messageId}`,
      status: 'Applied',
    };

    try {
      await appendRow(sheetsClient, row);
    } catch (err) {
      console.error(`Failed to write row for ${messageId}:`, err);
      batchFullyProcessed = false;
      continue;
    }

    store.markProcessed(messageId);
  }

  if (batchFullyProcessed) {
    store.setHistoryId(userId, data.historyId);
  }
}

export function createWebhookHandler(
  gmailClient: gmail_v1.Gmail,
  sheetsClient: sheets_v4.Sheets,
  anthropicClient: Anthropic,
  store: StateStore,
  userId: string
): (req: Request, res: Response) => void {
  return (req: Request, res: Response): void => {
    const envelope = req.body as PubSubEnvelope;

    if (!envelope?.message?.data || !envelope?.message?.messageId) {
      console.error('Malformed Pub/Sub message:', JSON.stringify(req.body));
      res.sendStatus(200);
      return;
    }

    const pubsubMsgId = 'pubsub:' + envelope.message.messageId;
    if (store.isProcessed(pubsubMsgId)) {
      res.sendStatus(200);
      return;
    }

    res.sendStatus(200);

    setImmediate(() => {
      let data: { historyId: string; emailAddress: string };
      try {
        data = JSON.parse(Buffer.from(envelope.message.data, 'base64').toString());
      } catch (err) {
        console.error('Failed to decode Pub/Sub message data:', err);
        return;
      }

      processNotification(data, gmailClient, sheetsClient, anthropicClient, store, userId)
        .then(() => {
          store.markProcessed(pubsubMsgId);
        })
        .catch((err) => console.error('webhook processing error', err));
    });
  };
}

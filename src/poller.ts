import { gmail_v1, sheets_v4 } from 'googleapis';
import Anthropic from '@anthropic-ai/sdk';
import { StateStore } from './state';
import { listMessageIds, fetchMessage } from './ingest';
import { extractFromEmail } from './extractor';
import { appendRow } from './writer';
import { ApplicationRow } from './types';

export async function runPollCycle(
  gmailClient: gmail_v1.Gmail,
  sheetsClient: sheets_v4.Sheets,
  anthropicClient: Anthropic,
  store: StateStore,
  userId: string
): Promise<void> {
  const messageIds = await listMessageIds(
    gmailClient,
    userId,
    'newer_than:2d category:updates OR category:primary'
  );

  for (const messageId of messageIds) {
    if (store.isProcessed(messageId)) continue;

    let email;
    try {
      email = await fetchMessage(gmailClient, userId, messageId);
    } catch (err) {
      console.error(`Failed to fetch message ${messageId}:`, err);
      continue;
    }

    let result;
    try {
      result = await extractFromEmail(anthropicClient, email.from, email.subject, email.plainBody);
    } catch (err) {
      console.error(`LLM extraction failed for message ${messageId}:`, err);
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
      console.error(`Failed to write row for message ${messageId}:`, err);
      continue;
    }

    store.markProcessed(messageId);
  }
}

export function startPoller(
  gmailClient: gmail_v1.Gmail,
  sheetsClient: sheets_v4.Sheets,
  anthropicClient: Anthropic,
  store: StateStore,
  userId: string
): () => void {
  runPollCycle(gmailClient, sheetsClient, anthropicClient, store, userId).catch(console.error);
  const interval = setInterval(() => {
    runPollCycle(gmailClient, sheetsClient, anthropicClient, store, userId).catch(console.error);
  }, 2 * 60 * 1000);
  return () => clearInterval(interval);
}

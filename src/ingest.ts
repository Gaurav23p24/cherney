import { gmail_v1 } from 'googleapis';
import { NormalizedEmail } from './types';

function decodeBase64Url(encoded: string): string {
  return Buffer.from(encoded, 'base64url').toString('utf-8');
}

function extractPlainBody(payload: gmail_v1.Schema$MessagePart): string {
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (payload.parts) {
    for (const part of payload.parts) {
      const result = extractPlainBody(part);
      if (result) return result;
    }
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  return '';
}

export async function listMessageIds(
  client: gmail_v1.Gmail,
  userId: string,
  query: string
): Promise<string[]> {
  const response = await client.users.messages.list({ userId, q: query });
  const messages = response.data.messages ?? [];
  return messages.map((m) => m.id ?? '').filter(Boolean);
}

export async function fetchMessage(
  client: gmail_v1.Gmail,
  userId: string,
  messageId: string
): Promise<NormalizedEmail> {
  const response = await client.users.messages.get({ userId, id: messageId, format: 'full' });
  const data = response.data;
  const headers = data.payload?.headers ?? [];

  const getHeader = (name: string): string => {
    const h = headers.find((h) => h.name?.toLowerCase() === name.toLowerCase());
    return h?.value ?? '';
  };

  const from = getHeader('From');
  const subject = getHeader('Subject');
  const dateHeader = getHeader('Date');

  let dateApplied = '';
  if (dateHeader) {
    dateApplied = new Date(dateHeader).toISOString().slice(0, 10);
  } else if (data.internalDate) {
    dateApplied = new Date(Number(data.internalDate)).toISOString().slice(0, 10);
  }

  const rawBody = data.payload ? extractPlainBody(data.payload) : '';
  const plainBody = rawBody.slice(0, 6000);

  return {
    messageId,
    threadId: data.threadId ?? '',
    from,
    subject,
    plainBody,
    dateApplied,
  };
}

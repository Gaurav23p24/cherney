import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createWebhookHandler } from '../src/webhook';

function makeStoreMock() {
  const processed = new Set<string>();
  return {
    isProcessed: vi.fn((id: string) => processed.has(id)),
    markProcessed: vi.fn((id: string) => { processed.add(id); }),
    getHistoryId: vi.fn(() => null),
    setHistoryId: vi.fn(),
    close: vi.fn(),
  };
}

function makeGmailMock() {
  return {
    users: {
      history: { list: vi.fn().mockResolvedValue({ data: { history: [] } }) },
      messages: { get: vi.fn() },
    },
  };
}

function makePubSubBody(data: object, pubsubMessageId = 'ps-msg-1') {
  return {
    message: {
      data: Buffer.from(JSON.stringify(data)).toString('base64'),
      messageId: pubsubMessageId,
      publishTime: new Date().toISOString(),
    },
    subscription: 'projects/test/subscriptions/gmail-sub',
  };
}

function buildApp(store = makeStoreMock(), gmail = makeGmailMock()) {
  const sheets = { spreadsheets: { values: { append: vi.fn() } } };
  const anthropic = { messages: { create: vi.fn() } };

  const app = express();
  app.use(express.json());
  app.post('/gmail/webhook', createWebhookHandler(
    gmail as any, sheets as any, anthropic as any, store as any, 'me'
  ));
  app.get('/health', (_req, res) => res.sendStatus(200));
  return { app, store, gmail, sheets, anthropic };
}

describe('webhook', () => {
  it('returns 200 immediately (ACK fast)', async () => {
    const { app, gmail } = buildApp();
    // Make history.list take 500ms — response must come back before that
    gmail.users.history.list.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ data: { history: [] } }), 500))
    );

    const body = makePubSubBody({ historyId: '1234', emailAddress: 'user@example.com' });

    const start = Date.now();
    const res = await request(app).post('/gmail/webhook').send(body);
    const elapsed = Date.now() - start;

    expect(res.status).toBe(200);
    expect(elapsed).toBeLessThan(400);
  });

  it('deduplicates Pub/Sub re-deliveries', async () => {
    const { app, gmail } = buildApp();
    const body = makePubSubBody({ historyId: '1234', emailAddress: 'user@example.com' }, 'ps-dup-1');

    await request(app).post('/gmail/webhook').send(body);
    // Small delay to let setImmediate run
    await new Promise((r) => setTimeout(r, 50));
    await request(app).post('/gmail/webhook').send(body);
    await new Promise((r) => setTimeout(r, 50));

    expect(gmail.users.history.list).toHaveBeenCalledTimes(1);
  });

  it('returns 200 on malformed body without calling Gmail', async () => {
    const { app, gmail } = buildApp();

    const res = await request(app).post('/gmail/webhook').send({ bad: 'data' });

    expect(res.status).toBe(200);
    expect(gmail.users.history.list).not.toHaveBeenCalled();
  });

  it('health endpoint returns 200', async () => {
    const { app } = buildApp();
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
  });

  it('does not advance cursor when message fails mid-batch', async () => {
    const store = makeStoreMock();
    const gmail = makeGmailMock();

    // history.list returns one message
    gmail.users.history.list.mockResolvedValue({
      data: {
        history: [{
          messagesAdded: [{ message: { id: 'gmail-msg-fail' } }]
        }]
      }
    });
    // messages.get throws
    gmail.users.messages.get = vi.fn().mockRejectedValue(new Error('fetch failed'));

    const { app } = buildApp(store, gmail);
    const body = makePubSubBody({ historyId: '9999', emailAddress: 'user@example.com' }, 'ps-fail-1');

    await request(app).post('/gmail/webhook').send(body);
    await new Promise((r) => setTimeout(r, 100)); // let setImmediate + async work run

    expect(store.setHistoryId).not.toHaveBeenCalled();
  });

  it('does not advance cursor when Sheets write fails', async () => {
    const store = makeStoreMock();
    const gmail = {
      users: {
        history: {
          list: vi.fn().mockResolvedValue({
            data: {
              history: [{
                messagesAdded: [{ message: { id: 'gmail-msg-sheets-fail' } }]
              }]
            }
          })
        },
        messages: {
          get: vi.fn().mockResolvedValue({
            data: {
              id: 'gmail-msg-sheets-fail',
              threadId: 'thread-1',
              internalDate: '1705276800000',
              payload: {
                headers: [
                  { name: 'From', value: 'hr@acme.com' },
                  { name: 'Subject', value: 'Application received' },
                  { name: 'Date', value: 'Mon, 15 Jan 2024 00:00:00 +0000' },
                ],
                mimeType: 'text/plain',
                body: { data: Buffer.from('Your application was received').toString('base64url') },
              },
            },
          })
        },
      },
    };

    const sheets = { spreadsheets: { values: { append: vi.fn().mockRejectedValue(new Error('Sheets API error')) } } };
    const anthropic = {
      messages: {
        create: vi.fn().mockResolvedValue({
          content: [{ type: 'text', text: JSON.stringify({
            is_application: true, company: 'ACME', role: 'Engineer',
            job_id: '', recruiter_name: '', recruiter_email: '', company_details: '', notes: ''
          }) }],
        }),
      },
    };

    const app2 = express();
    app2.use(express.json());
    app2.post('/gmail/webhook', createWebhookHandler(
      gmail as any, sheets as any, anthropic as any, store as any, 'me'
    ));

    const body = makePubSubBody({ historyId: '8888', emailAddress: 'user@example.com' }, 'ps-sheets-fail-1');
    await request(app2).post('/gmail/webhook').send(body);
    await new Promise((r) => setTimeout(r, 200));

    expect(store.setHistoryId).not.toHaveBeenCalled();
  });
});

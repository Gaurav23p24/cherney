import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { listMessageIds, fetchMessage } from '../src/ingest';
import { runPollCycle } from '../src/poller';
import { openStateStore } from '../src/state';

function makeGmailMock() {
  return {
    users: {
      messages: {
        list: vi.fn(),
        get: vi.fn(),
      },
    },
  };
}

function makeBase64UrlPart(text: string) {
  return Buffer.from(text).toString('base64url');
}

describe('listMessageIds', () => {
  it('returns message IDs', async () => {
    const gmail = makeGmailMock();
    gmail.users.messages.list.mockResolvedValue({
      data: { messages: [{ id: 'abc' }, { id: 'def' }] },
    });

    const ids = await listMessageIds(gmail as any, 'me', 'newer_than:2d');
    expect(ids).toEqual(['abc', 'def']);
  });

  it('returns empty array when no messages', async () => {
    const gmail = makeGmailMock();
    gmail.users.messages.list.mockResolvedValue({ data: {} });

    const ids = await listMessageIds(gmail as any, 'me', 'newer_than:2d');
    expect(ids).toEqual([]);
  });
});

describe('fetchMessage', () => {
  it('normalizes message correctly', async () => {
    const gmail = makeGmailMock();
    gmail.users.messages.get.mockResolvedValue({
      data: {
        id: 'msg-1',
        threadId: 'thread-1',
        internalDate: '1705276800000',
        payload: {
          headers: [
            { name: 'From', value: 'sender@example.com' },
            { name: 'Subject', value: 'Test Subject' },
            { name: 'Date', value: 'Mon, 15 Jan 2024 00:00:00 +0000' },
          ],
          mimeType: 'text/plain',
          body: { data: makeBase64UrlPart('Hello world') },
        },
      },
    });

    const email = await fetchMessage(gmail as any, 'me', 'msg-1');

    expect(email.from).toBe('sender@example.com');
    expect(email.subject).toBe('Test Subject');
    expect(email.plainBody).toBe('Hello world');
    expect(email.dateApplied).toBe('2024-01-15');
    expect(email.messageId).toBe('msg-1');
  });

  it('truncates plainBody to 6000 chars', async () => {
    const gmail = makeGmailMock();
    const longText = 'a'.repeat(8000);
    gmail.users.messages.get.mockResolvedValue({
      data: {
        id: 'msg-2',
        threadId: 'thread-2',
        internalDate: '1705276800000',
        payload: {
          headers: [],
          mimeType: 'text/plain',
          body: { data: makeBase64UrlPart(longText) },
        },
      },
    });

    const email = await fetchMessage(gmail as any, 'me', 'msg-2');
    expect(email.plainBody.length).toBe(6000);
  });
});

describe('runPollCycle', () => {
  let store: ReturnType<typeof openStateStore>;

  beforeEach(() => {
    store = openStateStore(':memory:');
    process.env.SHEET_ID = 'test-sheet-id';
  });

  afterEach(() => {
    store.close();
  });

  it('skips already-processed messages (dedup)', async () => {
    store.markProcessed('msg-1');

    const gmail = makeGmailMock();
    gmail.users.messages.list.mockResolvedValue({
      data: { messages: [{ id: 'msg-1' }] },
    });

    const sheets = { spreadsheets: { values: { append: vi.fn() } } };
    const anthropic = { messages: { create: vi.fn() } };

    await runPollCycle(gmail as any, sheets as any, anthropic as any, store, 'me');

    expect(gmail.users.messages.get).not.toHaveBeenCalled();
    expect(sheets.spreadsheets.values.append).not.toHaveBeenCalled();
  });

  it('writes exactly one row for a new application email', async () => {
    const gmail = makeGmailMock();
    gmail.users.messages.list.mockResolvedValue({
      data: { messages: [{ id: 'msg-2' }] },
    });
    gmail.users.messages.get.mockResolvedValue({
      data: {
        id: 'msg-2',
        threadId: 'thread-2',
        internalDate: '1705276800000',
        payload: {
          headers: [
            { name: 'From', value: 'hr@acme.com' },
            { name: 'Subject', value: 'Application received' },
            { name: 'Date', value: 'Mon, 15 Jan 2024 00:00:00 +0000' },
          ],
          mimeType: 'text/plain',
          body: { data: Buffer.from('Your application has been received').toString('base64url') },
        },
      },
    });

    const sheets = { spreadsheets: { values: { append: vi.fn().mockResolvedValue({}) } } };
    const anthropic = {
      messages: {
        create: vi.fn().mockResolvedValue({
          content: [{
            type: 'text',
            text: JSON.stringify({
              is_application: true,
              company: 'ACME',
              role: 'Engineer',
              job_id: '',
              recruiter_name: '',
              recruiter_email: '',
              company_details: '',
              notes: '',
            }),
          }],
        }),
      },
    };

    await runPollCycle(gmail as any, sheets as any, anthropic as any, store, 'me');

    expect(sheets.spreadsheets.values.append).toHaveBeenCalledOnce();
    expect(store.isProcessed('msg-2')).toBe(true);
  });

  it('marks non-application emails processed but does not write row', async () => {
    const gmail = makeGmailMock();
    gmail.users.messages.list.mockResolvedValue({
      data: { messages: [{ id: 'msg-3' }] },
    });
    gmail.users.messages.get.mockResolvedValue({
      data: {
        id: 'msg-3',
        threadId: 'thread-3',
        internalDate: '1705276800000',
        payload: {
          headers: [
            { name: 'From', value: 'jobs@linkedin.com' },
            { name: 'Subject', value: '10 jobs for you' },
          ],
          mimeType: 'text/plain',
          body: { data: Buffer.from('Check out these jobs').toString('base64url') },
        },
      },
    });

    const sheets = { spreadsheets: { values: { append: vi.fn() } } };
    const anthropic = {
      messages: {
        create: vi.fn().mockResolvedValue({
          content: [{
            type: 'text',
            text: JSON.stringify({
              is_application: false,
              company: '', role: '', job_id: '',
              recruiter_name: '', recruiter_email: '',
              company_details: '', notes: '',
            }),
          }],
        }),
      },
    };

    await runPollCycle(gmail as any, sheets as any, anthropic as any, store, 'me');

    expect(sheets.spreadsheets.values.append).not.toHaveBeenCalled();
    expect(store.isProcessed('msg-3')).toBe(true);
  });

  it('does not mark processed when LLM fails', async () => {
    const gmail = makeGmailMock();
    gmail.users.messages.list.mockResolvedValue({
      data: { messages: [{ id: 'msg-4' }] },
    });
    gmail.users.messages.get.mockResolvedValue({
      data: {
        id: 'msg-4',
        threadId: 'thread-4',
        internalDate: '1705276800000',
        payload: {
          headers: [
            { name: 'From', value: 'hr@acme.com' },
            { name: 'Subject', value: 'Application' },
          ],
          mimeType: 'text/plain',
          body: { data: Buffer.from('body').toString('base64url') },
        },
      },
    });

    const sheets = { spreadsheets: { values: { append: vi.fn() } } };
    const anthropic = {
      messages: {
        create: vi.fn().mockResolvedValue({
          content: [{ type: 'text', text: 'invalid json response' }],
        }),
      },
    };

    await runPollCycle(gmail as any, sheets as any, anthropic as any, store, 'me');

    expect(sheets.spreadsheets.values.append).not.toHaveBeenCalled();
    expect(store.isProcessed('msg-4')).toBe(false);
  });
});

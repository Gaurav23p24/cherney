import { describe, it, expect, vi, beforeEach } from 'vitest';
import { appendRow } from '../src/writer';
import { ApplicationRow } from '../src/types';

const makeSheetsMock = (appendFn = vi.fn().mockResolvedValue({})) => ({
  spreadsheets: {
    values: {
      append: appendFn,
    },
  },
});

const sampleRow: ApplicationRow = {
  dateApplied: '2024-01-15',
  company: 'Acme Corp',
  role: 'Software Engineer',
  jobId: 'GH-12345',
  recruiterName: 'Jane Doe',
  recruiterEmail: 'jane@acme.com',
  companyDetails: 'Great company',
  notes: 'Referred by friend',
  from: 'no-reply@greenhouse.io',
  emailLink: 'https://mail.google.com/mail/u/0/#all/abc123',
  status: 'Applied',
};

describe('appendRow', () => {
  beforeEach(() => {
    process.env.SHEET_ID = 'test-sheet-id';
    process.env.SHEET_NAME = 'Applications';
  });

  it('calls append with correct column order', async () => {
    const appendFn = vi.fn().mockResolvedValue({});
    const client = makeSheetsMock(appendFn) as any;

    await appendRow(client, sampleRow);

    expect(appendFn).toHaveBeenCalledOnce();
    const call = appendFn.mock.calls[0][0];
    expect(call.requestBody.values[0]).toEqual([
      '2024-01-15',
      'Acme Corp',
      'Software Engineer',
      'GH-12345',
      'Jane Doe',
      'jane@acme.com',
      'Great company',
      'Referred by friend',
      'no-reply@greenhouse.io',
      'https://mail.google.com/mail/u/0/#all/abc123',
      'Applied',
    ]);
    expect(call.range).toContain('!A:K');
    expect(call.valueInputOption).toBe('USER_ENTERED');
  });

  it('sends empty strings for unknown optional fields', async () => {
    const appendFn = vi.fn().mockResolvedValue({});
    const client = makeSheetsMock(appendFn) as any;

    const rowWithBlanks: ApplicationRow = {
      ...sampleRow,
      jobId: '',
      recruiterName: '',
      recruiterEmail: '',
      companyDetails: '',
      notes: '',
    };

    await appendRow(client, rowWithBlanks);

    const values = appendFn.mock.calls[0][0].requestBody.values[0];
    expect(values[3]).toBe('');
    expect(values[4]).toBe('');
    expect(values[5]).toBe('');
    expect(values[6]).toBe('');
    expect(values[7]).toBe('');
  });

  it('propagates API errors', async () => {
    const appendFn = vi.fn().mockRejectedValue(new Error('API error'));
    const client = makeSheetsMock(appendFn) as any;

    await expect(appendRow(client, sampleRow)).rejects.toThrow('API error');
  });
});

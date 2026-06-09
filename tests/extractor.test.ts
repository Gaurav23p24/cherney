import { describe, it, expect, vi } from 'vitest';
import { extractFromEmail } from '../src/extractor';

function makeAnthropicMock(responseText: string) {
  return {
    messages: {
      create: vi.fn().mockResolvedValue({
        content: [{ type: 'text', text: responseText }],
      }),
    },
  };
}

describe('extractFromEmail', () => {
  it('detects Greenhouse application confirmation', async () => {
    const json = JSON.stringify({
      is_application: true,
      company: 'Acme Corp',
      role: 'Software Engineer',
      job_id: 'GH-12345',
      recruiter_name: '',
      recruiter_email: '',
      company_details: '',
      notes: '',
    });
    const client = makeAnthropicMock(json) as any;

    const result = await extractFromEmail(
      client,
      'no-reply@greenhouse.io',
      'Your application to Acme Corp has been received',
      'Thank you for applying to the Software Engineer role at Acme Corp. Application ID: GH-12345.'
    );

    expect(result.is_application).toBe(true);
    expect(result.company).toBe('Acme Corp');
    expect(result.role).toBe('Software Engineer');
    expect(result.job_id).toBe('GH-12345');
  });

  it('detects Workday application confirmation', async () => {
    const json = JSON.stringify({
      is_application: true,
      company: 'TechCo',
      role: 'Product Manager',
      job_id: 'WD-9999',
      recruiter_name: '',
      recruiter_email: '',
      company_details: '',
      notes: '',
    });
    const client = makeAnthropicMock(json) as any;

    const result = await extractFromEmail(
      client,
      'workday@myworkday.com',
      'Application Submitted - Product Manager at TechCo',
      'Your application for Product Manager at TechCo (Req ID: WD-9999) has been submitted.'
    );

    expect(result.is_application).toBe(true);
    expect(result.role).toBe('Product Manager');
  });

  it('detects direct company application confirmation', async () => {
    const json = JSON.stringify({
      is_application: true,
      company: 'BigCo',
      role: 'Data Engineer',
      job_id: '',
      recruiter_name: '',
      recruiter_email: '',
      company_details: '',
      notes: '',
    });
    const client = makeAnthropicMock(json) as any;

    const result = await extractFromEmail(
      client,
      'careers@bigco.com',
      'We received your application',
      'Hi Jane, we received your application for the Data Engineer position.'
    );

    expect(result.is_application).toBe(true);
  });

  it('returns is_application=false for job recommendation email', async () => {
    const json = JSON.stringify({
      is_application: false,
      company: '',
      role: '',
      job_id: '',
      recruiter_name: '',
      recruiter_email: '',
      company_details: '',
      notes: '',
    });
    const client = makeAnthropicMock(json) as any;

    const result = await extractFromEmail(
      client,
      'jobs-noreply@linkedin.com',
      '10 new jobs for you based on your profile',
      'Based on your profile, here are 10 jobs you might like...'
    );

    expect(result.is_application).toBe(false);
  });

  it('returns is_application=false for rejection email', async () => {
    const json = JSON.stringify({
      is_application: false,
      company: '',
      role: '',
      job_id: '',
      recruiter_name: '',
      recruiter_email: '',
      company_details: '',
      notes: '',
    });
    const client = makeAnthropicMock(json) as any;

    const result = await extractFromEmail(
      client,
      'no-reply@greenhouse.io',
      'Your application status at WidgetCorp',
      'After careful consideration, we have decided to move forward with other candidates.'
    );

    expect(result.is_application).toBe(false);
  });

  it('throws when LLM returns invalid JSON', async () => {
    const client = makeAnthropicMock('sorry I cannot help with that') as any;

    await expect(
      extractFromEmail(client, 'a@b.com', 'test', 'body')
    ).rejects.toThrow();
  });

  it('normalizes missing string fields to empty string', async () => {
    const json = JSON.stringify({ is_application: true });
    const client = makeAnthropicMock(json) as any;

    const result = await extractFromEmail(client, 'a@b.com', 'test', 'body');

    expect(result.company).toBe('');
    expect(result.role).toBe('');
    expect(result.job_id).toBe('');
    expect(result.recruiter_name).toBe('');
    expect(result.recruiter_email).toBe('');
    expect(result.company_details).toBe('');
    expect(result.notes).toBe('');
  });

  it('throws with logging when LLM returns empty content array', async () => {
    const client = {
      messages: {
        create: vi.fn().mockResolvedValue({ content: [] }),
      },
    };

    await expect(
      extractFromEmail(client as any, 'a@b.com', 'test', 'body')
    ).rejects.toThrow('LLM returned empty content');
  });
});

import Anthropic from '@anthropic-ai/sdk';
import { ExtractionResult } from './types';

const SYSTEM_PROMPT = `You are an email classifier. Given an email, determine whether it is a job application submission confirmation.

Respond with ONLY a valid JSON object matching this schema:
{
  "is_application": boolean,
  "company": string,
  "role": string,
  "job_id": string,
  "recruiter_name": string,
  "recruiter_email": string,
  "company_details": string,
  "notes": string
}

Rules:
- is_application is true ONLY if the email confirms the user submitted a job application (e.g. "We received your application", "Your application has been submitted").
- is_application is false for: job recommendations, interview invites, rejections, newsletters, marketing, security notices, or anything not an application submission confirmation.
- For all fields other than is_application: if the value is unknown or not present, use an empty string "".
- Do not include any text outside the JSON object.`;

export async function extractFromEmail(
  client: Anthropic,
  from: string,
  subject: string,
  body: string
): Promise<ExtractionResult> {
  const userMessage = `From: ${from}\nSubject: ${subject}\n\n${body}`;

  const response = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 512,
    temperature: 0,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: userMessage }],
  });

  const rawText = (response.content.length > 0 && response.content[0].type === 'text')
    ? response.content[0].text
    : '';

  if (!rawText) {
    console.error('LLM returned empty content:', JSON.stringify(response.content));
    throw new Error('LLM returned empty content');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    console.error('LLM returned unparseable JSON:', rawText);
    throw new Error(`LLM returned unparseable JSON: ${rawText}`);
  }

  if (typeof parsed !== 'object' || parsed === null || typeof (parsed as Record<string, unknown>).is_application !== 'boolean') {
    console.error('LLM returned invalid JSON schema:', rawText);
    throw new Error('LLM returned invalid JSON schema');
  }

  const obj = parsed as Record<string, unknown>;
  const strField = (key: string): string => {
    const val = obj[key];
    return typeof val === 'string' ? val : '';
  };

  return {
    is_application: obj.is_application as boolean,
    company: strField('company'),
    role: strField('role'),
    job_id: strField('job_id'),
    recruiter_name: strField('recruiter_name'),
    recruiter_email: strField('recruiter_email'),
    company_details: strField('company_details'),
    notes: strField('notes'),
  };
}

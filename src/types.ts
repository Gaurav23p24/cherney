export interface ExtractionResult {
  is_application: boolean;
  company: string;
  role: string;
  job_id: string;
  recruiter_name: string;
  recruiter_email: string;
  company_details: string;
  notes: string;
}

export interface NormalizedEmail {
  messageId: string;
  threadId: string;
  from: string;
  subject: string;
  plainBody: string;
  dateApplied: string;
}

export interface ApplicationRow {
  dateApplied: string;
  company: string;
  role: string;
  jobId: string;
  recruiterName: string;
  recruiterEmail: string;
  companyDetails: string;
  notes: string;
  from: string;
  emailLink: string;
  status: string;
}

import { sheets_v4 } from 'googleapis';
import { ApplicationRow } from './types';

export async function appendRow(
  client: sheets_v4.Sheets,
  row: ApplicationRow
): Promise<void> {
  const sheetId = process.env.SHEET_ID;
  if (!sheetId) throw new Error('Missing required environment variable: SHEET_ID');
  const sheetName = process.env.SHEET_NAME ?? 'Applications';

  const values = [
    row.dateApplied,
    row.company,
    row.role,
    row.jobId,
    row.recruiterName,
    row.recruiterEmail,
    row.companyDetails,
    row.notes,
    row.from,
    row.emailLink,
    row.status,
  ];

  await client.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: `${sheetName}!A:K`,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [values] },
  });
}

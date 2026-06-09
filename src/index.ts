import express from 'express';
import { google } from 'googleapis';
import Anthropic from '@anthropic-ai/sdk';
import { openStateStore } from './state';
import { createWebhookHandler } from './webhook';
import { scheduleDailyWatch } from './cron';

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

const PORT = process.env.PORT ?? '8080';
const SQLITE_PATH = process.env.SQLITE_PATH ?? './data/state.db';
const USER_ID = process.env.GMAIL_USER_ID ?? 'me';
const PUBSUB_TOPIC = requireEnv('GMAIL_PUBSUB_TOPIC');

const auth = new google.auth.OAuth2(
  requireEnv('GOOGLE_CLIENT_ID'),
  requireEnv('GOOGLE_CLIENT_SECRET')
);
auth.setCredentials({ refresh_token: requireEnv('GOOGLE_REFRESH_TOKEN') });

const gmailClient = google.gmail({ version: 'v1', auth });
const sheetsClient = google.sheets({ version: 'v4', auth });
const anthropicClient = new Anthropic({ apiKey: requireEnv('ANTHROPIC_API_KEY') });

const store = openStateStore(SQLITE_PATH);

const app = express();
app.use(express.json());

app.post('/gmail/webhook', createWebhookHandler(gmailClient, sheetsClient, anthropicClient, store, USER_ID));
app.get('/health', (_req, res) => res.sendStatus(200));

app.listen(Number(PORT), () => {
  console.log(`Listening on port ${PORT}`);

  gmailClient.users.watch({
    userId: USER_ID,
    requestBody: { topicName: PUBSUB_TOPIC, labelIds: ['INBOX'] },
  }).catch((err) => console.error('Initial watch registration failed', err));

  scheduleDailyWatch(gmailClient, USER_ID, PUBSUB_TOPIC);
});

process.on('SIGTERM', () => {
  store.close();
  process.exit(0);
});

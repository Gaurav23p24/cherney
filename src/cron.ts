import { gmail_v1 } from 'googleapis';
import cron from 'node-cron';

export function scheduleDailyWatch(
  gmailClient: gmail_v1.Gmail,
  userId: string,
  topicName: string
): cron.ScheduledTask {
  const registerWatch = async (): Promise<void> => {
    try {
      const response = await gmailClient.users.watch({
        userId,
        requestBody: { topicName, labelIds: ['INBOX'] },
      });
      console.log('Gmail watch re-registered, expiration:', response.data.expiration);
    } catch (err) {
      console.error('Failed to re-register Gmail watch', err);
    }
  };

  return cron.schedule('0 2 * * *', () => {
    registerWatch().catch(console.error);
  });
}

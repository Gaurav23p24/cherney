import Database from 'better-sqlite3';
import * as fs from 'fs';
import * as path from 'path';

export interface StateStore {
  isProcessed(messageId: string): boolean;
  markProcessed(messageId: string): void;
  getHistoryId(userId: string): string | null;
  setHistoryId(userId: string, historyId: string): void;
  close(): void;
}

export function openStateStore(dbPath: string): StateStore {
  const dir = path.dirname(dbPath);
  if (dir && dir !== '.') {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);

  db.exec(`
    CREATE TABLE IF NOT EXISTS processed_messages (
      message_id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mailbox_state (
      user_id TEXT PRIMARY KEY,
      history_id TEXT NOT NULL
    );
  `);

  const stmtIsProcessed = db.prepare('SELECT 1 FROM processed_messages WHERE message_id = ?');
  const stmtMarkProcessed = db.prepare(
    'INSERT OR IGNORE INTO processed_messages (message_id, created_at) VALUES (?, ?)'
  );
  const stmtGetHistoryId = db.prepare('SELECT history_id FROM mailbox_state WHERE user_id = ?');
  const stmtSetHistoryId = db.prepare(
    'INSERT OR REPLACE INTO mailbox_state (user_id, history_id) VALUES (?, ?)'
  );

  return {
    isProcessed(messageId: string): boolean {
      return stmtIsProcessed.get(messageId) !== undefined;
    },
    markProcessed(messageId: string): void {
      stmtMarkProcessed.run(messageId, Date.now());
    },
    getHistoryId(userId: string): string | null {
      const row = stmtGetHistoryId.get(userId) as { history_id: string } | undefined;
      return row ? row.history_id : null;
    },
    setHistoryId(userId: string, historyId: string): void {
      stmtSetHistoryId.run(userId, historyId);
    },
    close(): void {
      db.close();
    },
  };
}

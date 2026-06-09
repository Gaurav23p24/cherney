# Bug Ledger

Append-only. Each entry: date · file:line · description · severity · root cause · fix / failed attempts.

---

## 2026-06-08 — REVIEWER session findings

### BUG-001 [CRITICAL] webhook.ts:97 — Cursor advances even when messages fail mid-batch

**File:line:** `src/webhook.ts:97`

**Description:** `store.setHistoryId(userId, data.historyId)` is called unconditionally after the `for (const messageId of messageIds)` loop completes, regardless of whether any messages in the batch threw errors and were `continue`d. If `fetchMessage` throws, or `extractFromEmail` throws (LLM failure), or `appendRow` throws for any message, that message is skipped via `continue` but is NOT marked processed. Yet the cursor still advances to `data.historyId`. On the next Pub/Sub re-delivery for the same batch, `processNotification` will call `history.list` starting from the newly-advanced cursor, so the previously-failed messages will not appear again, and they are permanently lost.

**Invariant violated:** PRD §5 "Cursor safety: persist `historyId` only after successful processing."

**Root cause:** `setHistoryId` is outside and after the for-loop with no failure-tracking flag. A failed message causes `continue` but doesn't prevent the cursor from advancing.

**Fix needed:** Track whether any message in the batch failed to process. Only advance the cursor if all messages succeeded (or were benign non-applications). If any message failed, skip the `setHistoryId` call so the batch is retried on next delivery.

**Failed attempts:** None yet.

---

### BUG-002 [CRITICAL] webhook.ts:116-122 — Pub/Sub message ID marked processed BEFORE background work fires; crash between lines 122 and setImmediate = silent data loss

**File:line:** `src/webhook.ts:122` and `src/webhook.ts:125`

**Description:** `store.markProcessed(pubsubMsgId)` is written to the SQLite DB synchronously at line 122, then the 200 is returned at line 123, and only then does `setImmediate` schedule the actual background processing at line 125. If the process crashes (OOM kill, Cloud Run cold restart, SIGKILL) after line 122 but before the `setImmediate` callback runs, the pubsubMsgId is permanently recorded as processed. On Pub/Sub re-delivery, line 117-119 will see it as already processed and return 200 immediately — silently discarding the notification. The Gmail messageIds were never marked processed so they won't help; the pubsubMsgId dedup gates the entire notification.

**Invariant violated:** PRD §5 "Cursor safety" and §2 step 8 "Mark messageId processed" — the marking happens before work, not after.

**Root cause:** The ACK-fast design marks the Pub/Sub envelope as processed before durable work, creating a window where a crash causes permanent data loss for that notification.

**Fix needed / trade-off:** The cleanest fix for v0 is to NOT mark the pubsubMsgId in the DB before work — instead, only mark it after the background job completes. But this means duplicate pubsubMsgId deliveries concurrent with a running job will both start processing, and the Gmail-level dedup (`isProcessed(messageId)`) must handle that (which it does, since it's `INSERT OR IGNORE`). Alternatively, use an in-memory `Set` for the pubsubMsgId dedup instead of the DB so a crash clears it; the downside is restarts re-process the notification (safe because of Gmail-level dedup).

**Failed attempts:** None yet.

---

### BUG-003 [MODERATE] extractor.ts:40 — `response.content[0]` throws unhandled TypeError when content array is empty

**File:line:** `src/extractor.ts:40`

**Description:** `const rawText = response.content[0].type === 'text' ? response.content[0].text : '';` — if the Anthropic API returns an empty `content` array (possible on certain error or stop conditions), `response.content[0]` is `undefined` and accessing `.type` throws `TypeError: Cannot read properties of undefined (reading 'type')`. This TypeError is NOT caught by the `try/catch` around `JSON.parse` (lines 43-48), so it propagates without logging the raw output, violating the PRD §5 invariant "Log the raw output" on LLM failure. The exception does still propagate up, so no row is written (invariant not broken), but the lack of logging is a problem.

**Invariant violated:** PRD §5 "LLM failure: … Log the raw output."

**Root cause:** No guard on `response.content.length === 0` before accessing `[0]`.

**Fix needed:** Add `if (!response.content.length || response.content[0].type !== 'text')` guard that logs and throws descriptively.

**Failed attempts:** None yet.

---

### BUG-004 [MODERATE] poller.ts — LLM failure does NOT mark message processed, but no tracking; cursor unused; however cursor-safety is not violated (poller has no cursor)

**File:line:** `src/poller.ts:33-39`

**Description:** The poller correctly does NOT mark a message processed when the LLM call fails (LLM-failure invariant is honored). No cursor safety issue exists in the poller because it re-queries by `newer_than:2d` on every cycle — no cursor to advance. This is fine for the poller path. Noted here as a "no bug" confirmation.

**Status:** No action needed.

---

### TEST-GAP-001 [Moderate] — No test verifies cursor (historyId) does NOT advance when a message fails in webhook processNotification

**Description:** `tests/webhook.test.ts` mocks `setHistoryId` but never asserts on it. There is no test that: (a) sets up a batch where a message fails mid-batch (LLM failure), and (b) asserts `store.setHistoryId` was NOT called (or was called with the old historyId, not the new one). This gap means BUG-001 would not be caught by the test suite.

**Fix needed:** Add a webhook test: mock `history.list` to return one message, mock LLM to throw, assert `store.setHistoryId` is NOT called.

---

### TEST-GAP-002 [Minor] — No test for extractor when `response.content` is empty array

**Description:** `tests/extractor.test.ts` covers invalid JSON and valid responses, but has no test for `content: []` (empty content array), which would produce an unhandled TypeError rather than a clean logged error. This gap means BUG-003 would not be caught by tests.

**Fix needed:** Add extractor test: mock `{ content: [] }` response, assert it rejects (ideally with a logged message).

---

### TEST-GAP-003 [Minor] — No test for webhook processNotification when Sheets write fails (cursor should not advance)

**Description:** No test in `webhook.test.ts` for the path: message fetch succeeds + LLM returns is_application=true + Sheets `appendRow` throws. The cursor-advance behavior in that error case is not exercised.

**Fix needed:** Add a test that exercises the Sheets-write-failure path end-to-end through `processNotification`, asserting `setHistoryId` is NOT called.

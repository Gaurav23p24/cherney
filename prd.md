# PRD — Job Application Tracker (core loop)

**One-liner:** A hosted backend that watches a user's Gmail, detects job-application
confirmation emails, and appends a structured row to their Google Sheet — no manual clicks.

**In scope:** the core loop only — `email arrives → correct row in Sheet`.

**Out of scope:** OAuth/consent flow, secret/token storage & refresh, multi-tenant
onboarding, frontend/dashboard, status-update automation, analytics, rate-limit tuning,
and retries beyond Pub/Sub's built-in redelivery. Assume a connected Gmail + Sheet and
valid credentials already exist for the service. These come *after* the core loop is proven.

---

## 1. Done when (acceptance criteria)
Each line is a test the build must pass — these are the loop's exit condition.
- A new application-confirmation email produces **exactly one** correct Sheet row within **60s** of arrival.
- Marketing, newsletters, job recommendations, interview invites, and rejections produce **zero** rows.
- Re-delivery of the same notification produces **no duplicate** row.
- Company + role extraction is **≥ 90% accurate** across a fixed 30-email test set.

---

## 2. Core loop
1. Gmail `watch` on the mailbox publishes change notifications to a **Pub/Sub topic**.
2. Pub/Sub **push** delivers the notification to `/gmail/webhook`.
3. Webhook reads the new `historyId`, calls Gmail `history.list` from the stored cursor → new message IDs.
4. For each ID: `messages.get` → extract `subject`, `from`, `plainBody` (truncate body to ~6k chars).
5. Classify + extract via **one** LLM call → strict JSON (§4). If `is_application=false`, skip.
6. **Idempotency:** if `messageId` already processed, skip.
7. Append row via Sheets `spreadsheets.values.append`.
8. Mark `messageId` processed; advance the stored `historyId` cursor.

**v0 fallback:** if Pub/Sub setup blocks you, replace steps 1–3 with a 2-minute **poller**
(`messages.list` with a search query). The downstream pipeline is identical. Ship the poller
first if it reaches a working loop faster, then swap in push.

---

## 3. Architecture

```
Gmail ──watch──▶ Pub/Sub topic ──push──▶ [ Webhook ] ──▶ Ingest ──▶ Extract (LLM) ──▶ Sheets API
                                              │                                            │
                                              └────────── State store (cursor + dedup) ────┘
```

| Component | Responsibility |
|---|---|
| **Webhook** | Validate the push message, **ACK fast** (return 2xx quickly), keep work bounded. |
| **Ingest** | Gmail history diff → message fetch → normalize. |
| **Extractor** | One LLM call, JSON mode, temperature 0. |
| **Writer** | Append-only to the Sheet. |
| **State store** | `historyId` cursor + set of processed `messageId`s. |

**Stack:** TypeScript + Node on **Cloud Run** (the HTTP push target lives next to
Gmail/Pub/Sub/Sheets). One deployable service. State store = two tables:
`processed_messages(message_id PK, created_at)` and `mailbox_state(user_id PK, history_id)`
(Postgres / Firestore / SQLite — pick by deploy target). LLM = any fast, cheap, JSON-mode
model at temperature 0 (e.g. a Gemini Flash tier, or Claude Haiku via the Messages API);
do **not** pin a model version in this PRD — the build picks and records it in `decisions.md`.

---

## 4. Data contracts

**LLM input:** `from`, `subject`, `body` (truncated to ~6k chars).

**LLM output** — strict JSON, no prose:
```json
{
  "is_application": true,
  "company": "",
  "role": "",
  "job_id": "",
  "recruiter_name": "",
  "recruiter_email": "",
  "company_details": "",
  "notes": ""
}
```
**Prompt rules:** `is_application` is true **only** for "you submitted an application"
confirmations — never job recs, interview invites, rejections, security notices, or
marketing. Unknown fields → `""`.

**Sheet columns (append order):**
`Date Applied | Company | Role | Job ID | Recruiter Name | Recruiter Email | Company Details | Notes | From | Email Link | Status`
- `Date Applied` = message date, `YYYY-MM-DD`.
- `Email Link` = `https://mail.google.com/mail/u/0/#all/<messageId>`.
- `Status` defaults to `Applied` (user updates later).

---

## 5. Invariants (must never break)
- **Idempotency.** Pub/Sub delivers at-least-once. Dedup on `messageId` *before* write; the write step must be safe to retry.
- **ACK fast.** Return 2xx once the notification is durably accepted, or Gmail/Pub/Sub will redeliver in storms.
- **`watch` expires (~7 days).** A daily cron must re-register it, or notifications silently stop.
- **Cursor safety.** Persist `historyId` only *after* successful processing; on crash, reprocessing is safe because of dedup.
- **LLM failure.** On non-200 or unparseable JSON: do **not** mark processed, do **not** write — let it retry next delivery/poll. Log the raw output.

---

## 6. Build plan — vertical slices
Each slice is its own Claude Code task. **Do not start a slice until the previous slice's
acceptance check passes.**

1. **Sheet writer** — given a fixed JSON object, append a row. *(no Gmail yet)*
   **Acceptance:** a correctly-ordered row appears in the Sheet.
2. **Extractor** — given raw email text, return the §4 JSON.
   **Acceptance:** correct output on 5 saved sample emails, including 2 non-applications that yield zero rows.
3. **Ingest (poll mode)** — `messages.list` over last 2 days → fetch → extract → write, with the dedup table.
   **Acceptance:** end-to-end on a real inbox with **no duplicates** when re-run.
4. **Webhook + Pub/Sub** — register `watch`, accept push, run `history.list`, feed the same pipeline.
   **Acceptance:** a freshly-sent test email lands as a row within **60s**.
5. **Cron** — daily `watch` re-registration.
   **Acceptance:** the scheduled job runs and re-registers the watch.

Pin the §4 contracts and §5 invariants in `CLAUDE.md` so they survive across sessions.
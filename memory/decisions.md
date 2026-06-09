# Architecture & Design Decisions

Append-only. Each entry: date · decision · reason · rejected alternatives.

---

## 2026-06-08 — LLM model: claude-haiku-4-5 (Anthropic SDK)

**Decision:** Use `claude-haiku-4-5` via `@anthropic-ai/sdk`.

**Reason:** Project already runs inside Claude Code; the Anthropic SDK is the natural first-party choice. Avoids introducing a second cloud provider (Google AI) on top of the Google APIs already in use. Haiku is the cheapest/fastest Claude model, fits the "one call, temperature 0, JSON mode" requirement exactly. Model ID pinned here per PRD instruction.

**Rejected:** Gemini Flash — would require `@google/generative-ai` SDK and a separate Google AI API key, adding credential surface area for no meaningful quality difference at this volume.

---

## 2026-06-08 — State store: SQLite via better-sqlite3

**Decision:** Use SQLite with `better-sqlite3` (synchronous API).

**Reason:** v0 targets a single Cloud Run instance. SQLite needs no separate infrastructure, no additional GCP service, and no connection pooling. The schema is two tiny tables (`processed_messages`, `mailbox_state`). Synchronous `better-sqlite3` keeps the code simple — no async/await around every DB call. File path configurable via `SQLITE_PATH` env var so it can point to a mounted persistent volume in production.

**Rejected:**
- Postgres — requires Cloud SQL or an external host; over-engineered for a single-user v0.
- Firestore — adds GCP Firestore SDK and IAM surface; overkill for two tables.

---

## 2026-06-08 — Pub/Sub ACK strategy: in-process async queue

**Decision:** Webhook handler returns 2xx as soon as the raw Pub/Sub message is pushed onto an in-process `Promise` queue (`setImmediate` / fire-and-forget). The actual Gmail fetch + extract + write runs in the background.

**Reason:** PRD §5 "ACK fast" invariant. Pub/Sub retries on any non-2xx or timeout. Processing a message (Gmail API call + LLM call + Sheets write) can take 3–10 seconds; holding the HTTP response that long risks timeout-triggered redelivery storms. The in-process queue is sufficient for a single-instance v0; dedup handles the at-least-once re-delivery guarantee.

**Rejected:**
- Cloud Tasks / Cloud Pub/Sub secondary topic — adds infra; not needed at this scale.
- Synchronous processing — violates ACK fast invariant.

---

## 2026-06-08 — TypeScript strict mode: enabled

**Decision:** `"strict": true` in tsconfig.json.

**Reason:** The LLM response and Gmail API payloads have many optional fields that default to `""`. Strict mode forces explicit null/undefined handling at compile time, preventing silent empty-string bugs. Cost is minimal for a new project with no legacy code.

**Rejected:** Loose mode — would allow `undefined` to silently pass through to the Sheet, violating the "unknown fields → `""`" contract.

---

## 2026-06-08 — Test framework: Vitest

**Decision:** Use Vitest (`vitest`) for all unit tests.

**Reason:** Faster cold start than Jest on Node 20+; native TypeScript support without Babel transform config; identical `describe/it/expect` API means zero learning curve. Works well with ESM modules. Single dev dependency (`vitest`) vs. Jest's (`jest` + `@types/jest` + `ts-jest` or `babel-jest`).

**Rejected:** Jest — more config overhead (ts-jest or babel-jest), slower on TypeScript projects, no meaningful feature advantage for this use case.

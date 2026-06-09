# CLAUDE.md

> This file is a **behavioral contract**, not documentation. Every line must change
> how an agent acts. If a line doesn't, delete it. Keep this file lean — it loads
> into *every* session and every token here is a tax on every task.

## Project
- **Name:** Job Application Tracker — core loop (Gmail email → Google Sheet row)
- **Stack:** TypeScript + Node, deployed on Cloud Run · package manager: npm
- **Layout:** `src/` app code · `tests/` tests · `memory/` decision & bug ledgers · `.claude/agents/` agent defs · `PRD.md` = source of truth for contracts & invariants
- **Run:** `npm run build` · **Test:** `npm test` · **Lint:** `npm run lint`  *(verify exact scripts against package.json before relying on them)*

## Project invariants (pinned from PRD — PRD.md is the source of truth)
These govern every code path and are the things agents get wrong without a reminder.
- **Idempotency:** dedup on `messageId` *before* any Sheet write; the write must be retry-safe. Never write a row for an already-processed `messageId`.
- **ACK fast:** return 2xx to Pub/Sub once the notification is durably accepted; never block the webhook on slow work.
- **Cursor safety:** persist the `historyId` cursor only *after* successful processing.
- **LLM failure:** on non-200 or unparseable JSON, do NOT mark processed and do NOT write — let it retry; log the raw output.
- **Extractor:** exactly one LLM call, JSON mode, temperature 0. `is_application=true` ONLY for "you submitted an application" confirmations — never recs, invites, rejections, or marketing.
- **Sheet schema is fixed** (PRD §4): never reorder, rename, or add columns. Unknown fields → `""`.
- **`watch` expires ~7 days:** a daily cron must re-register it or notifications silently stop.

## Core operating principles

### Anti-hallucination (verify, never guess)
- Read before you write. Never call a function, import, path, or API you haven't confirmed exists — grep/open the file first.
- When you state a fact about the code, be able to point to `file:line`. If you can't, you're guessing — stop and go check.
- For library/framework behavior, check the *installed* version (lockfile, `--help`, docs) — not memory.
- "I don't know yet" is a valid, preferred answer. Inventing a plausible-looking answer is the worst outcome.

### Anti-loop (don't thrash)
- **Two-strike rule:** if the same approach fails twice the same way, STOP. Don't patch again. Re-read the problem, then either change strategy or escalate to the human.
- Before attempting a fix, read `memory/bugs.md`. If this dead end is already logged, do not retry it.
- Debug by changing **one variable at a time**. No shotgun edits.
- A growing diff that isn't passing tests is a signal to revert and rethink, not to keep adding.

### Waste & efficiency (cheapest correct path)
- Smallest change that satisfies the requirement. No speculative abstraction (YAGNI). No "while I'm here" refactors.
- Don't re-read files already in context. Don't re-derive what's already in `memory/`.
- Delegate noisy, high-context work (broad searches, multi-file reads) to a subagent so the main thread stays lean.
- Route by cost: trivial lookups → cheap model; implementation → mid; architecture/synthesis → top model.
- Delete dead code. Never comment it out "just in case" — git is the safety net.

## Software engineering principles
- Prefer boring, conventional solutions over clever ones. Match the patterns already in this repo.
- One concern per change. One logical change per commit.
- Every behavior change ships with a test that would fail without it.
- Make boundaries explicit; keep modules loosely coupled. No hidden global state.
- Fail loudly. No empty catch blocks, no swallowed errors, no silent fallbacks.
- Names say what, comments say why (only when non-obvious). Don't narrate the obvious.

## Memory protocol  (`memory/` is our cross-session brain)
Sessions start fresh; these files are how knowledge survives.
- **`memory/decisions.md`** — architectural & design decisions, with reasoning and rejected alternatives.
  - READ at the start of any planning or design work.
  - WRITE (append-only) when a non-trivial decision is made. Owner: the **planner**.
  - Before proposing an approach, confirm it doesn't contradict an existing decision.
- **`memory/bugs.md`** — bugs found, root cause, the fix, and *failed* attempts.
  - READ before debugging anything in the same area.
  - WRITE when a bug is diagnosed OR an attempted fix fails. Owner: the **reviewer**.
  - Logging a dead end is as valuable as logging a fix — it stops future loops.
- Entries are short and dated. Append, don't rewrite history. Keep each file trimmed (~200 useful lines).

## Agent roster  (full definitions live in `.claude/agents/`, not here)
Use the right agent; don't do everything in the main thread.
- **planner** — turns vague asks into a tight spec; strips fluff; owns `decisions.md`. Use *before* writing code.
- **executor** — senior implementer; writes the smallest correct change + tests. Use to build.
- **reviewer** — fresh-context critic; writes/runs tests, finds bugs, owns `bugs.md`. Use *after* executor (fresh context = no self-review blind spot).
- **tutor** — explains the *why* of decisions to Gaurav at each step. Read-only; never edits code.

## Workflow
1. **plan** (planner) → spec + `decisions.md` entry.
2. **build** (executor) → smallest change + tests.
3. **review** (reviewer, fresh context) → tests, bug log.
4. **teach** (tutor) → explain what happened and why.
Default loop: plan → build → review → (fix) → teach. Run independent pieces in parallel; serialize anything that touches the same files.
Build in vertical slices (PRD §6). Do NOT start a slice until the previous slice's acceptance check passes.

## Hard guardrails (when to STOP and ask the human)
- A change touches auth, payments, secrets, migrations, or deletes data.
- You're about to do something not covered by the approved plan.
- Two failed attempts at the same problem (see two-strike rule).
- A test that was passing now fails and you don't understand why.
- You'd have to guess at a requirement to proceed.

## File ownership (prevents parallel agents colliding)
- planner → `memory/decisions.md`, specs
- executor → `src/**`
- reviewer → `tests/**`, `memory/bugs.md`
- tutor → nothing (read-only)
Two agents must never write the same file in the same parallel batch.
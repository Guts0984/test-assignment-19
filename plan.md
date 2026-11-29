# plan.md — multi-device web messenger

Status: **Phase 1, building (plan approved 2026-11-27).** Priority: `ASSIGNMENT.md` > this plan > `CLAUDE.md` > defaults.

Contents: [1 Requirements matrix](#1-requirements-matrix) · [2 Deviations](#2-deviations) · [3 Assumptions](#3-assumptions) · [4 Architecture](#4-architecture) · [5 Env](#5-environment-variables) · [6 Threat model](#6-threat-model) · [7 Test plan](#7-test-plan) · [8 Commit plan](#8-commit-plan) · [9 Progress](#9-progress-checklist)

## 1. Requirements matrix

Blocks `B1`–`B11` are defined in [section 8](#8-commit-plan). Test path prefixes:

| Prefix | Folder | What runs there |
| --- | --- | --- |
| `S:` | `packages/shared/src/` | unit and property tests |
| `DB:` | `packages/db/test/` | constraints, sequencer and unread function on real Postgres |
| `AI:` | `apps/api/test/integration/` | real Nest app, Postgres, Redis, MinIO |
| `AA:` | `apps/api/test/adversarial/` | two real `api` processes, real worker, push stub, mail box |
| `W:` | `apps/worker/src/` | worker unit tests |
| `PS:` | `services/push-stub/test/` | push stub over real HTTP |
| `WU:` | `apps/web/src/` | web `model`/`lib` and sync engine tests |
| `ST:` | `tests/stack/test/` | full compose stack through nginx, chaos, load |
| `E:` | `tests/e2e/specs/` | Playwright, one browser context per device |
| `SC:` | `scripts/` | load, perf, seed and verify scripts |

Names are file names without `.spec.ts` or `.adv.spec.ts`, or folders. For `ST:` and `E:` they can also be test titles.

### 1.1 Product and stack

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| G-01 | Web messenger with direct chats and groups of up to 10 000 members | B5, B8 | `AA:member-limit`, `pnpm perf big-group` |
| G-02 | One user on several devices (tabs, laptop, phone); all see the same messages in the same order, same edits, deletes and unread counts | B5, B6, B8 | `AA:offline-catchup`, `E:two-devices`, `SC:load` |
| G-03 | An offline device catches up on everything missed | B5, B8 | `AA:offline-catchup`, `E:offline-sync`, `E:old-messages` |
| G-04 | Devices without an open connection get pushes | B7 | `AA:push-rules` |
| G-05 | Ambiguities decided and recorded in README | B11 | Decisions copied from sections 2 and 3 into the README; `SC:verify/src/readme` checks that the section exists |
| G-06 | Commit history by stages of work; CI on every commit | B1–B11 | `.github/workflows/ci.yml` from commit 1; one GitHub Actions run per commit |
| K-01 | PostgreSQL 16 + Prisma; raw SQL for locks, constraints, search, reports | B2 | `DB:constraints`, `DB:sequencer`, `DB:unread-count` |
| K-02 | Postgres is the source of truth | B2, B5, B7 | `ST:flushall`, `AA:devices` (session checks after flush) |
| K-03 | Redis 7: Socket.IO adapter between `api` copies | B6 | `AA:realtime` (cross-copy delivery < 1 s) |
| K-04 | Redis 7: online presence and typing | B6 | `AA:presence-typing`, `AA:presence-liveness` |
| K-05 | Redis 7: limiter counters | B4 | `AA:message-limit`, `AA:ip-limit` |
| K-06 | BullMQ: big-group fan-out | B7 | `AA:push-once`, `ST:worker-kill` |
| K-07 | BullMQ: push notifications | B7 | `AA:push-once` |
| K-08 | BullMQ: link previews and image previews | B7 | `AA:link-preview`, `AA:jobs` |
| K-09 | BullMQ: file deletion | B7 | `AA:jobs` |
| K-10 | BullMQ: emails | B7 | `AA:jobs`, `AI:auth` |
| K-11 | Losing Redis data loses no message | B7, B9 | `ST:flushall` |
| K-12 | `apps/api`: NestJS REST + OpenAPI (`@nestjs/swagger`) + Socket.IO (`@nestjs/websockets`) | B4, B6 | `AI:openapi`, `AA:realtime` |
| K-13 | Two `api` copies behind nginx in compose | B6 | `ST:smoke` (both instance ids answer through nginx) |
| K-14 | `apps/worker`: separate NestJS process with BullMQ processors; several copies allowed | B7 | `AA:jobs` (3 worker copies) |
| K-15 | `apps/web`: Next.js 15 App Router, React 19 | B8 | `pnpm build`, `E:*` |
| K-16 | Web API client generated from OpenAPI | B4, B8 | CI `client:check` (`git diff --exit-code`) |
| K-17 | TanStack Query, React Hook Form, Tailwind | B8 | `pnpm build`, `E:forms` |
| K-18 | IndexedDB is the device's local store | B8 | `WU:entities/replica`, `E:offline-send` |
| K-19 | `packages/shared`: Zod schemas, chat permission rules, unread calculation, sync merge, message state transitions; used by api, worker, web | B2 | `S:permissions`, `S:unread`, `S:sync/merge`, `S:message-state` |
| K-20 | Files in a volume or MinIO | B5 | `AA:files` |
| K-21 | Vitest; integration on real Postgres and Redis; Playwright with several contexts as devices | B1, B10 | CI jobs |

### 1.2 User, admin and moderator scenarios

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| U-01 | Register by email, choose username; sign in on several devices; list devices; end any | B4, B8 | `AI:auth`, `AA:devices`, `E:auth-devices` |
| U-02 | Find a person by username and write to them; block a user | B4, B5, B8 | `AI:users`, `AA:block`, `E:direct-chat` |
| U-03 | Create a group; invite by link (expiry and use limit) or add directly | B5, B8 | `AA:invite-limit`, `AI:chats`, `E:group-invite` |
| U-04a | Write text, reply, forward | B5, B8 | `AI:chats`, `AA:idor` (forward), `AA:forward-files`, `WU:entities/outbox` (drafts), `E:direct-chat` |
| U-04b | `@username` mentions and reactions | B5, B8 | `AI:chats`, `WU:features/send-message/model/mention`, `E:two-devices` |
| U-04c | Attach images and files up to 20 MB | B5, B8 | `AA:files` (20 MB ok, +1 byte 413), `E:attachments` |
| U-04d | A link in text gets a preview | B7, B8 | `AA:link-preview`, `E:attachments` |
| U-05 | Edit own message; delete for me or for everyone (everyone: within 48 h) | B5, B8 | `AA:edit-delete`, `E:edit-delete` |
| U-06 | Chat list with last message, per-chat and total unread; in DMs and groups ≤ 50 see who read a message | B5, B8 | `AI:chats` (receipts at 50 and 51), `E:two-devices` |
| U-07 | See who is online and typing; can hide "last seen" | B6, B8 | `AA:presence-typing`, `AA:presence-liveness`, `AA:last-seen`, `E:presence` |
| U-08 | Mute a chat forever or for 8 h; mentions still arrive | B5, B7, B8 | `AA:push-rules`, `E:muted-mention` |
| U-09 | Search messages across all own chats | B5, B8 | `AI:search`, `AI:search-text`, `AA:idor`, `E:search` |
| U-10 | Write offline: shown as "sending", sent when the network returns | B8 | `WU:features/send-message`, `E:offline-send` |
| O-01 | Owner/admins change group name and photo, appoint admins, remove members, pin messages | B5, B8 | `AI:chats`, `AA:roles`, `E:group-admin` |
| O-02 | Owner/admins delete others' messages for everyone | B5, B8 | `AA:roles`, `E:group-admin` |
| O-03 | Owner/admins decide whether new members see earlier history | B5, B8 | `AA:history-visibility`, `E:group-admin` |
| O-04 | Slow mode: one member writes at most once per N seconds | B5, B8 | `AA:slow-mode`, `E:group-admin` |
| M-01 | Moderator sees reports on messages and users; bans a user service-wide | B4, B5, B8 | `AA:moderation`, `AA:ban`, `E:moderator` |
| M-02 | Moderator sees failed background jobs and reruns them | B7, B8 | `AA:jobs`, `E:moderator` |

### 1.3 Rules table and message states

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| R-01 | Order: every message in a chat has a consecutive number without gaps; all devices show this order, also after sync | B2, B5 | `AA:order` |
| R-02 | Send: client-generated id; a resend after a drop creates no second message and returns the same number | B2, B5 | `AA:idempotency` |
| R-03 | Sync: per-user change stream with growing number (messages, edits, deletes, reactions, reads, membership, settings); device sends last number, gets everything after; > 30 days or > 50 000 changes behind → reload command | B2, B5 | `S:sync/merge`, `AI:sync-kinds` (one case per change kind), `AA:sync-hostile` (30-day boundary; count boundary with the limit lowered to 50) |
| R-04 | Unread: messages after "read up to", excluding own, deleted and blocked users'; marker only moves forward; read on one device resets everywhere | B2, B5 | `S:unread`, `AA:unread-race`, `E:two-devices` |
| R-05 | Edit: messages are versioned; an old edit never overwrites a newer one; deleted messages cannot be edited | B5 | `AA:edit-delete` |
| R-06 | Delete for everyone: tombstone remains; text and files erased for all and on the server; unread decreases if it was unread | B5, B7 | `AA:edit-delete` (database scan and file job), `AA:unread-race`, `WU:entities/message/model/feed`, `E:old-messages` |
| R-07 | Members: a removed member gets nothing from the moment of removal via socket, API, search or push; new members see earlier history only if enabled | B5, B6, B7 | `AA:removal-race`, `AA:history-visibility` |
| R-08 | Block: blocked user cannot write in the DM; in shared groups their messages show but add no unread and no push | B4, B5, B7 | `AA:block` |
| R-09 | Pushes: only devices without an open connection; ≤ 1 per device per chat per 5 s, grouped ("3 new messages"); muted chat none except mentions; invalid tokens deleted | B7 | `AA:push-rules`, `AA:push-once` |
| R-10 | Limits: ≤ 20 messages / 10 s per user per chat; group slow mode; login, registration and invite limits; all values in `.env` | B4, B5 | `AA:message-limit`, `AA:slow-mode`, `AA:auth-limit`, `ST:ip-limit` |
| R-11 | Invite link: joins never exceed the limit even concurrently; an expired link does not work | B5 | `AA:invite-limit` |
| ST-01 | Sender states `sending`, `sent`, `delivered`, `read`, `failed` with a transition table | B2, B8 | `S:message-state` (full from×to matrix), `E:two-devices` |
| ST-02 | Server states `active`, `edited`, `deleted` with a transition table | B2, B5 | `S:message-state`, `AA:edit-delete` |
| ST-03 | Both transition tables in README (from, to, trigger) | B11 | `SC:verify/src/readme` (README tables compared with the shared tables) |

### 1.4 Seed, push stub, load script

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| SD-01 | 100 000 users, 200 000 DMs, 5 000 groups | B3 | `pnpm verify:seed`, `SC:seed/test/seed` |
| SD-02 | 10 000 000 messages over 2 years, some with edits, deletes, reactions and placeholder files | B3 | `pnpm verify:seed` |
| SD-03 | One group with 10 000 members and 1 000 000 messages | B3 | `pnpm verify:seed` |
| SD-04 | Demo users with dozens of unread chats, muted chats, blocks, several devices; logins in README | B3, B11 | `pnpm verify:seed`, `ST:smoke` (demo login) |
| PS-01 | Push stub is a separate compose service; verifies signatures | B7 | `PS:push-stub` (bad, missing, stale signature) |
| PS-02 | Stub page per device: arrival time, text, chat number | B7 | `PS:push-stub`, `E:muted-mention` (reads the page) |
| PS-03 | Stub issues device tokens for the web client | B7, B8 | `AA:devices` (forged token rejected), `E:muted-mention` |
| PS-04 | Chaos switch in `.env`: every 5th push gets 500 or timeout; some tokens suddenly invalid; sometimes 10 s delay | B7 | `services/push-stub/src/domain/chaos.spec.ts`, `PS:push-stub`, `ST:push-chaos` |
| LD-01 | `pnpm load`: N virtual users × M devices writing, reading, going offline and returning | B9 | `SC:load` |
| LD-02 | Ends by checking every device's state equals the server | B9 | `SC:load` exit code; `scripts/load/src/domain/compare.spec.ts` proves the comparator fails on a seeded mismatch |

### 1.5 Invariants

`AA:` runs each scenario in a loop under concurrency across both copies; `ST:invariants-faults` reruns order, idempotency, invites and edit-versus-delete on the compose stack under `kill -9` of an api copy, `FLUSHALL` and a Redis restart, and then recounts all state. "not tested" marks a fault with no test of its own.

| ID | Invariant | Block | Concurrency | Retries | Process restart | Dropped connections | Redis loss |
| --- | --- | --- | --- | --- | --- | --- | --- |
| INV-01 | 50 senders to one group across both copies: unique gap-free numbers, same sequence on all devices | B5 | `AA:order` 50 parallel | duplicated sends and rejected sends burn no seq | kill one api mid-burst, clients retry | `AA:order`, `ST:invariants-faults` | flush mid-burst |
| INV-02 | One message sent 10× in parallel to both copies: one message, one number | B5 | `AA:idempotency` 10 parallel | repeat after success; same id with other body or chat → conflict | kill api mid-request, retry returns original seq | abort response, retry | flush between retries |
| INV-03 | Unread exact under new messages, reads on two devices, deletes, blocks; total = sum | B5 | `AA:unread-race` | stale and repeated reads | api restart mid-loop | device drop and resync | flush mid-loop |
| INV-04 | Offline 1 h, 5 000 changes incl. leaving a group: state equals always-online device | B5 | `AA:offline-catchup` writes during sync | repeated pages | api restart mid-pagination | drop mid-sync, resume | flush while offline and mid-sync |
| INV-05 | Edit racing delete → deleted; two edits → one winner everywhere | B5 | `AA:edit-delete` | replayed old-version edit | `ST:invariants-faults` | devices miss events, then sync | `ST:invariants-faults` |
| INV-06 | After "removed" returns, the member gets nothing new by any channel; a simultaneous message is visible iff consistent with its seq and the removal | B5–B7 | `AA:removal-race` | removed user retries send, read, reconnect | kill api holding the removed user's socket; kill worker mid-push | removed user reconnects during removal | flush before, during and after removal |
| INV-07 | 100 joins on a limit-50 link → exactly 50 new members | B5 | `AA:invite-limit` | same user repeats join | api restart mid-burst | aborted responses, retried | flush mid-burst |
| INV-08 | ≤ 1 push per event per device (5 s grouping); none to connected devices or muted chats (except mentions); delivered after stub errors without duplicates | B7 | `AA:push-once` 2+ workers | stub 500/timeout/delay, job reruns | kill worker (`AA:push-once`, `ST:push-chaos`) | devices connect/disconnect around window close | flush with pending pushes |
| INV-09 | 10 000-member group: send p99 < 200 ms; all online members on both copies receive < 1 s | B6, B9 | `pnpm perf big-group` concurrent senders | not tested | not tested | not tested | not tested; live delivery after a flush: `AA:realtime` |
| INV-10a | `kill -9` worker mid push fan-out to big group → after restart everyone got exactly one push | B7 | `ST:worker-kill` | job re-run after stall | SIGKILL at several progress points | not tested | `AA:push-once` (flush with pending pushes) |
| INV-10b | Several workers never execute one job's effect twice | B7 | `AA:jobs` 3 copies | forced duplicate enqueue | kill one of the three | not tested | `AA:jobs`, `AA:push-once` |
| INV-10c | A job out of attempts is visible to the moderator and can be rerun manually | B7 | `AA:jobs` double-click retry | all attempts fail, then success | not tested | dependency unreachable (MinIO, stub, SMTP) | failed list is in Postgres; `AA:jobs` flushes |
| INV-11 | After `FLUSHALL`: no message or change lost; devices reconnect and resync; presence recovers; pending pushes delivered, no duplicates | B6, B7 | `ST:flushall` under load | double flush | flush + worker restart | flush + `redis` container restart | this is the scenario |
| INV-12a | Foreign chat unreadable by seq, search, file or socket subscribe | B4–B6 | `AA:idor`, `AA:permissions-sweep`, `ST:permissions`; membership changes underneath (`AA:idor`) | repeated attempts | not tested | `AA:removal-race` (reconnect refused) | `AA:removal-race` |
| INV-12b | Files open only by short-lived link and only for members | B5 | `AA:files` | link reuse | after restart | link used again after removal, restart and flush | after flush |
| INV-12c | Blocked and banned users cannot write | B4, B5 | `AA:block`, `AA:ban` racing sends | retries | not tested | reconnect refused | `AA:block`, `AA:ban` |
| INV-12d | Invalid input → clear coded error, one format on all endpoints, in OpenAPI; never "Internal server error" | B4, B5 | `AA:input`, `AA:input-limits`, `AI:openapi` | repeated | 503 with a code while the database is unreachable | truncated bodies | `AA:message-limit` (sending without Redis) |
| T-01 | 48 h, 5 s, 8 h and invite expiry (plus 30 days, slow mode, 10 s window) use substituted time in tests | B2 | `AA:edit-delete` (48 h), `AA:push-rules` (5 s, 8 h), `AA:invite-limit` (expiry), `AA:sync-hostile` (30 days), `AA:slow-mode`, `AA:message-limit` (10 s); lint ban on `Date.now`/`new Date()` in `SC:verify/src/lint` | — | — | — | — |

### 1.6 Deliverables

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| DL-01 | Repo with `apps/api`, `apps/worker`, `apps/web`, `packages/shared` | B1 | CI |
| DL-02 | `cp .env.example .env && docker compose up --build` | B1, B10 | CI `compose` job on empty volumes; `SC:ci-local.sh` |
| DL-03 | Compose: postgres, redis, api ×2, nginx, worker, web, file storage, push stub, mail box | B1–B8 | `ST:smoke` (health of each) |
| DL-04 | Migrations and seed applied automatically | B3 | `ST:smoke` on empty volumes |
| DL-05 | Works on Linux and macOS (Docker Desktop) | B10 | Linux executed; macOS: see D-06 |
| DL-06 | Swagger at `/docs` | B4 | `AI:openapi`, `ST:smoke` |
| DL-07 | CI check that the generated client matches the schema | B4 | CI `client:check` |
| DL-08 | Web works at 375 px | B8 | `E:mobile-375` (every screen, no horizontal scroll) |
| DL-09 | 1 000 000-message feed scrolls up smoothly: paged, only visible rows in DOM | B8 | `E:feed-virtualized` (DOM node bound, scroll position), `WU:widgets/message-feed` |
| DL-10 | A message sent offline survives a tab reload and is sent on reconnect | B8 | `E:offline-send`, `WU:features/send-message/model/flush` |
| DL-11 | Forms show errors next to fields | B8 | `E:forms` |
| DL-12 | Moderator page: reports, bans, failed jobs, load summary (messages/min, delivery latency, push queue) | B7, B8 | `AA:jobs` (failed jobs, load), `AA:moderation`, `E:moderator` |
| DL-13 | e2e: two devices of one user + peer: message, reply, reaction, read; counters converge on all three | B10 | `E:two-devices` |
| DL-14 | e2e: offline device, then edits, deletes, new messages in group, reconnect → state matches | B10 | `E:offline-sync` |
| DL-15 | e2e: offline message → reload → online → sent once | B10 | `E:offline-send` |
| DL-16 | e2e: admin removes member → stops receiving; old file links do not open | B10 | `E:remove-member` |
| DL-17 | e2e: muted chat: no push; mention pushes | B10 | `E:muted-mention` |
| DL-18 | README: run and test | B11 | `SC:verify/src/readme` |
| DL-19 | README: how order is assigned; why no gaps or duplicates | B11 | `SC:verify/src/readme` |
| DL-20 | README: change feed and device sync | B11 | `SC:verify/src/readme` |
| DL-21 | README: unread calculation and why it cannot diverge | B11 | `SC:verify/src/readme` |
| DL-22 | README: message and push fan-out to a big group via 2 api copies and workers | B11 | `SC:verify/src/readme` |
| DL-23 | README: background jobs: when queued, retries, dedup, recovery after Redis loss | B11 | `SC:verify/src/readme` (every job of the shared registry has a row) |
| DL-24 | README: message state tables | B11 | see ST-03 |
| DL-25 | README: database indexes and constraints | B11 | `SC:verify/src/readme` (every index and constraint name of the migrations is mentioned) |
| DL-26 | README: decisions | B11 | `SC:verify/src/readme`, see G-05 |

### 1.7 Performance budgets (p95, full seed, measured by `scripts/perf`)

| ID | Requirement | Block | Proof |
| --- | --- | --- | --- |
| PF-01 | Chat list with counters < 150 ms | B5, B9 | `SC:perf` (heaviest demo users + random sample) |
| PF-02 | Feed page < 100 ms | B5, B9 | `SC:perf` (1M group: newest, middle, oldest) |
| PF-03 | Sync after 1 h offline < 1 s (all pages, 5 000 changes) | B5, B9 | `SC:perf`, `AA:offline-catchup` |
| PF-04 | Search own messages < 300 ms | B5, B9 | `SC:perf` (rare, common, prefix, no-hit terms) |

### 1.8 Acceptance checks

Statuses, with their evidence, are in `docs/ACCEPTANCE.md`.

| ID | Check → expected | Block | Proof | Result |
| --- | --- | --- | --- | --- |
| AC-01 | Compose up on Linux and macOS with no other steps | B10, B11 | CI `compose` job (Linux); macOS: D-06 | see `docs/ACCEPTANCE.md` |
| AC-02 | Typecheck, lint, client unchanged, tests, CI pass on every commit | B1–B11 | GitHub Actions run per commit, `SC:ci-local.sh` | see `docs/ACCEPTANCE.md` |
| AC-03 | 50 concurrent writers on both copies → no gaps/dups, same order | B5 | `AA:order`, `ST:acceptance` | see `docs/ACCEPTANCE.md` |
| AC-04 | Same message 10× to both copies → one | B5 | `AA:idempotency`, `ST:acceptance` | see `docs/ACCEPTANCE.md` |
| AC-05 | Loop: messages, 2-device reads, delete, block → counters equal recount | B5 | `AA:unread-race` | see `docs/ACCEPTANCE.md` |
| AC-06 | Offline 1 h, 5 000 changes, sync → equal state, < 1 s | B5 | `AA:offline-catchup` (state), `pnpm perf` (time) | see `docs/ACCEPTANCE.md` |
| AC-07 | Loop: edit vs delete → deleted everywhere | B5 | `AA:edit-delete`, `ST:invariants-faults` | see `docs/ACCEPTANCE.md` |
| AC-08 | Loop: removal vs send → nothing after removal; consistent with seq | B6 | `AA:removal-race` | see `docs/ACCEPTANCE.md` |
| AC-09 | 100 joins, limit 50 → exactly 50 | B5 | `AA:invite-limit`, `ST:acceptance` | see `docs/ACCEPTANCE.md` |
| AC-10 | 10k group online on both copies: send p99 < 200 ms, delivery < 1 s | B9 | `pnpm perf big-group` | see `docs/ACCEPTANCE.md` |
| AC-11 | Push chaos + `kill -9` mid fan-out → each push exactly once; invalid tokens deleted | B7, B9 | `ST:push-chaos`, `ST:worker-kill` | see `docs/ACCEPTANCE.md` |
| AC-12 | `FLUSHALL` during active chat → nothing lost; devices resync | B9 | `ST:flushall` | see `docs/ACCEPTANCE.md` |
| AC-13 | `pnpm load` 1 000 × 3, 10 min with drops → all devices match | B9 | `SC:load` | see `docs/ACCEPTANCE.md` |
| AC-14 | After all checks: from-scratch recount of unread and feeds vs stored, every user and chat | B9, B11 | `pnpm verify:state` | see `docs/ACCEPTANCE.md` |
| AC-15 | Foreign chat via seq, search, file, socket; blocked writes DM → refused | B6, B10 | `AA:idor`, `ST:permissions` | see `docs/ACCEPTANCE.md` |
| AC-16 | List, big feed, search on full seed fast; reload and Back keep chat and search from URL | B8, B9 | `pnpm perf`, `E:url-state`, `E:feed-virtualized` | see `docs/ACCEPTANCE.md` |
| AC-17 | README matches behaviour | B11 | `SC:verify/src/readme` + reading against the code | see `docs/ACCEPTANCE.md` |

## 2. Deviations

No contradiction was found between `ASSIGNMENT.md` and `CLAUDE.md` or the task prompt; no technology is removed or replaced. The items below depart from `CLAUDE.md`, the skill or the finish line.

| ID | Source rule | What we do instead | Why |
| --- | --- | --- | --- |
| D-01 | CLAUDE.md: each change writes a row to *that user's* feed with a per-user number | One `change_events` row per change (chat-scoped or user-scoped), written in the same transaction. A user's feed is the events visible to them; the number is a global feed position assigned after commit by a serialized sequencer. Strictly increasing per user, not consecutive | One write per change even for 10 000 members; satisfies the assignment's "growing number per user". CLAUDE.md explicitly allows a documented big-group scheme |
| D-02 | CLAUDE.md: `UNIQUE (chat_id, sender_id, client_msg_id)` | `UNIQUE (sender_id, client_msg_id)` | Stricter. The skill requires an error when the same id is reused in another chat. The mutation check targets this constraint |
| D-03 | CLAUDE.md: stored unread counters "if you keep them" | None are stored. Unread is computed on read from `last_seq`, the read marker and narrow indexes | A stored counter costs 10 000 row updates per message in the big group. See A-24 |
| D-04 | Skill: another user's sync cursor gets an error | A cursor greater than any position issued to this device (includes future and most foreign ones) → `SYNC_CURSOR_INVALID`. A smaller foreign number is indistinguishable from an own one and returns only the caller's changes | Positions are numbers, as the assignment requires; nothing leaks |
| D-05 | CLAUDE.md and the task prompt: never push | The owner authorised (2026-11-27) pushing each block, watching CI and fixing it. Each block is pushed to a branch `block/bNN`; it is amended and re-pushed there until CI is green, then `main` is fast-forwarded. `main` is never force-pushed. Remote: private repo `Guts0984/test-assignment-19` | Direct instruction from the owner |
| D-06 | Assignment AC-01: verified on Linux **and macOS** | Linux is executed here. No macOS machine is available: macOS is covered by design (no host networking, no uid-dependent bind mounts, multi-arch images, ulimits in compose) and stays marked **not executed** in the final report | Cannot be tested from this environment; will not be claimed as passed |
| D-07 | Budgets on the full seed | CI checks budgets on the small seed only; the full-seed run is `pnpm perf` with recorded results | Too heavy per commit |
| D-08 | CLAUDE.md folder list | Adds `tests/stack`, `tests/e2e`, `scripts/{verify,seed}` | Cross-stack tests belong to no single app |
| D-09 | Exactly-once for every job | Email is at-least-once: a worker killed between the SMTP accept and the commit can resend (same deterministic `Message-ID`). All other effects are exactly-once | SMTP has no idempotency key |
| D-10 | BullMQ native retries and delays | Attempts, backoff and `run_at` live in Postgres; BullMQ only dispatches due jobs (`jobId` = outbox id) | Survives Redis loss and obeys the substituted clock |
| D-11 | Assignment lists `apps/*` and `packages/shared` | Adds `packages/db` (Prisma schema, SQL migrations, client, test databases) and `packages/storage` (object storage adapter) | `api`, `worker` and the seed share them; `packages/shared` stays free of IO |
| D-12 | CLAUDE.md: CI checks budgets on the small seed | The big-group times are printed in CI but do not fail it; delivery to every member is still required. Request budgets are enforced, one request at a time | The 4-core runner hosts the whole stack and every socket: send p99 was 315 ms against 200 ms. The target counts as **not met** until measured on adequate hardware |

## 3. Assumptions

Language (A-01): only `ASSIGNMENT.md` is Russian; plan, README, docs, code, commits, errors and UI are English. All of these go into the README decisions section.

### Messages and states

| ID | Decision |
| --- | --- |
| A-02 | `delivered`: at least one device of at least one other member acknowledged receipt (socket or sync). Stored as a per-chat watermark holding the top two (seq, user) pairs, so a sender's own devices never count |
| A-03 | `read`: at least one other member's marker covers the seq. Only in DMs and groups ≤ 50; in larger groups the sender status stops at `delivered` |
| A-04 | Sender transitions: `sending→sent` (server ack), `sent→delivered→read` (may skip to `read`), `sending→failed` (permanent 4xx: blocked, not a member, validation, slow mode), `failed→sending` (user retry, same id). Network errors, 429 and 5xx keep `sending` with backoff. Never backwards |
| A-05 | Server transitions: `active→edited`, `edited→edited`, `active→deleted`, `edited→deleted`; `deleted` is final |
| A-06 | Edits have no time limit. Only the author, while still a member and not blocked. Forwarded messages are not editable. Edits trigger no push, even if they add a mention |
| A-07 | Delete for everyone: author while age < 48 h (at exactly 48 h rejected). Group admins may delete messages of members and admins (and their own) at any age; the owner may delete any. Nobody but the author deletes in a DM |
| A-08 | Deleting for everyone removes reactions, mentions, pin, link preview and attachments in the same transaction; no new reactions. Replies keep a reference whose preview reads "Deleted message" (client merge scrubs cached previews) |
| A-09 | Delete for me: a user-scoped hidden row and a user-scoped feed event; all own devices drop the message. It leaves that user's unread, last message, search, pins and file links. Not a server message state |
| A-10 | Forward: requires read access to the source. The copy carries content and original author's name only, no source chat or message id, so recipients without access learn nothing else. Files are copied, so deleting the original does not delete the copy |
| A-11 | One reaction per user per message (a new one replaces it), from a fixed emoji set. Message carries counts; own choice syncs as a user-scoped change |
| A-12 | Mentions are parsed from text by the server; `@name` of a non-member is plain text. Capped per message |
| A-13 | Text ≤ 4 096 characters, trimmed; zero-width-only counts as empty. Up to 10 attachments; text may be empty if there is one |
| A-14 | All writes go through REST (idempotent, in OpenAPI). The socket carries events, typing, delivery acks, presence watch and subscribe |

### Groups, blocks, bans

| ID | Decision |
| --- | --- |
| A-15 | Roles owner/admin/member. Admins: rename, photo, add members, invites, pins, history visibility, slow mode, promote members, remove members, delete messages (A-07). Admins can do **nothing** to the owner, and cannot demote or remove other admins; only the owner can |
| A-16 | The owner cannot leave without transferring ownership; a sole member leaving archives the group |
| A-17 | History visibility is evaluated when a member joins and fixed on the membership; toggling is not retroactive. New members start with unread 0. A rejoin starts a new visibility period |
| A-18 | A member removed by an admin cannot rejoin by link (an admin can add them back); one who left voluntarily can. A join by an existing member consumes no use |
| A-19 | Slow mode: 0–3 600 s, owner/admins exempt, enforced in Postgres inside the send transaction (`last_sent_at` under the chat lock), so it survives Redis loss. Idempotent resends are not penalised |
| A-20 | Blocking is a one-way record. While it exists the DM accepts no writes from either side (blocked: `CHAT_BLOCKED`; blocker: `BLOCKED_BY_YOU`). The blocked user still reads history, is not told explicitly beyond that error, stops seeing the blocker's presence, typing, last seen and new read markers, and cannot add them to groups. Deleting own messages stays allowed |
| A-21 | In shared groups a blocked sender's messages are visible, add no unread, and push nothing, mentions included. Unblocking makes later unread ones count again (the recount definition) |
| A-22 | Service ban: all sessions revoked, sockets closed on both copies, push tokens removed, login rejected with `ACCOUNT_BANNED`. Messages stay. After unban the user signs in again. Moderators cannot ban moderators |
| A-23 | Reports store references only, no text copy (erasure wins); a moderator sees only reported content, not whole chats |

### Unread, sync, search

| ID | Decision |
| --- | --- |
| A-24 | Unread = `last_seq − marker` minus own, deleted, hidden and blocked messages after the marker, computed by index range counts. Sending does not move the marker. Total includes muted chats. "Stored values" in AC-14 are the served counters, device (IndexedDB model) counters, read markers and the event log, compared with a naive row-by-row recount |
| A-25 | Feed: one event row per change and never one per member (D-01), so a message in a 10 000-member group writes one row; events hold references only (no content), and sync returns the current state of each touched entity with a revision. Read markers are chat events in chats ≤ 50 and user events otherwise. Removed chats yield only the "removed" change |
| A-26 | The 30-day threshold is measured from the age of the **oldest change the device has not received**: strictly older than 30 days → reset; more than 50 000 missed changes → reset. A quiet device with nothing missed is not reset |
| A-27 | The cursor advances only through sync responses. Socket events are applied through the same merge; a seq gap triggers a sync |
| A-28 | Seeded history writes no feed events (devices start from a bootstrap snapshot). AC-14 on a seeded db checks every change after the seed baseline |
| A-29 | The 50-member threshold is checked at request/emission time against the current member count |
| A-30 | Search has no stemming and no language setting; the last word matches as a prefix; newest first. Input is split into words, never passed as raw `tsquery`; at most 10 words of 64 characters count (splitting: A-82) |

### Presence, pushes, files

| ID | Decision |
| --- | --- |
| A-31 | Online = any live socket of the user on either copy. Hiding "last seen" hides the timestamp everywhere (profile, events, lists); the online indicator and typing stay. Presence is visible only to users sharing a chat |
| A-32 | Push grouping is **trailing**: the first eligible message opens a window `[t, t+5 s)`; one push is sent when it closes. A message at exactly t+5 s opens a new window. A send gate also keeps real sends ≥ 5 s apart per (device, chat) under worker lag |
| A-33 | Mentions never bypass the window. In a muted chat only mentioning messages enter the batch, so a mention inside a window yields one mention push after at most 5 s; ordinary muted messages are never counted. Muted if muted at message time or at send time; 8 h mute ends at exactly +8 h |
| A-34 | Push dedup key = (device, chat, window start), unique in Postgres and sent as the stub's idempotency key; `(device, message)` is also unique. Eligibility (membership, session, token, mute, block, message not deleted, device offline) is rechecked before every attempt. A request already in flight when a removal commits can still arrive; no attempt starts afterwards and no push is ever made for a seq after removal |
| A-35 | A device connected when a message is fanned out gets no push for it. After a Redis flush, pushes wait a grace period longer than the presence heartbeat; dead api instances expire in ≤ 3 s |
| A-36 | File link TTL 60 s. The URL is HMAC-signed for (file, user, session, expiry) and served by the api only to a request carrying that user's HttpOnly file cookie. Session, membership, history and message state are rechecked on serve, so removal breaks old links immediately |
| A-37 | Only sniffed PNG, JPEG, GIF, WebP are served inline; everything else as attachment `application/octet-stream`. Unattached uploads are deleted after 24 h |
| A-38 | Link preview for the first URL only; failure leaves the message unchanged |

### Accounts, limits, infrastructure

| ID | Decision |
| --- | --- |
| A-39 | Registration returns the same 202 whether or not the email exists; the account activates by an emailed link (an existing owner gets a notice instead). A taken username is a field error. Emails: confirmation, password reset, new sign-in notice |
| A-40 | A device is a session (tabs of one browser share it). Access JWT 15 min, checked against the session row on every request and handshake. Rotating refresh cookie with reuse detection; the immediately previous token is accepted for 10 s only while its successor is unused (lost response), otherwise the family is revoked |
| A-41 | Required limits: messages per user per chat (sliding window keyed by client id and body, so resends cost nothing; a slot is given back only if no message was stored); login failures per (account, IP) plus a per-account budget that exempts IPs with a past successful login (see A-80); registration per IP; invite creation and joining per user. Optional per-IP limits as in CLAUDE.md |
| A-42 | Redis down: message, upload and search limits fail open; login, registration, reset and invite join fail closed with a coded 503. Sending, syncing and reading keep working |
| A-43 | No nginx stickiness: Socket.IO runs websocket-only (polling disabled), so any copy can serve a connection |
| A-44 | `.env.example` seeds the **full** profile (first start takes several minutes; documented). CI and tests use `small` or empty. Full-seed perf runs by script; CI uses the small seed |
| A-45 | `.env.example` limits are high enough per IP that every acceptance scenario passes from one machine; `env/limiter.env` tightens them |
| A-46 | Time: all reads go through an async injected clock. `CLOCK_MODE=test` reads a frozen time or offset from a Postgres table shared by api and worker; refused when `NODE_ENV=production` |
| A-47 | Defaults where the assignment is silent: pnpm workspaces, Node 22 LTS images, nginx, Mailpit, MinIO, `nestjs-zod`, `orval` client generation, `unplugin-swc`, `@tanstack/react-virtual`, `sharp`, argon2id, a small service worker for offline app-shell reload |
| A-48 | Group limit, 48 h, 5 s, 8 h, 30 days, 50 000, 50 and 20 MB are shared constants, overridable by env |
| A-49 | Chat ids are numbers (shown by the push stub as "chat number"). Unreadable and non-existent chats both return 404 |
| A-50 | Usernames: 3–32 of `a–z 0–9 _`, case-insensitive unique, reserved list |
| A-51 | Latest releases of established majors rather than just-released ones: Node 22, pnpm 10, TypeScript 5.9, NestJS 11, Prisma 6, zod 4, Vitest 3, ESLint 9, BullMQ 5 |
| A-52 | `.env` holds host-view addresses (`localhost`) so tests and scripts work on the host; docker compose overrides the service addresses |
| A-53 | MinIO runs from the community image `pgsty/minio` (pinned tag, amd64 and arm64): official MinIO images are no longer published |
| A-54 | Search runs in stages: a newest-first walk of the last 2 000, then 16 000, then 128 000 messages of each of the caller's chats, stopping at the first window that surely holds a full page; a query of several words starts at 16 000. Only then is the GIN index asked for every match. One plan for all took 2.4 s for a rare prefix and 14 s for two common words |
| A-55 | A pending registration is stored per emailed link (own username and password), so a later registration of the same email cannot change what an earlier link creates. The account is created on confirmation |
| A-56 | Test files are named `<topic>.adv.spec.ts` (adversarial) and `<topic>.spec.ts` |
| A-57 | The compose network has a pinned subnet (`10.231.57.0/24`). A Docker-chosen `192.168.x` range once took over a home router's address and cut the host off from the internet |
| A-58 | Realtime broadcasts carry only the number of a quoted message: no text and no author, because its visibility depends on the viewer. Sync and history pages include both, and clients derive the preview from the quoted message when they hold it |
| A-59 | A new membership period carries `joinedSeq`; a device that sees it change drops that chat's cached messages and reloads, since changes during the absence were never sent to it |
| A-60 | Uploads are the raw file body (`application/octet-stream`), not multipart; the type comes from the content |
| A-61 | Read markers in a feed are chat events only in chats of at most 50; a reader's own devices learn the marker from the user-scoped unread change |
| A-62 | Presence is recomputed on each heartbeat and sent to watchers of this copy, not announced by events, so it stays correct when a copy dies or Redis is wiped |
| A-63 | Each copy re-checks its connections' sessions against Postgres on every heartbeat, so a revocation holds even if the cross-copy notice was lost |
| A-64 | nginx has a fixed address (`10.231.57.10`), the only proxy whose `X-Forwarded-For` the api honors; dynamic container addresses use the other half of the subnet |
| A-65 | Socket client events are limited to 30 per second per connection; frames over 16 KB close the connection |
| A-66 | Link previews are title and description only; "image previews" are WebP thumbnails of uploaded images. Fetched pages never cause a second request |
| A-67 | A job is claimed by a lease in Postgres (real time, not the substituted clock); BullMQ's lock and stall check use the same duration |
| A-68 | A push is sent only if the message is still eligible at send time; a read on another device does not cancel it. Pushes of one device and chat leave in order, at least one window apart |
| A-69 | A message that no api copy delivered live (`emitted:` key absent) makes the worker send a sync hint |
| A-70 | The push stub keeps shown keys and invalid tokens in an append-only file; its device page is published on a local port only, and nginx exposes just token issuing |
| A-71 | The web app is one client-only shell on a catch-all route; screens are chosen from the History API URL, so the same cached document opens any path offline |
| A-72 | A service worker caches the shell and the hashed build assets only; API, socket and file traffic is never cached |
| A-73 | The web client registers a push token from the stub by itself after sign-in; browser notification permission is not involved, the stub's device page shows the pushes |
| A-74 | A device keeps the newest 300 messages of each chat in IndexedDB; older pages are read from the API and at most 8 pages stay in memory |
| A-75 | Browser tabs of one device share IndexedDB; Web Locks let one tab at a time refresh the session and send the outbox |
| A-76 | `NEXT_PUBLIC_*` settings are built into the image (compose build arguments), so changing one needs `docker compose up --build` |
| A-77 | nginx re-resolves service names every 5 s, so recreated containers are found without restarting the proxy |
| A-78 | The limiter counts a message that was stored and gives a refused one back; concurrent requests that share a client id cannot free each other's slot |
| A-79 | A new member's feed of a chat starts one minute before the join: a change made just before can commit after their snapshot. Pages are filtered by history, so nothing earlier is shown |
| A-80 | When strangers have spent an account's login budget, each new address still gets one attempt per window. The owner can sign in from a new device; guessing stays limited per address |
| A-81 | Forwarding checks write access to the target before copying files, and first queues the removal of the copies for one hour later. That job deletes only objects no message owns, so refused, repeated and crashed forwards leave nothing behind |
| A-82 | Messages and queries are split into words the same way: NFC, lower case, runs of letters, marks and digits; everything else separates (`search_vector`, migration 0005). An address or link is found by its parts |
| A-83 | Delivery latency samples only acknowledgements within 30 s of sending; later ones measure how long the recipient was away |
| A-84 | A link that cannot be fetched leaves the message without a preview and leaves no failed job: otherwise anyone could fill the moderator's list with dead links |
| A-85 | The moderator's failed-job list is paged, newest first, 100 at a time |
| A-86 | Requests of the web client have a deadline: 30 s, uploads 5 min. Chats are sent side by side, each in order, so one unanswered request holds up its own chat only |
| A-87 | Composer drafts are kept on the device, per chat, and are not synchronised |
| A-88 | Presence writes, session checks and watcher updates run on separate timers of the heartbeat interval, because presence expires within seconds |
| A-89 | Changes to messages older than the 300 a device keeps are remembered in memory while the app is open, and applied to older pages on screen |
| A-90 | A client refused with `ACCOUNT_BANNED` tries to refresh, which ends its session |
| A-91 | `PERF_REPORT_ONLY=true` prints the big-group times without failing on them; CI sets it (D-12). Missing deliveries still fail |

## 4. Architecture

### 4.1 Stack

Exactly the assignment's stack. TypeScript strict everywhere; classes only for Nest constructs; pure functions elsewhere (CLAUDE.md).

### 4.2 Folder tree

```
.github/workflows/        CI: static, client check, tests, build, compose + e2e
apps/api/
  src/config/             env.ts, the only reader of process.env
  src/common/             guards, error filter, pipes, interceptors, clock provider
  src/infra/              prisma, redis, socket adapter, bullmq, storage, limiter
  src/modules/auth/       registration, login, refresh rotation, password reset
  src/modules/devices/    sessions list, ending, push token registration
  src/modules/users/      profile, username search, privacy settings
  src/modules/blocks/     block list
  src/modules/chats/      chat list, direct and group chats, settings, pins, mute
  src/modules/members/    roles, add, remove, leave, history visibility
  src/modules/invites/    links and joining
  src/modules/messages/   send, reply, forward, mentions, edit, delete, history pages
  src/modules/reactions/  reactions
  src/modules/reads/      read markers, readers, delivery watermarks
  src/modules/sync/       sequencer, change feed, bootstrap, reset
  src/modules/search/     full-text search
  src/modules/files/      upload, signed links, serving
  src/modules/presence/   online, typing, last seen
  src/modules/realtime/   gateway, rooms, cross-copy event gate
  src/modules/moderation/ reports, bans, failed jobs
  src/modules/metrics/    load summary, health
  test/attacker/          functional harness (client, socket, device, chaos, invariants)
  test/integration/       integration tests
  test/adversarial/       invariant and abuse tests
apps/worker/
  src/config/             env.ts
  src/infra/              db, redis, bullmq, storage, push, mail, socket emitter
  src/jobs/outbox-reconciler/  claims due outbox rows and enqueues them
  src/jobs/fanout/        realtime redelivery and push planning per message
  src/jobs/push/          grouped push sending
  src/jobs/link-preview/  SSRF-safe fetch
  src/jobs/image-preview/ thumbnails
  src/jobs/file-delete/   object removal, orphan cleanup
  src/jobs/email/         SMTP
  test/                   worker integration tests
apps/web/
  app/                    Next route files only (thin)
  pages/README.md         stops Next treating src/pages as Pages Router
  public/sw.js            offline app shell
  src/app/                providers, sync engine wiring, styles
  src/pages/              route compositions (auth, chats, search, group, invite, settings, devices, moderator)
  src/widgets/            chat list, message feed, composer, group panel, moderator panels
  src/features/           send, edit, delete, react, forward, mute, invite, search, block, report, admin
  src/entities/           user, chat, message, device
  src/shared/             ui kit, generated client, idb, socket client, lib, config
  src/config/             env.ts (server and NEXT_PUBLIC separately)
packages/db/
  prisma/                 schema, SQL migrations (constraints, indexes, functions)
  src/                    client factory, app clock, test databases
packages/shared/src/
  schemas/                zod: API, errors, socket events, job payloads
  rules/                  constants, permissions
  unread/                 unread calculation
  sync/                   merge function and device state
  message-state/          sender and server state machines
  jobs/                   job registry (types, attempts)
  result/                 Result type
services/push-stub/       src/config, signature, token issuing, chaos, device page
scripts/seed/             deterministic COPY seed (full, small)
scripts/load/             pnpm load
scripts/perf/             budget measurements
scripts/verify/           from-scratch recounts, seed and README checks
tests/stack/              compose-level chaos, big group, security
tests/e2e/                Playwright
infra/nginx|db|redis|minio/  proxy and service configuration
env/                      test-load and limiter overlays
docs/                     SECURITY-TESTS, BUGS_FOUND, ACCEPTANCE, PERFORMANCE
```

### 4.3 Topology

```
browser ──HTTP/WS──> nginx ──/──────────> web (Next.js)
                       ├──/api,/socket.io,/docs──> api1 | api2
                       └──/push-stub/tokens──────> push-stub <──signed HTTP── worker ×N
api1/api2 ──> Postgres (truth) · Redis (adapter, presence, typing, limits, BullMQ) · MinIO
worker ×N ──> Postgres · Redis (BullMQ, socket emitter) · MinIO · push-stub · Mailpit (SMTP)
migrate (one-shot): migrations + seed, api and worker wait for it
```

### 4.4 Main data structures

`users, sessions, refresh_tokens, email_tokens, blocks, chats(last_seq, membership_epoch, member_count), memberships(role, read_up_to, history_from_seq, muted_until, last_sent_at, removed_seq), membership_periods, invites, invite_uses, messages(seq, version, rev, state, tsv), attachments, files, reactions, mentions, hidden_messages, pins, chat_delivery, change_events(id, pos, chat_id, user_id, kind, ref), feed_head, outbox(type, payload, run_at, status, attempts, lease), push_batches, push_batch_items, reports, delivery_samples, seed_runs, test_clock`.

Key constraints: `UNIQUE(chat_id, seq)`, `UNIQUE(sender_id, client_msg_id)`, unique DM pair, one owner per group (partial unique), `CHECK(uses <= max_uses)`, `UNIQUE(device_id, chat_id, window_start)`, `UNIQUE(device_id, message_id)`, one open batch per (device, chat), `CHECK(state <> 'deleted' OR text IS NULL)`. Search: GIN `(chat_id, tsv)` via `btree_gin`. Lock order everywhere: chat → membership → message.

### 4.5 Flows

**Send (seq, idempotency, outbox).** web writes to the IndexedDB outbox → `POST /api/chats/:id/messages {clientMsgId}` via nginx → either api: auth (session in Postgres) → duplicate lookup (return the original; different body hash → conflict) → Redis message limiter → transaction: `SELECT … FOR UPDATE` chat; recheck duplicate, membership, block, ban, slow mode; `last_seq+1`; insert message, mentions, attachments, `change_events`, `outbox(fanout, link/image preview)` → commit → respond with seq → after the response path: publish realtime event and nudge the reconciler. Rejections roll back, so no seq is burned.

**Fan-out to 10 000 across both copies.** The committing api publishes one `chat.event {chatId, membershipEpoch, payload}` through the Redis adapter (server-side emit). Each copy, if its cached epoch for the chat is older, first evicts removed users from the local room (from Postgres), then emits locally to `chat:{id}`. No per-member write or per-member publish. The worker's `fanout` job republishes the same event through the Redis emitter (covers an api dying after commit; merge is idempotent) and plans pushes. Delivery acks are filtered by an in-memory watermark so 10 000 acks cause about one write.

**Pushes with grouping and retries.** `fanout` pages members (checkpointed), keeps offline devices with tokens that pass mute/mention/block rules, and upserts `push_batches` + items (uniques make reruns harmless), each with an outbox row due at window close. The reconciler enqueues due rows; `push` claims a lease, rechecks eligibility, applies the 5 s send gate, POSTs the signed request with the idempotency key. 2xx → sent; invalid token → delete token, drop; 500/timeout → `run_at` backoff in Postgres; attempts exhausted → `failed`, listed for the moderator.

**Device sync and reset.** On connect, reconnect, gap or timer: `GET /api/sync?cursor=N` → api runs the sequencer (advisory lock, numbers all committed unnumbered events from `feed_head`) → checks cursor validity and both thresholds → merges, per membership, events after N plus user events, limited to a page → hydrates current entities with history and hidden filters, plus per-chat unread → client applies them through the shared merge and stores state and cursor in one IndexedDB transaction → repeats while `hasMore`. `reset` → client drops cached state (keeps outbox), calls bootstrap (head position read first, then snapshot).

**Offline send from IndexedDB.** Composer writes `{clientMsgId, chatId, body, files}` to the outbox first; bubble shows `sending`. A single tab (Web Lock) flushes per chat in order: upload files, send, on ack replace the entry with the message. Reload offline is served by the service worker; the outbox is reread; the same id is resent, so duplicates are impossible.

**Member removal.** Admin → api: transaction locks chat then membership, checks permission, sets `removed_seq = last_seq`, closes the period, bumps `membership_epoch`, writes chat event, user event "removed" and outbox → after commit, asks every copy (with ack and timeout) to move the user's sockets out of the room, serialised per user against joins → responds. Even if a copy misses the request, the epoch gate evicts before the next emit. REST, search, files, sync and push all filter on the active membership.

**Recovery after `FLUSHALL`.** Messages, changes, memberships, markers, sessions and pending jobs are in Postgres. api instances notice the missing sentinel key, re-register heartbeats and presence for live sockets and send `resync` to clients; the reconciler finds pending outbox rows without a live BullMQ job and enqueues them (lease + db uniques prevent double effects); pushes wait for the presence grace period; limiter counters restart from zero.

**Mail.** api writes `outbox(email)` → worker sends to Mailpit with a deterministic `Message-ID`.

**Files.** Upload → api (size capped at nginx and api, sniffed) → MinIO + `files` row. Open → link endpoint (access check) → signed URL → api rechecks and streams. Delete for everyone → attachments removed in the transaction + `outbox(file-delete)`.

### 4.6 Risks to retire early

| Risk | Mitigation |
| --- | --- |
| Search on common words over 10M messages exceeds 300 ms | Retired in B3: the two-stage plan (A-54) took at most 13 ms on the full seed for rare, common, prefix and no-hit terms |
| 10 000 test sockets on one 8-core machine skew delivery timing | Multiple client processes, `nofile` ulimits, nginx `worker_connections`, timestamps from one monotonic host clock |
| Full seed duration and size | Measured in B3: 177 s and 4.9 GB on 8 cores; 41/41 seed checks pass |
| Global sequencer contention | Batching by design; measured under `pnpm load` |

## 5. Environment variables

Root `.env` holds everything; each app's `env.ts` parses only its own. Sensitive variables have **no default** (`.env.example` carries a placeholder). Apps: A api, W worker, F web, P push stub, L load/perf, S seed, C compose.

| Variable | Purpose | Sens. | Default | Used by |
| --- | --- | --- | --- | --- |
| `NODE_ENV` | mode | no | `production` | A W F P L S |
| `LOG_LEVEL` | log level | no | `info` | A W P |
| `NGINX_PORT` / `API1_PORT` / `API2_PORT` | host ports (api ports for tests) | no | `8080` / `3001` / `3002` | C |
| `NETWORK_PREFIX` / `APP_IMAGE` | compose network and image name | no | `10.231.57` / `messenger-app` | C |
| `POSTGRES_USER` / `POSTGRES_DB` | database identity | no | `messenger` | C |
| `POSTGRES_PASSWORD` | database password | **yes** | — | C |
| `DATABASE_URL` | connection string | **yes** | — | A W S L |
| `DB_POOL_SIZE` | pool size | no | `20` | A W |
| `POSTGRES_PORT` / `REDIS_PORT` | host ports | no | `5432` / `6379` | C |
| `REDIS_PASSWORD` | Redis auth | **yes** | — | C |
| `REDIS_URL` | connection string | **yes** | — | A W |
| `API_PORT` | listen port | no | `3000` | A |
| `API_INSTANCE_ID` | copy name | no | `api` | A |
| `APP_PUBLIC_URL` | links in emails, origin | no | `http://localhost:8080` | A W |
| `CORS_ALLOWED_ORIGINS` | CORS and socket origin allowlist | no | `http://localhost:8080` | A |
| `TRUSTED_PROXY_IPS` | peers whose `X-Forwarded-For` is honored | no | empty | A |
| `API_BODY_LIMIT_BYTES` | JSON body limit | no | `65536` | A |
| `JWT_ACCESS_SECRET` | access token signing | **yes** | — | A |
| `ACCESS_TOKEN_TTL_SECONDS` | access TTL | no | `900` | A |
| `REFRESH_TOKEN_TTL_DAYS` | refresh TTL | no | `60` | A |
| `REFRESH_REUSE_GRACE_SECONDS` | lost-response grace | no | `10` | A |
| `COOKIE_SECURE` | Secure cookies | no | `false` | A |
| `EMAIL_CONFIRM_TTL_HOURS` / `PASSWORD_RESET_TTL_MINUTES` | email token TTL | no | `24` / `30` | A |
| `S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET` | object storage | no | `http://minio:9000` / `us-east-1` / `files` | A W S |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | storage keys | **yes** | — | A W S C |
| `MINIO_PORT` / `MINIO_CONSOLE_PORT` | host ports | no | `9000` / `9001` | C |
| `FILE_LINK_SIGNING_SECRET` | link HMAC | **yes** | — | A |
| `FILE_LINK_TTL_SECONDS` | link lifetime | no | `60` | A |
| `FILE_MAX_BYTES` | upload limit | no | `20971520` | A F |
| `FILES_PER_MESSAGE_MAX` | attachments | no | `10` | A |
| `ORPHAN_UPLOAD_TTL_HOURS` | cleanup | no | `24` | W |
| `RETENTION_DAYS` / `RETENTION_INTERVAL_MS` | finished jobs, sent pushes, samples | no | `30` / `60000` | W |
| `PUSH_STUB_URL` | internal stub URL | no | `http://push-stub:4000` | W |
| `PUSH_STUB_PORT` | stub port | no | `4000` | P C |
| `PUSH_SIGNING_SECRET` | request HMAC | **yes** | — | W P |
| `PUSH_TOKEN_SECRET` | device token HMAC | **yes** | — | A P S |
| `PUSH_STUB_ADMIN_TOKEN` | test control endpoints | **yes** | — | P L |
| `PUSH_STUB_DATA_DIR` | persisted dedup store | no | `/data` | P |
| `PUSH_STUB_CHAOS` | **chaos switch** | no | `false` | P |
| `PUSH_STUB_CHAOS_FAIL_EVERY` | 500/timeout cadence | no | `5` | P |
| `PUSH_STUB_CHAOS_INVALID_RATE` | tokens turning invalid | no | `0.02` | P |
| `PUSH_STUB_CHAOS_DELAY_RATE` / `PUSH_STUB_CHAOS_DELAY_MS` | slow replies | no | `0.05` / `10000` | P |
| `PUSH_TIMEOUT_MS` | request timeout | no | `3000` | W |
| `PUSH_GROUP_WINDOW_MS` | grouping window | no | `5000` | W |
| `PUSH_MAX_ATTEMPTS` / `PUSH_BACKOFF_BASE_MS` | retries | no | `10` / `1000` | W |
| `SMTP_HOST` / `SMTP_PORT` / `MAIL_FROM` | mail | no | `mail` / `1025` / `noreply@messenger.local` | W |
| `MAILPIT_UI_PORT` | mail box UI | no | `8025` | C |
| `WORKER_CONCURRENCY` | jobs in parallel | no | `50` | W |
| `JOB_MAX_ATTEMPTS` / `JOB_BACKOFF_BASE_MS` / `JOB_LEASE_MS` | job policy | no | `5` / `1000` / `15000` | W |
| `RECONCILE_INTERVAL_MS` / `RECONCILE_BATCH` | outbox polling | no | `200` / `1000` | W |
| `FANOUT_BATCH_SIZE` | members per page | no | `500` | W |
| `LINK_PREVIEW_TIMEOUT_MS` / `LINK_PREVIEW_MAX_BYTES` / `LINK_PREVIEW_MAX_REDIRECTS` | fetch caps | no | `5000` / `1048576` / `3` | W |
| `LINK_PREVIEW_TEST_ALLOW_HOSTS` | honored only when `NODE_ENV=test` | no | empty | W |
| `DELETE_WINDOW_HOURS` | delete for everyone | no | `48` | A F |
| `MUTE_SHORT_HOURS` | timed mute | no | `8` | A F |
| `SYNC_MAX_AGE_DAYS` / `SYNC_MAX_CHANGES` / `SYNC_PAGE_SIZE` | sync | no | `30` / `50000` / `1000` | A |
| `READ_RECEIPT_MAX_MEMBERS` | receipts threshold | no | `50` | A |
| `GROUP_MAX_MEMBERS` | group size | no | `10000` | A |
| `MESSAGE_MAX_CHARS` / `MENTIONS_MAX` | message caps | no | `4096` / `50` | A |
| `SLOW_MODE_MAX_SECONDS` | slow mode range | no | `3600` | A |
| `TYPING_TTL_MS` / `TYPING_THROTTLE_MS` | typing | no | `5000` / `2000` | A F |
| `PRESENCE_HEARTBEAT_MS` / `PRESENCE_TTL_MS` / `PRESENCE_GRACE_MS` | presence | no | `1000` / `3000` / `5000` | A (TTL and grace also W) |
| `METRICS_WINDOW_MINUTES` | load summary | no | `15` | A |
| `LIMIT_MESSAGES_MAX` / `LIMIT_MESSAGES_WINDOW_S` | per user per chat | no | `20` / `10` | A |
| `LIMIT_LOGIN_MAX` / `LIMIT_LOGIN_WINDOW_S` | failures per (account, IP) | no | `10` / `900` | A |
| `LIMIT_LOGIN_ACCOUNT_MAX` | failures per account from unknown IPs | no | `50` | A |
| `LIMIT_LOGIN_FIRST_MAX` / `LIMIT_LOGIN_ADDRESS_MAX` | first attempts of a new address; failures per address | no | `3` / `300` | A |
| `LIMIT_RESET_MAX` / `LIMIT_RESET_WINDOW_S` | reset emails per address, window | no | `5` / `3600` | A |
| `LIMIT_REGISTER_MAX` / `LIMIT_REGISTER_WINDOW_S` | registration per IP | no | `300` / `3600` | A |
| `LIMIT_INVITE_CREATE_MAX` / `LIMIT_INVITE_CREATE_WINDOW_S` | invites created per user | no | `30` / `3600` | A |
| `LIMIT_INVITE_JOIN_MAX` / `LIMIT_INVITE_JOIN_WINDOW_S` | joins per user | no | `30` / `600` | A |
| `IP_LIMITS_ENABLED` | optional per-IP layer | no | `true` | A |
| `IP_LIMIT_LOGIN_MAX` | per-IP login limit | no | `10000` | A |
| `IP_LIMIT_LOGIN_WINDOW_S` | its window | no | `60` | A |
| `IP_LIMIT_REGISTER_MAX` | per-IP registration limit | no | `300` | A |
| `IP_LIMIT_REGISTER_WINDOW_S` | its window | no | `3600` | A |
| `IP_LIMIT_RESET_MAX` | per-IP password reset limit | no | `100` | A |
| `IP_LIMIT_RESET_WINDOW_S` | its window | no | `60` | A |
| `IP_LIMIT_UPLOAD_MAX` | per-IP upload limit | no | `2000` | A |
| `IP_LIMIT_UPLOAD_WINDOW_S` | its window | no | `60` | A |
| `IP_LIMIT_SEARCH_MAX` | per-IP search limit | no | `6000` | A |
| `IP_LIMIT_SEARCH_WINDOW_S` | its window | no | `60` | A |
| `IP_LIMIT_SOCKET_MAX` | per-IP socket handshakes limit | no | `30000` | A |
| `IP_LIMIT_SOCKET_WINDOW_S` | its window | no | `60` | A |
| `SEED_ENABLED` / `SEED_PROFILE` / `SEED_RANDOM_SEED` | seed | no | `true` / `full` / `42` | S |
| `SEED_DEMO_PASSWORD` | demo logins password | **yes** | — | S L |
| `CLOCK_MODE` | `system` or `test` | no | `system` | A W |
| `API_INTERNAL_URL` | server-side web → api | no | `http://nginx` | F |
| `NEXT_PUBLIC_API_BASE_URL` / `NEXT_PUBLIC_SOCKET_URL` / `NEXT_PUBLIC_PUSH_STUB_PATH` / `NEXT_PUBLIC_FILE_MAX_BYTES` | browser config | no | `` / `` (same origin) / `/push-stub` / `20971520` | F |
| `LOAD_BASE_URL` / `LOAD_USERS` / `LOAD_DEVICES` / `LOAD_DURATION_S` / `LOAD_MSG_RATE` / `LOAD_DROP_RATE` | load | no | `http://localhost:8080` / `1000` / `3` / `600` / `50` / `0.1` | L |
| `LOAD_GROUP_SIZE` / `LOAD_SEED` / `LOAD_FLUSH_AT_S` | load | no | `6` / `1` / `0` (never) | L |
| `PERF_BASE_URL` / `PERF_SAMPLES` / `PERF_CONCURRENCY` | perf | no | `http://localhost:8080` / `500` / `4` | L |
| `PERF_BIG_MEMBERS` / `PERF_BIG_SENDS` / `PERF_BIG_CONCURRENCY` / `PERF_REPORT_ONLY` | perf | no | `10000` / `100` / `1` / `false` | L |

Any variable added during the build goes into both `.env.example` and this table; `pnpm verify:env` fails if an `env.ts` key is missing from either.

### Profiles

| Profile | How | Content |
| --- | --- | --- |
| default | `.env.example` | required limits at the values above; per-IP on, loose enough for all acceptance scenarios; full seed; chaos off |
| test/load | `.env` + `env/test-load.env` (compose: `ENV_PROFILE_FILE=env/test-load.env`) | registration, login, invite and per-IP limits ×100; message limit stays 20/10 s; small or no seed; `NODE_ENV=test`, `CLOCK_MODE=test` for tests (load keeps `system`) |
| limiter | `.env` + `env/limiter.env` | tight login, registration, invite and per-IP limits (single digits) with short windows; used only by limiter tests |

## 6. Threat model

Assets: messages, files, membership, sessions, push tokens, unread state. Attackers: outsider (O), logged-in non-member (N), removed member (R), blocked user (K), banned user (B), malicious member or admin (G), stolen or ended device (D), flooder (F).

| # | Area | Abuse case | Attacker | Defence | Test |
| --- | --- | --- | --- | --- | --- |
| T01 | Auth | Enumerate accounts via login, register, reset (body, status) | O | uniform responses, dummy hash | `AA:auth-enum` |
| T02 | Auth | Tampered, `alg:none`, expired token, on REST and handshake | O D | pinned alg, expiry, session lookup | `AA:auth-tokens` |
| T03 | Sessions | Reuse a rotated refresh token | D | family revocation | `AA:auth-tokens` |
| T04 | Sessions | Ended device keeps socket, token, pushes, file links; also after flush | D | revoke, cross-copy disconnect, token delete, Postgres checks | `AA:devices` |
| T05 | Sessions | End or list another user's device | N | ownership in query | `AA:idor` |
| T06 | Sessions | CSRF on refresh/logout; cross-origin socket | O | SameSite=Strict, Origin check | `AA:auth-tokens` |
| T07 | Auth | Reuse or guess email confirm/reset token | O | hashed, single use, TTL | `AA:auth-tokens` |
| T08 | IDOR seq | Message, page, reactions, readers, pins by guessed chat/seq/id | N R | membership + history filter in query, 404 | `AA:idor` |
| T09 | IDOR search | Search with foreign `chatId`; hits before join or after removal | N R | membership joined in the search query | `AA:idor`, `AA:history-visibility` |
| T10 | IDOR files | Guess file id; reuse another's or expired link; tamper signature; attach another's file to own message | N R D | A-36, ownership on attach | `AA:files` |
| T11 | IDOR socket | Subscribe or type into foreign chat; watch presence of strangers; ack delivery for foreign chat | N R | handler-level checks | `AA:socket-authz` |
| T12 | IDOR sync | Foreign, negative, future, non-numeric cursor | N | query scoped to caller, validation | `AA:sync-hostile` |
| T13 | IDOR forward/reply | Forward or reply to an unreadable message to leak it | N R | source access check | `AA:idor` |
| T14 | Removed | Race removal with send, join, sync, push, link | R | locks, epoch gate, per-user join serialisation | `AA:removal-race` |
| T15 | Roles | Member performs admin actions; admin of G1 on G2 | G | shared permission rules server-side | `AA:roles` |
| T16 | Roles | Admin removes/demotes owner or admins; concurrent demotions; owner count 0 or 2 | G | rules + row locks + unique owner | `AA:roles` |
| T17 | Roles | Add a user who blocked you; exceed member limit; invite after demotion | G K | checks under chat lock | `AA:roles`, `AA:member-limit` |
| T18 | Invites | Exceed limit by racing; expired or revoked link; guess token; removed member rejoins | F R | conditional update, 128-bit token, A-18 | `AA:invite-limit` |
| T19 | Block/ban | Blocked writes/reacts/edits in DM, mentions for push in group; sees presence | K | A-20, A-21 | `AA:block` |
| T20 | Block/ban | Banned uses old token, socket, refresh, new login | B | revocation | `AA:ban` |
| T21 | Moderation | Normal user calls moderator routes; self-promotion | N G | moderator guard; flag not writable | `AA:permissions-sweep`, `AA:mass-assignment` |
| T22 | Socket rooms | Unauthenticated connection; client-chosen room; stale rooms after removal/ban | O R B | server-only joins | `AA:socket-authz` |
| T23 | Mass assignment | `senderId, seq, version, chatId, role, isModerator, createdAt, deletedAt, uses, state` | G | strict zod objects | `AA:mass-assignment` |
| T24 | Uploads | > 20 MB; MIME spoof; HTML/SVG script; path traversal name; image bomb | G | caps, sniffing, attachment + nosniff, server keys, pixel limit | `AA:files`, `ST:upload-413` |
| T25 | SSRF | Preview of loopback, private, link-local, metadata, IPv6, service names, redirect, DNS rebinding, huge or slow body | G | resolve-and-pin, per-hop check, caps | `AA:link-preview`, `W:jobs/link-preview/domain/address` |
| T26 | XSS | `<script>`, `javascript:` in text, names, titles, file names, push page | G | text rendering, link sanitiser, CSP, escaped stub page | `E:xss`, `PS:push-stub`, `WU:shared/lib/safe-link` |
| T27 | Limits | > 20 msgs/10 s in parallel across copies; resend abuse | F | atomic Lua sliding window | `AA:message-limit` |
| T28 | Limits | Bypass slow mode with parallel sends or Redis flush | G F | Postgres enforcement | `AA:slow-mode` |
| T29 | Limits | Login brute force, mass registration, invite spam | F | required limits + `Retry-After` | `AA:auth-limit` |
| T30 | Per-IP | Flood from one IP on login/register/reset/upload/search: others unaffected | F | per-IP keys | `AA:ip-limit`, `ST:ip-limit` |
| T31 | Per-IP | Spoofed `X-Forwarded-For` to bypass or frame a victim; direct-to-api request | F | trust only nginx, nginx overwrites header | `ST:xff` |
| T32 | Per-IP | Distributed failed logins to lock victim out | F | known-IP exemption; one attempt for each new address | `AA:auth-limit` |
| T33 | Per-IP | Socket handshake flood drops others | F | per-IP handshake limit, live sockets untouched | `ST:handshake-flood`, `AA:socket-authz` |
| T34 | Flood | Typing, delivery-ack, subscribe event floods; oversized socket frames | F G | per-socket throttles, `maxHttpBufferSize` | `AA:socket-authz` (hostile socket input) |
| T35 | Push | Forged token; register another device's token; bad stub signature | O G | signed tokens, one owner, HMAC + timestamp | `AA:devices`, `PS:push-stub` |
| T36 | Unread | Move marker backwards or beyond `last_seq`; mark others' | G | `GREATEST`/`LEAST`, own row only | `AA:unread-race` |
| T37 | Privacy | Hidden last seen leaks via profile, events, lists | N G | one serializer | `AA:last-seen` |
| T38 | Input | Empty/huge/zero-width text, bad ids, fractional or huge numbers, `__proto__`, malformed JSON, wrong content type, SQL/tsquery syntax, NUL bytes, invalid UTF-8 | any | zod, parameterised SQL, global filter | `AA:input`, `AA:input-limits` |
| T39 | Secrets | Tokens, links, message text in logs | operator error | redaction | `AA:log-leak` |

## 7. Test plan

### 7.1 Layers

| Layer | Content |
| --- | --- |
| Unit + property (`S:`, `domain/`) | permissions (every role × action × target); unread (random histories vs naive model); merge (any order, duplicates, partial windows converge; reply scrubbing); both state machines (full matrix); push grouping and eligibility; retry policy; SSRF address classifier; link sanitiser; zod boundaries |
| Integration (`AI:`, `W:`) | each module against real Postgres, Redis, MinIO, BullMQ; migrations and constraints; OpenAPI declares the error schema on every route; outbox claim/lease; sequencer under parallel writers; seed determinism |
| Adversarial (`AA:`) | two real api processes, real workers, push stub, Mailpit; scenarios in 1.5 and section 6; harness per the skill (`client`, `burst`, `socket`, `device`, `chaos`, `stubs`, `clock`, `assertInvariants`) |
| Chaos (`ST:`) | `kill -9` worker and api; `FLUSHALL`; Redis restart; push chaos; network drops |
| Load (`SC:load`) | LD-01/02, with `FLUSHALL` variant |
| Performance (`SC:perf`, `pnpm perf big-group`) | PF-01..04 and INV-09; full results in `docs/PERFORMANCE.md` and here |
| Web unit (`WU:`) | sync engine (fake IndexedDB), outbox, tab leadership, virtual window and anchoring, form error mapping, URL state |
| E2E (`E:`) | `two-devices, offline-sync, offline-send, remove-member, muted-mention` (required) + `auth-devices, direct-chat, group-invite, group-admin, attachments, edit-delete, presence, search, url-state, feed-virtualized, mobile-375, forms, moderator, xss` |

### 7.2 `assertInvariants()`

SQL recount of: order (`1..last_seq`), idempotency, unread (served vs naive, total = sum, marker ≤ last_seq), feed (every changed entity has an event; replay from zero or from the baseline equals the tables, per user; positions unique), erased state, membership leakage (feed, socket log, pushes, search), invites, pushes (uniques, no outbox row lost). It has its own test: `AI:invariants` corrupts each property and expects failure.

### 7.3 Invariant and acceptance mapping

Invariants → files: table 1.5. Acceptance checks → files: table 1.8.

### 7.4 Concrete boundary scenarios

48 h (−1 s ok, exact and +1 s rejected) · 5 s (messages at 0, 4.999 s → one push; at 5 s → second) · 8 h mute (−1 s silent, exact pushes) · invite expiry (−1 s ok, exact and +1 s fail) · sync age (30 d ok, +1 s reset) · sync count (50 000 ok, 50 001 reset) · slow mode (N−1 s reject, N ok) · message window (21st rejected, accepted after 10 s) · receipts (50 yes, 51 no) · group size (10 000 ok, 10 001 rejected) · file (20 MB ok, +1 byte 413) · refresh grace (10 s) · file link TTL (60 s).

### 7.5 Mutation check (B11)

`pnpm mutation` (`SC:verify/src/mutation`, own CI job) applies one change at a time, runs the mapped test, expects failure, restores: auth guard · membership check (REST) · membership check (socket subscribe) · username validator · seq constraint · idempotency constraint · edit version check · invite guard · push dedup key · message limiter · per-IP limiter. See `docs/SECURITY-TESTS.md`.

## 8. Commit plan

11 commits, Conventional Commits, each pushed and green in GitHub Actions before the next block (D-05). Each ships its tests and passes typecheck, lint, tests and build.

| # | Commit | Contents | Tests proving it |
| --- | --- | --- | --- |
| B1 | `chore: scaffold workspace, env and CI` | pnpm workspace, TS strict, lint incl. FSD boundaries and clock ban, all `env.ts`, `.env.example`, compose (postgres, redis), shared skeleton, `ci.yml`, `ci:local` | env fail-fast tests, `verify-env` |
| B2 | `feat(db): schema, constraints and shared domain` | Prisma schema, SQL migrations, indexes, clock, permissions, unread, merge, state machines | `S:*` unit + property, `DB:constraints` |
| B3 | `feat(seed): deterministic full and small seed` | COPY seed, demo users, migrate service | `verify-seed`, determinism; full run timed; search query spike |
| B4 | `feat(api): core, auth, devices, users, blocks, bans, limits` | error filter, OpenAPI `/docs`, generated client + diff check, auth, sessions, users, blocks, bans, limiters | auth, token, device, enum, limiter, input tests; harness |
| B5 | `feat(api): chats, messages, sync, search, files, reports` | everything in the chats/messages domain, sequencer, feed, MinIO | order, idempotency, unread, catch-up, edit/delete, invite, roles, IDOR, files, search, `assertInvariants` |
| B6 | `feat(api): realtime across two copies` | gateway, adapter, epoch gate, presence, typing, last seen, nginx, two api services | realtime, removal race, socket authz, presence |
| B7 | `feat(worker): outbox, fan-out, pushes, previews, files, mail` | reconciler, jobs, push stub, Mailpit, failed jobs, metrics | push once/rules, jobs, SSRF, kill and flush tests |
| B8 | `feat(web): messenger client` | FSD app, IndexedDB, outbox, sync engine, virtual feed, all screens, service worker, 375 px | `WU:*`, FSD lint, build |
| B9 | `test(perf): load, performance budgets and big group` | `pnpm load`, `pnpm perf`, big group, flush under load, `verify-state` | AC-10, 12, 13, 14; numbers recorded |
| B10 | `test(e2e): cross-stack adversarial and Playwright` | `tests/stack`, `tests/e2e`, CI compose job | all e2e, permissions, rate-limit, XSS through nginx |
| B11 | `docs: README, security report, acceptance results` | README, `SECURITY-TESTS.md`, `ACCEPTANCE.md`, `BUGS_FOUND.md`, mutation check, clean-checkout run | AC-01..17, mutation results |

README sections (DL-18..26) plus demo logins are written in B11 and checked by `SC:verify/src/readme`.

## 9. Progress checklist

- [x] Phase 0: plan approved
- [x] B1 scaffold, env, CI
- [x] B2 schema and shared domain
- [x] B3 seed (full seed: 177 s, 4.9 GB, 41/41 checks)
- [x] B4 api core
- [x] B5 chats, messages, sync, search, files
- [x] B6 realtime and two copies
- [x] B7 worker, push stub, mail
- [x] B8 web
- [x] B9 load and performance (CI green; targets not met are in `docs/PERFORMANCE.md`)
- [ ] B10 cross-stack and e2e
- [ ] B11 docs, acceptance, mutation, clean checkout

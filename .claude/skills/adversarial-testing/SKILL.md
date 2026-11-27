# Adversarial testing — messenger

Goal: find bugs, not confirm the happy path. Every test must be able to fail. A few sharp tests beat many shallow ones. The exact numbers come from ASSIGNMENT.md: 50 concurrent senders, 10 duplicate sends, a 48 h delete window, 5 s push grouping, an 8 h mute, 30 days or 50 000 changes of sync lag, 20 messages per 10 s, invite limit 50 with 100 joiners, 20 MB files, read receipts up to 50 members, 10 000-member groups, and the latency budgets. Limit values are read from `.env`, never hard-coded in tests.

## Setup

- Use real Postgres 16 and Redis 7 (docker compose or testcontainers). Never mock the db, Redis, BullMQ or Socket.IO.
- Most tests run against the real Nest app on an ephemeral port, with real `worker` processes, the real push stub and the real mail stub.
- A cross-stack suite runs through nginx with two `api` copies, one or more `worker` copies, MinIO and the push stub. Use it for multi-copy, client-IP, realtime, big-group, chaos and load scenarios.
- Keep a small harness of functional helpers in `apps/api/test/attacker/`:
  - `client({ ip, auth, apiCopy? })`: real HTTP. A distinct source IP comes from `localAddress: '127.0.0.N'`. Optionally pin a specific `api` copy, bypassing nginx.
  - `burst(n, fn)`: truly parallel requests released by one start barrier.
  - `socket({ auth, apiCopy })`: a real Socket.IO client that records every event it receives, with its chat, seq and arrival time. It has `drop()` (abrupt disconnect) and `reconnect()`.
  - `device({ user })`: a headless device model. It keeps a sync cursor and a local state built with the same `packages/shared` merge functions the web uses. It has `goOffline()`, `goOnline()`, `sync()` and `snapshot()`.
  - `chaos`: `killWorker()` (SIGKILL), `restartWorker()`, `killApi(copy)`, `flushRedis()`, `restartRedis()`.
  - `stubs.push`: received pushes per device, chaos mode on/off, `invalidateToken(t)`, `setLatency(ms)`, `failNext(n, '500' | 'timeout')`.
  - `stubs.mail`: received emails.
  - `clock`: advances the shared test clock read by api and worker. No real sleeps.
  - `assertInvariants()`: see below.

### `assertInvariants()`

Run it at the end of every concurrency, chaos and sync test. It recomputes everything from scratch in SQL and compares:

- **Order:** for every chat, the message seqs are exactly `1..chat.last_seq`. They are unique, with no gaps and no duplicates.
- **Idempotency:** at most one message per `(chat, sender, client_msg_id)`.
- **Unread:** every stored unread counter equals the from-scratch recount. That recount counts messages after `read_up_to`, minus the user's own, deleted ones and those from blocked senders. The total equals the sum of the per-chat counters. Nothing is negative. `read_up_to ≤ last_seq`.
- **Change feed:** each user's feed numbers strictly increase. Replaying the feed from zero gives the same projection as the current tables.
- **State:** a deleted message has no text, no attachments rows and no stored files (once its file-deletion job is done). No edit is newer than a delete. `version` never decreases.
- **Membership:** a removed member has no feed entry, socket event, push or search hit for any seq after their removal seq.
- **Invites:** `uses ≤ max_uses`. Members who joined through the link equal `uses`.
- **Pushes:** at most one push per `(device, chat, grouping window)` and per event. Every outbox row is `done`, `pending` or `failed` (visible to moderators). None is lost.

## Concurrency (most important)

Run each race in a loop of about 20 iterations. End each one with `assertInvariants()`.

- **Gap-free order:** 50 members send to one group at once, split across both `api` copies. Seqs are `1..50` with no gaps. Every socket and every `device.sync()` shows the same order. Repeat with some sends rejected mid-transaction (validation, rate limit, removed sender): rejected sends must not burn a seq.
- **Idempotent send:** the same `client_msg_id` sent 10× in parallel across both copies gives one message and the same seq in every response. The same id with a different body or a different chat gives a clear error, not a second message. A retry after `killApi(copy)` mid-request returns the original seq.
- **Unread race:** new messages, reads on two devices of one user, a delete-for-everyone of an unread message and a block of the sender all run in parallel. Counters equal the recount and the total equals the sum. A stale "read up to N−5" arriving after "read up to N" does not move the marker back.
- **Edit vs delete:** an edit and a delete-for-everyone land at once, and the message ends deleted on every device. Two edits with the same base version produce one winner, the other gets a version-conflict error, and every device shows the winner. An edit with an old version never overwrites a newer one.
- **Removal vs send:** an admin removes member M while someone sends to the group. Once the admin's "removed" response returns, M gets no newer message through socket, REST (by seq or by page), sync, search, file link or push. A message sent at the same moment is visible to M if and only if its seq is below M's removal seq.
- **Invite limit:** 100 parallel joins on a link with limit 50 give exactly 50 new members, and the other 50 get one stable error code. A join one second after expiry fails. A joiner who is already a member does not use up a slot.
- **Concurrent admin actions:** two admins demote each other at once, and an admin removes the owner. The group always keeps an owner and the result follows the rules in `packages/shared`.
- **Delete window:** delete-for-everyone at 48 h − 1 s works. At 48 h and at 48 h + 1 s it is rejected with a code. A group admin deleting someone else's message follows its own documented rule.
- **Slow mode:** N parallel sends from one member inside the slow-mode window give exactly one success. The others get a code with a retry-after. This holds across both copies and after `flushRedis()`. If slow mode is enforced in Redis, document and test the reset behaviour.

## Sync and devices

- **Offline catch-up:** a device goes offline. The group then gets 5 000 changes: new messages, edits, deletes, reactions, a member leaving and setting changes. After `sync()` its `snapshot()` deep-equals an always-online device, and the sync takes under 1 s.
- **Reset threshold:** a cursor 50 000 changes + 1 behind, or one with the clock 30 days + 1 s ahead, gets the "reload" command. One change below either boundary syncs normally.
- **Hostile cursors:** a cursor from another user, a negative cursor, a future cursor or a non-numeric one gets an error code, never another user's changes and never a 500.
- **Duplicate and reordered delivery:** property tests on the shared merge function. The same changes fed in any order with duplicates (socket and sync overlapping) give the same state.
- **Reconnect mid-sync:** `drop()` during paginated sync, then reconnect. No change is lost or applied twice.
- **Terminated device:** ending device D from another device rejects D's refresh token, disconnects D's sockets on both copies, and stops D's pushes. A reconnect with the old token fails. This still holds after `flushRedis()`, so session checks hit Postgres.

## Pushes and the push stub

- **Online devices:** a device with an open socket on either copy gets no push. A device that disconnects then gets pushes for later messages.
- **Grouping:** three messages to one device in one chat within 5 s give one push ("3 new messages"). One at 5 s + 1 s starts a new window. Two chats never merge.
- **Mute:** a muted chat sends no push, but an `@mention` does. An 8 h mute starts pushing again at 8 h exactly, not 8 h − 1 s.
- **Block:** a blocked user's messages in a shared group give no push and no unread increment. They cannot write to the DM at all (stable error code).
- **Chaos mode:** with every fifth push failing with 500 or a timeout and 10 s delays, every expected push arrives exactly once, with stub-side dedup by idempotency key checked. Tokens the stub reports invalid are deleted and never retried.
- **Signature:** a push with a bad signature is rejected by the stub. A forged token not issued by the stub is not accepted at device registration.

## Redis, workers and jobs

- **`FLUSHALL` mid-conversation:** while messages, reads and a big-group fan-out are running, `flushRedis()`. No message or change is lost (checked against Postgres). Sockets reconnect and sync. Presence rebuilds once clients reconnect. The reconciler re-enqueues pending outbox jobs, and each push goes out exactly once.
- **Worker `kill -9`:** kill the worker mid-push fan-out to the 10 000-member group, then restart. Every eligible device got exactly one push.
- **Two workers:** with two or more `worker` copies on the same queue, every job has its effect once (push, email, preview, file deletion).
- **Failed job:** a job that has used up its retries shows on the moderator page with its error. A manual retry runs it once. A second click while it runs does not run it twice. A non-moderator gets 403.
- **Link previews:** a preview job that fails or times out does not block or alter the message. A retried preview writes once.

## Big group and performance

- **10 000 members:** online members spread across both copies. Send p99 is under 200 ms and every connected socket receives the message within 1 s. Assert from the recorded arrival times, not from logs.
- **Budgets on the full seed (p95):** chat list under 150 ms, feed page under 100 ms, sync after an hour offline under 1 s, search under 300 ms. Measure with a script and record the numbers. A smaller CI seed only checks for regressions.

## Time edges

Use `clock`, never sleeps. Test at boundary − 1 s, at the boundary and at boundary + 1 s for the 48 h delete window, 5 s push grouping, 8 h mute, invite expiry, the 30-day sync threshold, the N-second slow mode and the 10 s message window. All timestamps are stored in UTC.

## Permissions

- **Route sweep:** iterate the Nest route table and the gateway's event handlers. Every protected route returns 401 without credentials. Every moderator route returns 403 for a normal user. Every chat-scoped route returns 403 or 404 for a non-member. This one test replaces dozens of hand-written ones.
- **IDOR across every channel:** user A cannot read chat X, of which A is not a member, through any of these:
  - a message by `(chat, seq)` or by id, or a page of the feed;
  - reactions, readers ("who read it") or pinned messages;
  - search, including a search with `chatId=X`;
  - a file, by guessed key, an old link or a link issued to someone else;
  - a socket `join` or `subscribe` to X's room, or typing events into X;
  - sync (no X changes in A's feed);
  - forwarding, which cannot copy a message out of a chat A cannot read.
- **Group roles:** a member cannot rename, change the photo, pin, remove members, delete others' messages, toggle history visibility or set slow mode. An admin of group G1 cannot do any of that in G2. An admin cannot remove or demote the owner unless the rules allow it.
- **History visibility:** with history hidden, a new member gets nothing before their join seq through any channel above.
- **Service ban:** a banned user cannot send by REST or socket, and their sockets are disconnected on both copies. Their messages follow the documented rule. An unbanned user regains access.
- **Last seen:** a user who hid "last seen" does not leak it through the profile, presence events, chat list or socket payloads.
- **Tokens:** a tampered token, `alg: none`, an expired token, and reuse of an already-rotated refresh token are all rejected, and the reuse revokes the whole token family. Every socket handshake checks the same rules.
- **Mass assignment:** extra body fields such as `senderId`, `seq`, `version`, `chatId` on edit, `role`, `isModerator`, `createdAt`, `deletedAt` and `uses` are rejected or ignored.
- **Realtime:** an unauthenticated connection is rejected. A message sent on copy B reaches a client on copy A within 1 s. A removed member's socket stops getting the room's events right away, on both copies.

## Files and link previews

- **Uploads:** 20 MB + 1 byte gets 413 at nginx and at the api with the shared error shape. A file whose content does not match its declared type is rejected or stored as `application/octet-stream`. A path-traversal file name (`../../x`) is neutralised. An HTML or SVG upload is served with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`, so it cannot run script.
- **Links:** a file link expires after its TTL. It does not work for another user, and stops working for a member removed after it was issued. A tampered signature fails.
- **Delete-for-everyone:** the file is gone from storage once the deletion job finishes, and old links return 404.
- **SSRF:** preview URLs pointing at `localhost`, `127.0.0.0/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254.169.254`, `::1`, the compose service names (`postgres`, `redis`, `minio`, `api`) or a public host that redirects or DNS-rebinds to them produce no request to those targets. Preview fetches have a size limit, a time limit and a redirect cap.
- **XSS:** message text, user names, group names and preview titles containing `<script>`, `javascript:` links and the like render as text in the web app (checked in Playwright). They are stored unchanged.

## Rate limiting

### Required by the assignment (always on)

- **Messages:** at most 20 messages per 10 s per user per chat, across both copies and with parallel bursts. Message 21 gets 429 (or a socket ack error) with a stable code and `Retry-After`. Another chat and another user are unaffected.
- **Auth and invites:** login, registration and invite creation or joining limits match `.env`. Excess requests get 429 with `Retry-After`.
- **Shared limit:** counters are shared across both `api` copies, and N parallel requests cannot go over the limit.
- **Slow mode:** see Concurrency.

### Optional hardening: per-IP limits (keep them)

Run these with the limiter profile on.

- **Flood:** A floods login, registration, upload or search from IP X and gets 429 with `Retry-After`, while B and C on other IPs keep getting 2xx.
- **Account lockout abuse:** an attacker who fails logins for victim V from many IPs does not lock V out of logging in from V's own IP. The account-keyed limit has to be designed around this.
- **Spoofing:** a spoofed `X-Forwarded-For` neither bypasses A's limit nor blocks the victim's IP. Only the header set by nginx is trusted, and a request straight to an `api` copy ignores it.
- **Socket connection flood:** many handshakes from one IP are throttled without dropping other IPs' live sockets.
- **No collateral damage:** with the test/load profile, these acceptance scenarios still pass: 50 concurrent senders, 10 duplicate sends, 100 invite joiners, the 10 000-member group, and `pnpm load` with 1 000 users × 3 devices from one machine.
- **Redis down or flushed:** the limiter behaves as documented (fail-open or fail-closed), counters simply reset, and sending, syncing and reading still work.

## Input

- One table-driven test per endpoint group and per socket event, with bad values:
  - empty or whitespace-only text, text over the limit, zero-width-only text;
  - an invalid `client_msg_id`;
  - negative, zero, fractional or huge seqs and cursors;
  - an unknown chat or message id;
  - an invalid username (characters, length, reserved names) and an invalid email;
  - an invalid emoji reaction, and `@mention` of a non-member;
  - a slow-mode N outside the allowed range;
  - an invite with a negative limit or a past expiry;
  - an oversized body (→ 413), malformed JSON, wrong content type and `__proto__` or `constructor` keys;
  - SQL-injection and `tsquery` syntax strings (`'`, `&`, `|`, `:*`, `!`) in search.
- Every error, REST or socket ack, matches the shared error schema with a stable `code` and is declared in OpenAPI. Never a bare 500, a stack trace, SQL or a Prisma error message.

## Rules

- Assert on status, body, db side effects, socket events received and pushes received. Check that other users, chats and devices are unaffected.
- Poll with a timeout instead of sleeping. Each test creates its own users and chats so tests can run in parallel. No `.skip` or `.only`.
- **Mutation check:** once the suite is green, temporarily break each of these:
  - the auth guard;
  - the chat-membership check in one REST route and in the socket join handler;
  - one zod validator;
  - the seq lock or the `(chat_id, seq)` unique constraint;
  - the `(chat, sender, client_msg_id)` unique constraint;
  - the version check on edit;
  - the invite `uses < max_uses` guard;
  - the push dedup key;
  - the message rate limiter and the per-IP limiter.
    The matching tests must fail. Restore the code.
- When a test finds a bug: keep the test, fix the code, and add a row to `docs/BUGS_FOUND.md`.

## Report

`docs/SECURITY-TESTS.md` contains a table of attack | expected | result | test file, followed by the mutation-check results.

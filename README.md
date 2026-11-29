# Messenger

A web messenger for direct chats and groups of up to 10 000 members. One person uses several
devices at once and all of them show the same messages in the same order, with the same edits,
deletions and unread counters. A device that was offline catches up; devices without an open
connection get pushes.

| Part                 | What it is                                                              |
| -------------------- | ----------------------------------------------------------------------- |
| `apps/api`           | NestJS: REST, OpenAPI at `/docs`, Socket.IO. Two copies behind nginx    |
| `apps/worker`        | NestJS process with BullMQ processors. Any number of copies             |
| `apps/web`           | Next.js 15, React 19, generated API client, TanStack Query, IndexedDB   |
| `packages/shared`    | Zod schemas, permission rules, unread rules, sync merge, state machines |
| `packages/db`        | Prisma schema, SQL migrations, database helpers                         |
| `packages/storage`   | Object storage adapter (MinIO)                                          |
| `services/push-stub` | The push service stand-in, with its device page and chaos switch        |
| `scripts`            | Seed, load test, performance measurements, verification                 |

PostgreSQL 16 is the only source of truth. Redis 7 holds nothing that cannot be rebuilt.

## Run

Docker with Compose v2 is all that is needed.

```sh
cp .env.example .env && docker compose up --build
```

Migrations and the seed run by themselves. The seed profile in `.env` is `full` (100 000
users, 10 million messages): the first start takes about five to ten minutes and about 6 GB of
disk. For a small data set (2 000 users, 60 000 messages) set `SEED_PROFILE=small` before the
first start; to change it later remove the volumes with `docker compose down -v`.

| Address                      | What                                     |
| ---------------------------- | ---------------------------------------- |
| <http://localhost:8080>      | The web app                              |
| <http://localhost:8080/docs> | Swagger UI                               |
| <http://localhost:4000>      | Push service: what each device was shown |
| <http://localhost:8025>      | Mail box: every email the app sends      |
| <http://localhost:9001>      | MinIO console                            |

`docker compose up --scale worker=3` runs three workers.

### Demo logins

Every seeded account has the password in `SEED_DEMO_PASSWORD` (`Demo-password-123` in
`.env.example`).

| Email                 | Who                                                             |
| --------------------- | --------------------------------------------------------------- |
| `alice@seed.test`     | Demo user: dozens of unread chats, muted chats, blocks, devices |
| `bob@seed.test`       | Demo user                                                       |
| `carol@seed.test`     | Demo user                                                       |
| `dave@seed.test`      | Demo user                                                       |
| `erin@seed.test`      | Demo user                                                       |
| `moderator@seed.test` | Service moderator: reports, bans, failed jobs, load             |
| `user7@seed.test` …   | Any other seeded user                                           |

### Settings

Every setting is listed with a comment in [`.env.example`](.env.example); each app validates its
own at start and exits with a readable message when one is missing. Three profiles:

| Profile   | How                                                    | Effect                                                                        |
| --------- | ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| default   | `.env`                                                 | The required limits; per-IP limits loose enough for tests                     |
| test/load | `ENV_PROFILE_FILE=env/test-load.env docker compose up` | Registration, login, invite and per-IP limits raised. The message limit stays |
| limiter   | `ENV_PROFILE_FILE=env/limiter.env docker compose up`   | Low limits, to see them work                                                  |

## Test

Node 22+ and pnpm (`corepack enable`) for everything that runs outside containers.

```sh
pnpm install
docker compose up -d --wait postgres redis minio mail
pnpm typecheck && pnpm lint && pnpm verify:env && pnpm client:check
pnpm test          # unit, integration and adversarial tests on real Postgres and Redis
```

Against the whole running stack (`docker compose up -d --wait`, test/load profile):

```sh
pnpm test:stack    # through nginx: limits, permissions, worker kill, push chaos, FLUSHALL
pnpm test:e2e      # Playwright, one browser context per device
pnpm load          # 1 000 users with 3 devices each, 10 minutes, then compares every device
pnpm perf          # request budgets
pnpm perf big-group
pnpm verify:state  # recounts unread counters and change feeds from the tables
```

`pnpm mutation` switches off one protection at a time and requires its tests to fail; it edits the
source and restores it, so run it on a clean tree. `pnpm ci:local` runs what CI runs, except the
mutation job, on a clean checkout of `HEAD`. CI
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every commit and checks speed
budgets on the small seed; the full seed is measured by hand, with results in
[`docs/PERFORMANCE.md`](docs/PERFORMANCE.md). Bugs that tests and measurements found are listed in
[`docs/BUGS_FOUND.md`](docs/BUGS_FOUND.md). The state of each acceptance check is in
[`docs/ACCEPTANCE.md`](docs/ACCEPTANCE.md), and attacks with their tests are in
[`docs/SECURITY-TESTS.md`](docs/SECURITY-TESTS.md).

## Message order: no gaps, no duplicates

Each chat has a counter, `chats.last_seq`. A send is one transaction:

1. `SELECT … FOR UPDATE` on the chat row. Writers of one chat take turns; other chats are not
   affected. The lock order everywhere is chat → membership → message.
2. If this sender already stored this `clientMsgId`, that message is returned and nothing else
   happens.
3. Membership, blocks, bans and slow mode are checked under the lock.
4. `UPDATE chats SET last_seq = last_seq + 1 … RETURNING last_seq`, then the message is
   inserted with that number, together with its change event and background jobs.

- **No gaps:** the number is taken inside the transaction that inserts the message. A refused or
  failed send rolls the counter back with it. A database sequence is not used because it would
  not roll back.
- **No duplicate numbers:** the row lock serialises writers, and `messages_chat_seq_key` is
  unique on `(chat_id, seq)`.
- **No duplicate messages:** `messages_sender_client_id_key` is unique on
  `(sender_id, client_msg_id)`. The client picks the id before its first attempt and keeps it
  across retries and reloads, so any number of repeats, on either `api` copy, return one message
  and one number. The same id with a different body or chat answers `IDEMPOTENCY_CONFLICT`.

Devices order messages by this number only.

## Change feed and device sync

Every change a user can see writes one row to `change_events` in the same transaction as the
change: either for a chat (all its members see it) or for one user (their mute, block, hidden
message, own reaction, read marker). A message in a 10 000-member group therefore writes **one**
row, not 10 000. Rows hold references, never content.

**Numbering.** Rows are inserted without a position. `sequence_changes()` gives all committed,
unnumbered rows the next global positions while holding the lock on `feed_head`. Because only
committed rows are numbered, in one place, no row can later appear below a position a device has
already passed. A user's stream is the rows visible to them, so its numbers grow strictly (they
are not consecutive).

**Pull.** `GET /api/sync?cursor=N` numbers pending rows, then returns, a page at a time, what
happened after `N` in the caller's current chats since they joined, plus their own rows. (A chat's
feed starts one minute before the join, so that a change which commits late is not lost.) The
server turns references into **current** entities, each with a revision, filtered by membership,
history visibility and deletions. So a page that is replayed, reordered or late cannot move a
device backwards.

**Reset.** The server answers `reset` when the device missed more than 50 000 changes or the
oldest change it missed is more than 30 days old. The device drops its cache (keeping unsent
messages) and calls `GET /api/sync/bootstrap`, which reads the feed head first and then the
current state. A cursor above any position issued to that device is refused
(`SYNC_CURSOR_INVALID`).

**Merge.** `packages/shared/src/sync/merge.ts` applies live socket events and sync pages alike.
It is commutative and idempotent (property tests), and a device that has rejoined a chat drops
what it had cached of it. The web app stores the result and the cursor in one IndexedDB
transaction. The cursor moves only through sync; a gap seen in live events triggers a sync.

## Unread counters

Unread = messages of the chat after the user's read marker, minus deleted messages, their own,
those of people they block, and those they deleted for themselves; never anything before the
history they may see.

No counter is stored. The SQL function `unread_count(chat, user)` computes it as
`last_seq − marker` minus three disjoint index counts (deleted; own and blocked senders; hidden),
which works because numbers have no gaps. There is therefore nothing that can drift, and a
message to a big group updates no per-member row.

- The marker moves forward only: `UPDATE … SET read_up_to = greatest(read_up_to, …)`. Reading on
  one device writes a change that resets the counter on all of them.
- Sync sends each count together with the message number it covers; the device adds later
  messages by the same shared rule until the next sync.
- The total is the sum over chats.
- `pnpm verify:state` and the tests compare every counter with a row-by-row recount.

## Fan-out to a big group

**Live delivery.** The `api` copy that committed a message broadcasts it once to its own
connections and sends one message to the other copy through the Socket.IO Redis adapter. Each
copy emits to the room of the chat. Nothing is written or published per member.

**Removal safety.** Each chat has a membership epoch that grows with every change of members.
Before a copy emits an event with a newer epoch than it has seen, it checks the room against
Postgres and drops people who are no longer members. So a removed member gets nothing even if
the removal notice was lost. The removal request itself waits for both copies to acknowledge
(with a timeout) before it answers.

**If an `api` copy dies** between commit and broadcast, the worker's fan-out job sees that no
copy marked the message as delivered and tells the chat's devices to sync.

**Delivery marks.** Devices acknowledge receipt; a per-chat watermark (`chat_delivery`) holds
the two highest acknowledgements by different people, so thousands of acknowledgements cause
about one write, and a sender's own devices never count.

**Pushes.** The fan-out job pages through eligible devices (members who could see the message,
not the sender, not blocking them, not muted unless mentioned), skips connected ones, and adds
the message to each device's open five-second window (`push_batches`), opening one if needed. It
records its position after every page, so a killed worker resumes where it stopped. When a window
closes, the push job rechecks everything (still a member, not read-blocked, not muted, message
not deleted, device still offline), keeps at least five seconds between two pushes of one device
and chat, and sends one signed request with an idempotency key made of device, chat and window
start. The push service shows each key once, so a retry after a lost answer cannot duplicate. A
token it reports as invalid is deleted.

## Background jobs

A job is a row in `outbox`, written in the same transaction as the change that needs it. The
reconciler puts due rows on BullMQ queues; a worker claims a row with a lease in Postgres before
doing anything.

| Job             | Queued when                                                             | What it does                                                                          | A second run is harmless because                  |
| --------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `messageFanout` | A message is sent                                                       | Sync hint if undelivered; plans pushes page by page                                   | One push per device and message, one per window   |
| `pushSend`      | A push window opens, due at its end                                     | Sends one grouped push                                                                | Batch status; idempotency key at the push service |
| `linkPreview`   | A message or edit contains a link                                       | Fetches title and description from public addresses; an unreachable link ends quietly | Written only for the message version it was for   |
| `imagePreview`  | An image is uploaded                                                    | Makes a WebP thumbnail                                                                | Same object, same row                             |
| `fileDelete`    | Delete for everyone; orphan sweep; a forward with files (an hour later) | Removes objects no file refers to                                                     | Deleting a missing object succeeds                |
| `email`         | Registration, password reset, sign-in                                   | Sends through SMTP                                                                    | Same `Message-ID` (at-least-once, see decisions)  |

- **Retries:** attempts, backoff (doubling, at most five minutes) and the time of the next try
  live in Postgres. `JOB_MAX_ATTEMPTS` and `JOB_BACKOFF_BASE_MS`; pushes have `PUSH_*` values.
- **Never queued twice:** the BullMQ job id is made of the outbox id, generation and attempt.
- **Never run twice at once:** the lease (`JOB_LEASE_MS`) is renewed while the handler works;
  another worker can claim the job only after it expires.
- **Out of attempts:** the job is `failed`, listed (in pages) on the moderator page and rerun from there.
  A dead link does not fail its job.
- **After Redis loses its data:** the reconciler notices that its marker key is gone, forgets
  what it had queued and queues every pending row again. Pushes wait until presence has been
  rebuilt.

## Message states

Sender side (`packages/shared/src/message-state/sender.ts`):

| From        | To          | Trigger                                                                |
| ----------- | ----------- | ---------------------------------------------------------------------- |
| `sending`   | `sent`      | Server stored the message and returned its seq                         |
| `sending`   | `failed`    | Server refused permanently (blocked, not a member, invalid, slow mode) |
| `failed`    | `sending`   | User taps retry; the same client id is resent                          |
| `failed`    | `sent`      | Sync shows the server does have the message                            |
| `sent`      | `delivered` | A device of another member acknowledged receipt                        |
| `sent`      | `read`      | Another member read up to the message (chats of at most 50)            |
| `delivered` | `read`      | Another member read up to the message (chats of at most 50)            |

A message is stored on the device before the first network call. Network errors, `429` and `5xx`
keep it in `sending` and it is retried with the same id.

Server side (`packages/shared/src/message-state/server.ts`):

| From     | To        | Trigger                                                                 |
| -------- | --------- | ----------------------------------------------------------------------- |
| `active` | `edited`  | Author edits, quoting the current version                               |
| `edited` | `edited`  | Author edits again, quoting the current version                         |
| `active` | `deleted` | Author within 48 hours, or a group owner or admin, deletes for everyone |
| `edited` | `deleted` | Author within 48 hours, or a group owner or admin, deletes for everyone |

`deleted` is final. An edit carries the version it started from; only the current version is
accepted, so of two simultaneous edits one wins and the other gets a conflict. Deletion for
everyone always wins over an edit, erases text, files, reactions, mentions, pin and preview in
one transaction, and queues the removal of the stored files.

## Database indexes and constraints

Defined in [`packages/db/prisma/migrations`](packages/db/prisma/migrations).

| Table                                              | Index or constraint                                                                          | Guarantees or serves                            |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `users`                                            | `users_email_key`, `users_username_key`, `users_email_lowercase`, `users_username_format`    | One account per address and name                |
| `users`                                            | `users_username_prefix`                                                                      | Finding people by the start of a name           |
| `sessions`                                         | `sessions_user`, `sessions_push_token_key`                                                   | A user's devices; one device per push token     |
| `refresh_tokens`                                   | `refresh_tokens_hash_key`, `refresh_tokens_session`                                          | Rotation and reuse detection                    |
| `email_tokens`                                     | `email_tokens_hash_key`, `email_tokens_kind`                                                 | One-use reset links                             |
| `pending_registrations`                            | `pending_registrations_token_key`, `pending_registrations_email`                             | Accounts waiting for confirmation               |
| `blocks`                                           | primary key, `blocks_not_self`, `blocks_blocked`                                             | One block per pair; "who blocks me"             |
| `chats`                                            | `chats_direct_pair_key`                                                                      | One direct chat per pair                        |
| `chats`                                            | `chats_creation_key`                                                                         | A repeated "create group" makes one group       |
| `chats`                                            | `chats_type`, `chats_shape`, `chats_slow_mode_range`, `chats_member_count`, `chats_photo_fk` | Valid chats                                     |
| `memberships`                                      | primary key, `memberships_one_owner`                                                         | One membership per person; exactly one owner    |
| `memberships`                                      | `memberships_user_active`                                                                    | A person's chats                                |
| `memberships`                                      | `memberships_role`, `memberships_removed_reason`, `memberships_removal`                      | A removal always records its message number     |
| `membership_periods`                               | `membership_periods_open_key`                                                                | History of membership; one open period          |
| `invites`                                          | `invites_token_key`, `invites_chat`                                                          | Lookup by link                                  |
| `invites`                                          | `invites_max_uses`, `invites_uses_within_limit`                                              | Uses can never exceed the limit                 |
| `invite_uses`                                      | primary key                                                                                  | A person is charged once                        |
| `messages`                                         | `messages_chat_seq_key`, `messages_seq_positive`                                             | One message per number; the feed                |
| `messages`                                         | `messages_sender_client_id_key`                                                              | Idempotent send                                 |
| `messages`                                         | `messages_state`, `messages_deleted_is_erased`                                               | A deleted message holds no text                 |
| `messages`                                         | `messages_chat_sender_seq`, `messages_chat_deleted`                                          | Unread subtraction                              |
| `messages`                                         | `messages_search` (GIN on chat and words)                                                    | Search                                          |
| `messages`                                         | `messages_created` (BRIN)                                                                    | Load summary                                    |
| `files`                                            | `files_size`, `files_kind`, `files_purpose`, `files_storage_key`, `files_owner`              | Files and orphan cleanup                        |
| `attachments`                                      | primary key, `attachments_file_key`                                                          | A file belongs to one message                   |
| `reactions`, `mentions`, `hidden_messages`, `pins` | primary keys                                                                                 | One per person and message; one pin per message |
| `change_events`                                    | `change_events_pos_key`, `change_events_pending`                                             | Feed positions; unnumbered rows                 |
| `change_events`                                    | `change_events_chat_pos`, `change_events_user_pos`                                           | Sync                                            |
| `change_events`                                    | `change_events_kind`, `change_events_audience`                                               | Valid events                                    |
| `feed_head`                                        | `feed_head_single`                                                                           | One feed head                                   |
| `outbox`                                           | `outbox_due`, `outbox_failed`, `outbox_status`                                               | Reconciler; moderator page                      |
| `push_batches`                                     | `push_batches_dedup_key`                                                                     | One push per device, chat and window            |
| `push_batches`                                     | `push_batches_one_open`                                                                      | One open window per device and chat             |
| `push_batches`                                     | `push_batches_last_sent`, `push_batches_queue`, `push_batches_status`                        | Send gap; queue size                            |
| `push_batch_items`                                 | primary key `(session_id, message_id)`, `push_batch_items_batch`                             | A message is pushed to a device once            |
| `reports`                                          | `reports_open_key`, `reports_status`, `reports_status_created`                               | No duplicate open reports                       |
| `delivery_samples`                                 | `delivery_samples_at`                                                                        | Delivery latency                                |
| `test_clock`                                       | `test_clock_single`                                                                          | The substituted clock of tests                  |

Functions: `sequence_changes()`, `unread_count(chat, user)` and `search_vector(text)`.

`search_vector` (migration `0005_search_words`) fills the generated column `messages.tsv`. It splits
a message as a search request is split: normalised, lower case, at anything that is not a letter,
mark or digit. A search walks the newest 2 000, 16 000 and 128 000 messages of each chat in turn and
asks the index only if none of them fills the page.

`delivery_samples` holds only acknowledgements within 30 seconds, so the latency on the moderator
page does not include how long people were offline.

## Security

- argon2id passwords; 15-minute access tokens checked against the session row on every request
  and socket handshake; rotating refresh cookies with reuse detection. Ending a device revokes it,
  disconnects it on both copies and removes its push token.
- Every endpoint and socket event checks permission on the server with the shared rules. A chat
  you cannot read answers `404`.
- Files open only by a signed link valid for 60 seconds, together with the user's file cookie;
  membership is checked when the link is issued and again when it is used. Only sniffed PNG,
  JPEG, GIF and WebP are shown inline.
- Link previews fetch public addresses only, rechecked after DNS and after every redirect.
- All input is validated by shared schemas; every error has the same shape and a stable code,
  declared in OpenAPI.
- Rate limits: 20 messages per 10 seconds per person and chat, slow mode, and limits on sign-in,
  registration and invitations, all set in `.env`; optional per-address limits. Failed sign-ins
  count per account and address; addresses the account never used also share one budget, and
  when that is spent each new address still has one attempt. nginx overwrites
  `X-Forwarded-For`, and the api trusts it from nginx only. If Redis is down, sending, search and
  upload limits let requests through; sign-in, registration, password reset and joining by link
  refuse with `503`.

## Decisions

The assignment leaves these open; this is what was chosen.

Language (A-01): only `ASSIGNMENT.md` is Russian; plan, README, docs, code, commits, errors and UI are English.

### Messages and states

| ID   | Decision                                                                                                                                                                                                                                                                                      |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A-02 | `delivered`: at least one device of at least one other member acknowledged receipt (socket or sync). Stored as a per-chat watermark holding the top two (seq, user) pairs, so a sender's own devices never count                                                                              |
| A-03 | `read`: at least one other member's marker covers the seq. Only in DMs and groups ≤ 50; in larger groups the sender status stops at `delivered`                                                                                                                                               |
| A-04 | Sender transitions: `sending→sent` (server ack), `sent→delivered→read` (may skip to `read`), `sending→failed` (permanent 4xx: blocked, not a member, validation, slow mode), `failed→sending` (user retry, same id). Network errors, 429 and 5xx keep `sending` with backoff. Never backwards |
| A-05 | Server transitions: `active→edited`, `edited→edited`, `active→deleted`, `edited→deleted`; `deleted` is final                                                                                                                                                                                  |
| A-06 | Edits have no time limit. Only the author, while still a member and not blocked. Forwarded messages are not editable. Edits trigger no push, even if they add a mention                                                                                                                       |
| A-07 | Delete for everyone: author while age < 48 h (at exactly 48 h rejected). Group admins may delete messages of members and admins (and their own) at any age; the owner may delete any. Nobody but the author deletes in a DM                                                                   |
| A-08 | Deleting for everyone removes reactions, mentions, pin, link preview and attachments in the same transaction; no new reactions. Replies keep a reference whose preview reads "Deleted message" (client merge scrubs cached previews)                                                          |
| A-09 | Delete for me: a user-scoped hidden row and a user-scoped feed event; all own devices drop the message. It leaves that user's unread, last message, search, pins and file links. Not a server message state                                                                                   |
| A-10 | Forward: requires read access to the source. The copy carries content and original author's name only, no source chat or message id, so recipients without access learn nothing else. Files are copied, so deleting the original does not delete the copy                                     |
| A-11 | One reaction per user per message (a new one replaces it), from a fixed emoji set. Message carries counts; own choice syncs as a user-scoped change                                                                                                                                           |
| A-12 | Mentions are parsed from text by the server; `@name` of a non-member is plain text. Capped per message                                                                                                                                                                                        |
| A-13 | Text ≤ 4 096 characters, trimmed; zero-width-only counts as empty. Up to 10 attachments; text may be empty if there is one                                                                                                                                                                    |
| A-14 | All writes go through REST (idempotent, in OpenAPI). The socket carries events, typing, delivery acks, presence watch and subscribe                                                                                                                                                           |

### Groups, blocks, bans

| ID   | Decision                                                                                                                                                                                                                                                                                                                                                                      |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A-15 | Roles owner/admin/member. Admins: rename, photo, add members, invites, pins, history visibility, slow mode, promote members, remove members, delete messages (A-07). Admins can do **nothing** to the owner, and cannot demote or remove other admins; only the owner can                                                                                                     |
| A-16 | The owner cannot leave without transferring ownership; a sole member leaving archives the group                                                                                                                                                                                                                                                                               |
| A-17 | History visibility is evaluated when a member joins and fixed on the membership; toggling is not retroactive. New members start with unread 0. A rejoin starts a new visibility period                                                                                                                                                                                        |
| A-18 | A member removed by an admin cannot rejoin by link (an admin can add them back); one who left voluntarily can. A join by an existing member consumes no use                                                                                                                                                                                                                   |
| A-19 | Slow mode: 0–3 600 s, owner/admins exempt, enforced in Postgres inside the send transaction (`last_sent_at` under the chat lock), so it survives Redis loss. Idempotent resends are not penalised                                                                                                                                                                             |
| A-20 | Blocking is a one-way record. While it exists the DM accepts no writes from either side (blocked: `CHAT_BLOCKED`; blocker: `BLOCKED_BY_YOU`). The blocked user still reads history, is not told explicitly beyond that error, stops seeing the blocker's presence, typing, last seen and new read markers, and cannot add them to groups. Deleting own messages stays allowed |
| A-21 | In shared groups a blocked sender's messages are visible, add no unread, and push nothing, mentions included. Unblocking makes later unread ones count again (the recount definition)                                                                                                                                                                                         |
| A-22 | Service ban: all sessions revoked, sockets closed on both copies, push tokens removed, login rejected with `ACCOUNT_BANNED`. Messages stay. After unban the user signs in again. Moderators cannot ban moderators                                                                                                                                                             |
| A-23 | Reports store references only, no text copy (erasure wins); a moderator sees only reported content, not whole chats                                                                                                                                                                                                                                                           |

### Unread, sync, search

| ID   | Decision                                                                                                                                                                                                                                                                                                                                                       |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A-24 | Unread = `last_seq − marker` minus own, deleted, hidden and blocked messages after the marker, computed by index range counts. Sending does not move the marker. Total includes muted chats. "Stored values" in AC-14 are the served counters, device (IndexedDB model) counters, read markers and the event log, compared with a naive row-by-row recount     |
| A-25 | Feed: one event row per change and never one per member (D-01), so a message in a 10 000-member group writes one row; events hold references only (no content), and sync returns the current state of each touched entity with a revision. Read markers are chat events in chats ≤ 50 and user events otherwise. Removed chats yield only the "removed" change |
| A-26 | The 30-day threshold is measured from the age of the **oldest change the device has not received**: strictly older than 30 days → reset; more than 50 000 missed changes → reset. A quiet device with nothing missed is not reset                                                                                                                              |
| A-27 | The cursor advances only through sync responses. Socket events are applied through the same merge; a seq gap triggers a sync                                                                                                                                                                                                                                   |
| A-28 | Seeded history writes no feed events (devices start from a bootstrap snapshot). AC-14 on a seeded db checks every change after the seed baseline                                                                                                                                                                                                               |
| A-29 | The 50-member threshold is checked at request/emission time against the current member count                                                                                                                                                                                                                                                                   |
| A-30 | Search has no stemming and no language setting; the last word matches as a prefix; newest first. Input is split into words, never passed as raw `tsquery`; at most 10 words of 64 characters count (splitting: A-82)                                                                                                                                           |

### Presence, pushes, files

| ID   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A-31 | Online = any live socket of the user on either copy. Hiding "last seen" hides the timestamp everywhere (profile, events, lists); the online indicator and typing stay. Presence is visible only to users sharing a chat                                                                                                                                                                                                        |
| A-32 | Push grouping is **trailing**: the first eligible message opens a window `[t, t+5 s)`; one push is sent when it closes. A message at exactly t+5 s opens a new window. A send gate also keeps real sends ≥ 5 s apart per (device, chat) under worker lag                                                                                                                                                                       |
| A-33 | Mentions never bypass the window. In a muted chat only mentioning messages enter the batch, so a mention inside a window yields one mention push after at most 5 s; ordinary muted messages are never counted. Muted if muted at message time or at send time; 8 h mute ends at exactly +8 h                                                                                                                                   |
| A-34 | Push dedup key = (device, chat, window start), unique in Postgres and sent as the stub's idempotency key; `(device, message)` is also unique. Eligibility (membership, session, token, mute, block, message not deleted, device offline) is rechecked before every attempt. A request already in flight when a removal commits can still arrive; no attempt starts afterwards and no push is ever made for a seq after removal |
| A-35 | A device connected when a message is fanned out gets no push for it. After a Redis flush, pushes wait a grace period longer than the presence heartbeat; dead api instances expire in ≤ 3 s                                                                                                                                                                                                                                    |
| A-36 | File link TTL 60 s. The URL is HMAC-signed for (file, user, session, expiry) and served by the api only to a request carrying that user's HttpOnly file cookie. Session, membership, history and message state are rechecked on serve, so removal breaks old links immediately                                                                                                                                                 |
| A-37 | Only sniffed PNG, JPEG, GIF, WebP are served inline; everything else as attachment `application/octet-stream`. Unattached uploads are deleted after 24 h                                                                                                                                                                                                                                                                       |
| A-38 | Link preview for the first URL only; failure leaves the message unchanged                                                                                                                                                                                                                                                                                                                                                      |

### Accounts, limits, infrastructure

| ID   | Decision                                                                                                                                                                                                                                                                                                                                                                                      |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A-39 | Registration returns the same 202 whether or not the email exists; the account activates by an emailed link (an existing owner gets a notice instead). A taken username is a field error. Emails: confirmation, password reset, new sign-in notice                                                                                                                                            |
| A-40 | A device is a session (tabs of one browser share it). Access JWT 15 min, checked against the session row on every request and handshake. Rotating refresh cookie with reuse detection; the immediately previous token is accepted for 10 s only while its successor is unused (lost response), otherwise the family is revoked                                                                |
| A-41 | Required limits: messages per user per chat (sliding window keyed by client id and body, so resends cost nothing; a slot is given back only if no message was stored); login failures per (account, IP) plus a per-account budget that exempts IPs with a past successful login (see A-80); registration per IP; invite creation and joining per user. Optional per-IP limits as in CLAUDE.md |
| A-42 | Redis down: message, upload and search limits fail open; login, registration, reset and invite join fail closed with a coded 503. Sending, syncing and reading keep working                                                                                                                                                                                                                   |
| A-43 | No nginx stickiness: Socket.IO runs websocket-only (polling disabled), so any copy can serve a connection                                                                                                                                                                                                                                                                                     |
| A-44 | `.env.example` seeds the **full** profile (first start takes several minutes; documented). CI and tests use `small` or empty. Full-seed perf runs by script; CI uses the small seed                                                                                                                                                                                                           |
| A-45 | `.env.example` limits are high enough per IP that every acceptance scenario passes from one machine; `env/limiter.env` tightens them                                                                                                                                                                                                                                                          |
| A-46 | Time: all reads go through an async injected clock. `CLOCK_MODE=test` reads a frozen time or offset from a Postgres table shared by api and worker; refused when `NODE_ENV=production`                                                                                                                                                                                                        |
| A-47 | Defaults where the assignment is silent: pnpm workspaces, Node 22 LTS images, nginx, Mailpit, MinIO, `nestjs-zod`, `orval` client generation, `unplugin-swc`, `@tanstack/react-virtual`, `sharp`, argon2id, a small service worker for offline app-shell reload                                                                                                                               |
| A-48 | Group limit, 48 h, 5 s, 8 h, 30 days, 50 000, 50 and 20 MB are shared constants, overridable by env                                                                                                                                                                                                                                                                                           |
| A-49 | Chat ids are numbers (shown by the push stub as "chat number"). Unreadable and non-existent chats both return 404                                                                                                                                                                                                                                                                             |
| A-50 | Usernames: 3–32 of `a–z 0–9 _`, case-insensitive unique, reserved list                                                                                                                                                                                                                                                                                                                        |
| A-51 | Latest releases of established majors rather than just-released ones: Node 22, pnpm 10, TypeScript 5.9, NestJS 11, Prisma 6, zod 4, Vitest 3, ESLint 9, BullMQ 5                                                                                                                                                                                                                              |
| A-52 | `.env` holds host-view addresses (`localhost`) so tests and scripts work on the host; docker compose overrides the service addresses                                                                                                                                                                                                                                                          |
| A-53 | MinIO runs from the community image `pgsty/minio` (pinned tag, amd64 and arm64): official MinIO images are no longer published                                                                                                                                                                                                                                                                |
| A-54 | Search runs in stages: a newest-first walk of the last 2 000, then 16 000, then 128 000 messages of each of the caller's chats, stopping at the first window that surely holds a full page; a query of several words starts at 16 000. Only then is the GIN index asked for every match. One plan for all took 2.4 s for a rare prefix and 14 s for two common words                          |
| A-55 | A pending registration is stored per emailed link (own username and password), so a later registration of the same email cannot change what an earlier link creates. The account is created on confirmation                                                                                                                                                                                   |
| A-56 | Test files are named `<topic>.adv.spec.ts` (adversarial) and `<topic>.spec.ts`                                                                                                                                                                                                                                                                                                                |
| A-57 | The compose network has a pinned subnet (`10.231.57.0/24`). A Docker-chosen `192.168.x` range once took over a home router's address and cut the host off from the internet                                                                                                                                                                                                                   |
| A-58 | Realtime broadcasts carry only the number of a quoted message: no text and no author, because its visibility depends on the viewer. Sync and history pages include both, and clients derive the preview from the quoted message when they hold it                                                                                                                                             |
| A-59 | A new membership period carries `joinedSeq`; a device that sees it change drops that chat's cached messages and reloads, since changes during the absence were never sent to it                                                                                                                                                                                                               |
| A-60 | Uploads are the raw file body (`application/octet-stream`), not multipart; the type comes from the content                                                                                                                                                                                                                                                                                    |
| A-61 | Read markers in a feed are chat events only in chats of at most 50; a reader's own devices learn the marker from the user-scoped unread change                                                                                                                                                                                                                                                |
| A-62 | Presence is recomputed on each heartbeat and sent to watchers of this copy, not announced by events, so it stays correct when a copy dies or Redis is wiped                                                                                                                                                                                                                                   |
| A-63 | Each copy re-checks its connections' sessions against Postgres on every heartbeat, so a revocation holds even if the cross-copy notice was lost                                                                                                                                                                                                                                               |
| A-64 | nginx has a fixed address (`10.231.57.10`), the only proxy whose `X-Forwarded-For` the api honors; dynamic container addresses use the other half of the subnet                                                                                                                                                                                                                               |
| A-65 | Socket client events are limited to 30 per second per connection; frames over 16 KB close the connection                                                                                                                                                                                                                                                                                      |
| A-66 | Link previews are title and description only; "image previews" are WebP thumbnails of uploaded images. Fetched pages never cause a second request                                                                                                                                                                                                                                             |
| A-67 | A job is claimed by a lease in Postgres (real time, not the substituted clock); BullMQ's lock and stall check use the same duration                                                                                                                                                                                                                                                           |
| A-68 | A push is sent only if the message is still eligible at send time; a read on another device does not cancel it. Pushes of one device and chat leave in order, at least one window apart                                                                                                                                                                                                       |
| A-69 | A message that no api copy delivered live (`emitted:` key absent) makes the worker send a sync hint                                                                                                                                                                                                                                                                                           |
| A-70 | The push stub keeps shown keys and invalid tokens in an append-only file; its device page is published on a local port only, and nginx exposes just token issuing                                                                                                                                                                                                                             |
| A-71 | The web app is one client-only shell on a catch-all route; screens are chosen from the History API URL, so the same cached document opens any path offline                                                                                                                                                                                                                                    |
| A-72 | A service worker caches the shell and the hashed build assets only; API, socket and file traffic is never cached                                                                                                                                                                                                                                                                              |
| A-73 | The web client registers a push token from the stub by itself after sign-in; browser notification permission is not involved, the stub's device page shows the pushes                                                                                                                                                                                                                         |
| A-74 | A device keeps the newest 300 messages of each chat in IndexedDB; older pages are read from the API and at most 8 pages stay in memory                                                                                                                                                                                                                                                        |
| A-75 | Browser tabs of one device share IndexedDB; Web Locks let one tab at a time refresh the session and send the outbox                                                                                                                                                                                                                                                                           |
| A-76 | `NEXT_PUBLIC_*` settings are built into the image (compose build arguments), so changing one needs `docker compose up --build`                                                                                                                                                                                                                                                                |
| A-77 | nginx re-resolves service names every 5 s, so recreated containers are found without restarting the proxy                                                                                                                                                                                                                                                                                     |
| A-78 | The limiter counts a message that was stored and gives a refused one back; concurrent requests that share a client id cannot free each other's slot                                                                                                                                                                                                                                           |
| A-79 | A new member's feed of a chat starts one minute before the join: a change made just before can commit after their snapshot. Pages are filtered by history, so nothing earlier is shown                                                                                                                                                                                                        |
| A-80 | When strangers have spent an account's login budget, each new address still gets one attempt per window. The owner can sign in from a new device; guessing stays limited per address                                                                                                                                                                                                          |
| A-81 | Forwarding checks write access to the target before copying files, and first queues the removal of the copies for one hour later. That job deletes only objects no message owns, so refused, repeated and crashed forwards leave nothing behind                                                                                                                                               |
| A-82 | Messages and queries are split into words the same way: NFC, lower case, runs of letters, marks and digits; everything else separates (`search_vector`, migration 0005). An address or link is found by its parts                                                                                                                                                                             |
| A-83 | Delivery latency samples only acknowledgements within 30 s of sending; later ones measure how long the recipient was away                                                                                                                                                                                                                                                                     |
| A-84 | A link that cannot be fetched leaves the message without a preview and leaves no failed job: otherwise anyone could fill the moderator's list with dead links                                                                                                                                                                                                                                 |
| A-85 | The moderator's failed-job list is paged, newest first, 100 at a time                                                                                                                                                                                                                                                                                                                         |
| A-86 | Requests of the web client have a deadline: 30 s, uploads 5 min. Chats are sent side by side, each in order, so one unanswered request holds up its own chat only                                                                                                                                                                                                                             |
| A-87 | Composer drafts are kept on the device, per chat, and are not synchronised                                                                                                                                                                                                                                                                                                                    |
| A-88 | Presence writes, session checks and watcher updates run on separate timers of the heartbeat interval, because presence expires within seconds                                                                                                                                                                                                                                                 |
| A-89 | Changes to messages older than the 300 a device keeps are remembered in memory while the app is open, and applied to older pages on screen                                                                                                                                                                                                                                                    |
| A-90 | A client refused with `ACCOUNT_BANNED` tries to refresh, which ends its session                                                                                                                                                                                                                                                                                                               |
| A-91 | `PERF_REPORT_ONLY=true` prints the big-group times without failing on them; CI sets it (D-12). Missing deliveries still fail                                                                                                                                                                                                                                                                  |

### Where this differs from the repository rules or the assignment

| ID   | Source rule                                                                      | What is done instead                                                                                                                                                                                                                                                               | Why                                                                                                                                                                |
| ---- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D-01 | CLAUDE.md: each change writes a row to _that user's_ feed with a per-user number | One `change_events` row per change (chat-scoped or user-scoped), written in the same transaction. A user's feed is the events visible to them; the number is a global feed position assigned after commit by a serialized sequencer. Strictly increasing per user, not consecutive | One write per change even for 10 000 members; satisfies the assignment's "growing number per user". CLAUDE.md explicitly allows a documented big-group scheme      |
| D-02 | CLAUDE.md: `UNIQUE (chat_id, sender_id, client_msg_id)`                          | `UNIQUE (sender_id, client_msg_id)`                                                                                                                                                                                                                                                | Stricter. The skill requires an error when the same id is reused in another chat. The mutation check targets this constraint                                       |
| D-03 | CLAUDE.md: stored unread counters "if you keep them"                             | None are stored. Unread is computed on read from `last_seq`, the read marker and narrow indexes                                                                                                                                                                                    | A stored counter costs 10 000 row updates per message in the big group. See A-24                                                                                   |
| D-04 | Skill: another user's sync cursor gets an error                                  | A cursor greater than any position issued to this device (includes future and most foreign ones) → `SYNC_CURSOR_INVALID`. A smaller foreign number is indistinguishable from an own one and returns only the caller's changes                                                      | Positions are numbers, as the assignment requires; nothing leaks                                                                                                   |
| D-06 | Assignment AC-01: verified on Linux **and macOS**                                | Linux is executed here. No macOS machine is available: macOS is covered by design (no host networking, no uid-dependent bind mounts, multi-arch images, ulimits in compose) and stays marked **not executed** in the final report                                                  | Cannot be tested from this environment; will not be claimed as passed                                                                                              |
| D-07 | Budgets on the full seed                                                         | CI checks budgets on the small seed only; the full-seed run is `pnpm perf` with recorded results                                                                                                                                                                                   | Too heavy per commit                                                                                                                                               |
| D-09 | Exactly-once for every job                                                       | Email is at-least-once: a worker killed between the SMTP accept and the commit can resend (same deterministic `Message-ID`). All other effects are exactly-once                                                                                                                    | SMTP has no idempotency key                                                                                                                                        |
| D-10 | BullMQ native retries and delays                                                 | Attempts, backoff and `run_at` live in Postgres; BullMQ only dispatches due jobs (`jobId` = outbox id)                                                                                                                                                                             | Survives Redis loss and obeys the substituted clock                                                                                                                |
| D-11 | Assignment lists `apps/*` and `packages/shared`                                  | Adds `packages/db` (Prisma schema, SQL migrations, client, test databases) and `packages/storage` (object storage adapter)                                                                                                                                                         | `api`, `worker` and the seed share them; `packages/shared` stays free of IO                                                                                        |
| D-12 | CLAUDE.md: CI checks budgets on the small seed                                   | The big-group times are printed in CI but do not fail it; delivery to every member is still required. Request budgets are enforced, one request at a time                                                                                                                          | The 4-core runner hosts the whole stack and every socket: send p99 was 315 ms against 200 ms. The target counts as **not met** until measured on adequate hardware |

## Known limits

Measured numbers are in [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md).

- Big group of 10 000: the send target (p99 under 200 ms) is **not met**; delivery under a second
  is met with one message at a time, not with five at once.
- `pnpm load` with 1 000 users and 3 devices each **failed** and was not repeated after the fixes.
- The Playwright suite has not yet passed as a whole.
- A search for several common words can exceed 300 ms.
- macOS (Docker Desktop) has not been tried: no such machine was available.
- Emails can be sent twice if a worker dies at the wrong moment (D-09).
- Migration `0005_search_words` rewrites the messages table of a database that already holds data.

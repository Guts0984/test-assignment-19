# CLAUDE.md — standing rules for this repo

## Priority order (highest wins)

1. `ASSIGNMENT.md` — every requirement, no exceptions.
2. Approved `plan.md`.
3. This file.
4. Your own defaults.

If two levels conflict, follow the higher one and log the conflict in plan.md → "Deviations".

## Stack rule: the assignment decides the stack

This assignment names its stack. Use exactly that:

- PostgreSQL 16 + Prisma, with raw SQL for locks, constraints, search and reports. Postgres is the source of truth.
- Redis 7: the Socket.IO adapter, presence and typing, limiter counters and BullMQ.
- NestJS `api` with REST, `@nestjs/swagger` and Socket.IO through `@nestjs/websockets`. Two copies run behind nginx.
- A separate NestJS `worker` with BullMQ processors. It can run as several copies.
- Next.js 15 (App Router) and React 19, with a client generated from OpenAPI, TanStack Query, React Hook Form, Tailwind and IndexedDB.
- `packages/shared`.
- MinIO or a volume for files.
- Vitest, and Playwright.

Any other technology named in this file is a default, never a requirement. If the assignment forbids, replaces or omits a technology, do not use it. Drop its block from the commit plan, its folder, its env vars, its compose service and its tests, and note it in plan.md → Deviations. Where a removed component had a job, do that job with what the assignment allows, behind a small interface. Keep the same guarantees and the same tests, adapted to the new store. Never leave dead config, unused dependencies or empty folders.

## Paradigm

- **Classes only for NestJS constructs**: modules, controllers, gateways, providers/services, BullMQ processors, guards, interceptors, pipes, filters. Keep them thin. They wire dependencies and delegate to pure functions. No business logic in a class body.
- **Everything else is functional**: no `class`, no `this`, no inheritance. Pure functions, immutable data (`readonly`, `as const`, spread instead of mutate), composition over inheritance.
- Side effects live at the edges (db, redis, sockets, queues, http, storage, clock, random, uuid). Inject them as parameters or via factories `createX(deps) => ({ ... })`. Never import a singleton inside a pure function.
- **Clock:** every time read goes through an injected `clock`. In tests, api and worker share one controllable clock, so the 48 h, 5 s, 8 h, 30-day and invite expiry rules can be tested without sleeping. The assignment requires this. Never call `Date.now()` or `new Date()` in domain code.
- Expected failures are values (`Result<T, E>`). Throw only for programmer errors and unexpected states.
- Named exports only. No default exports. No barrel files that re-export whole folders, except FSD public APIs. **One exception:** Next.js route files (`page.tsx`, `layout.tsx`, `loading.tsx`, `error.tsx`, `not-found.tsx`, `template.tsx`, `default.tsx`, `route.ts`) and tool config files that require a default export may use `export default`. Keep those files as thin wrappers that import named exports from `src/pages`. Do not log this as a deviation.
- TypeScript `strict`. No `any`, no `@ts-ignore` without a one-line reason, no non-null `!` assertions. Validate every external input with zod at the boundary (HTTP bodies, query strings, socket payloads, job payloads, push stub responses, IndexedDB records read back) and infer types from the schemas.

## Frontend: Feature-Sliced Design (strict)

```
apps/web/src/
  app/        providers (TanStack Query, socket, sync engine), global styles
  pages/      route-level composition
  widgets/    large self-contained UI blocks (chat list, message feed, composer)
  features/   user actions (send, edit, delete, react, mute, invite, search, block)
  entities/   business entities (user, chat, message, device): types, api, UI
  shared/     ui kit, generated api client, IndexedDB wrapper, socket client, lib, config. No business logic.
```

- A layer may import only from layers below it. Never import sideways between slices on the same layer.
- Each slice has segments by purpose: `ui/`, `model/`, `api/`, `lib/`, `config/`. Import a slice only through its `index.ts` public API, never its internals.
- Enforce this with a linter (`steiger` or `eslint-plugin-boundaries`) and make violations fail lint.
- Components are functions with hooks. UI holds no business rules. Rules live in pure functions in `model/` or `lib/`, or in `packages/shared`: permissions, unread calculation, sync merge and state transitions.

### Messenger-specific frontend rules

- **One local store:** IndexedDB holds chats, messages, the sync cursor and the outbox of unsent messages. The sync engine applies socket events and sync pages through the shared merge function, so the same input always gives the same state.
- **Offline send:** a message is written to the IndexedDB outbox with its `client_msg_id` before any network call. It survives a reload, and it is resent with the same id when the connection comes back. Status follows the shared sender state machine (`sending → sent → delivered → read`, `failed`).
- **Feed:** a 1 000 000-message chat is virtualized, so only visible rows are in the DOM. It loads in pages by seq in both directions, and keeps the scroll anchor when older pages are prepended.
- **URL is state:** the open chat, a jump-to-message and the search query live in the URL, and reload and Back restore them.
- **Mobile first:** everything works at 375 px width. Forms use React Hook Form with zod resolvers and show errors next to each field, mapped from the shared error `code`s.
- All text from users (messages, names, preview titles) renders as text. No `dangerouslySetInnerHTML`. Links are sanitised and get `rel="noopener noreferrer"`.

### FSD inside Next.js (App Router)

Next owns the root `app/` folder for routes, and FSD's `app` and `pages` layers both clash with Next's folders. Use this layout:

- Root `apps/web/app/` holds only Next route files. Each one is a thin re-export or composition of a page from `src/pages`.
- All FSD layers live in `apps/web/src/`.
- Add an empty `apps/web/pages/README.md` so Next never treats `src/pages` as a Pages Router.
- Server Components are allowed, but business rules still live in pure functions in `model/` or `lib/`, or in `packages/shared`. Realtime, IndexedDB and the sync engine are client-only.
- The API client is generated from OpenAPI into `shared/api`. Never hand-edit generated code, and regenerate it with a script. Socket event payloads are typed from the shared zod schemas.

## Backend structure (applies to `apps/api` and `apps/worker`)

```
apps/api/src/
  config/env.ts        zod-parsed env, the only reader of process.env
  main.ts, app.module.ts
  modules/<domain>/    auth, devices, users, blocks, chats, members, invites,
                       messages, reactions, reads, sync, search, files,
                       presence, realtime, moderation, metrics
    <domain>.module.ts | .controller.ts | .gateway.ts | .service.ts   (Nest classes, thin)
    domain/            pure business logic, no framework imports
    dto/               nestjs-zod DTOs generated from packages/shared schemas
    repo/              data access functions (Prisma + raw SQL)
    *.spec.ts          tests next to the code
  common/              guards (http and ws), error filter, interceptors, pipes, clock
  infra/               prisma, redis, socket.io adapter, bullmq, storage, push client

apps/worker/src/
  config/env.ts
  jobs/<job>/          fanout, push, link-preview, file-delete, email, outbox-reconciler
    <job>.processor.ts (thin Nest class)
    domain/            pure logic (grouping, eligibility, retry policy)
    repo/
  infra/
```

One folder per responsibility. A file has one reason to change and stays under about 200 lines. Business rules in `domain/` must be testable without Nest, db or redis.

## Repo layout

`apps/api`, `apps/worker`, `apps/web`, `packages/shared`, `services/push-stub`, `scripts/load` (`pnpm load`), `scripts/perf`, `infra/{nginx,db,redis,minio}`, `docker-compose.yml`, `.env.example`, `docs/`, `plan.md`, `CLAUDE.md`, `ASSIGNMENT.md`.

`packages/shared` is the single home of every rule that more than one app needs, as the assignment requires. It holds:

- zod schemas, including the error schema and socket event payloads;
- rule constants (48 h, 5 s, 8 h, 30 days, 50 000, 20 MB, 50, 10 000);
- chat permission rules;
- the unread calculation;
- the sync merge function;
- the sender and server message state machines.

It contains no framework code and no IO. `api`, `worker`, `web` and the load script all import from it.

Defaults, used ONLY where the assignment is silent: pnpm workspaces, TypeScript strict, nginx as the proxy, Mailpit as the mail box, MinIO for files, `nestjs-zod`, `unplugin-swc`, `@tanstack/react-virtual`. Log each default you use as an assumption.

Known integration points (solve them, do not work around them):

- **OpenAPI from zod:** schemas live in `packages/shared` as zod. `@nestjs/swagger` needs DTO classes, which are allowed because they are Nest constructs. Use `nestjs-zod` (or equivalent) so the DTO classes are generated from the shared zod schemas, and the OpenAPI document stays the single source for the generated web client. Error responses use one shared error schema with a stable `code` and are declared on every endpoint. No response type is written by hand. Swagger is served at `/docs`.
- **Vitest + NestJS decorators:** Vitest's default transform drops decorator metadata. Use an SWC plugin (`unplugin-swc`) in the Vitest config for api and worker.
- **Socket.IO across two copies:** use `@socket.io/redis-adapter`. nginx needs sticky sessions or websocket-only transport. Socket auth runs in the handshake and is re-checked against Postgres. After Redis loss, the adapter reconnects and clients resync from the change feed.

## Data rules (messenger)

- **Postgres is the single source of truth.** Redis holds only disposable state: the adapter, presence, typing, limiter counters and BullMQ queues. Losing all of Redis must lose no message, change, membership, read marker or pending push. Prove it with a `FLUSHALL` test.
- **Gap-free order:** a message's seq comes from a per-chat counter row updated in the same transaction as the insert (`UPDATE chats SET last_seq = last_seq + 1 ... RETURNING last_seq`). Never a Postgres `SEQUENCE`, because sequences leave gaps on rollback. Back it with `UNIQUE (chat_id, seq)`.
- **Idempotent send:** `UNIQUE (chat_id, sender_id, client_msg_id)`. A repeat returns the existing message and seq. The same id with a different body returns a conflict error.
- **Change feed:** every change that affects a user writes, in the same transaction, a row to that user's feed with an increasing per-user number. Changes include messages, edits, deletes, reactions, reads, membership and settings. For big groups, use a documented scheme such as per-chat events plus a per-user membership timeline to avoid 10 000 writes per message. Sync returns everything after the device's cursor, or a reset command past 30 days or 50 000 changes.
- **Unread:** the read marker only moves forward (`GREATEST`). Stored counters, if you keep them, are updated in the same transaction as the event that changes them. A recount-from-scratch query exists and is used by tests and the final acceptance check.
- **Edits and deletes:** `UPDATE ... WHERE id = $1 AND version = $expected AND state <> 'deleted'`. Delete always wins over edit. Delete-for-everyone clears text and attachments in the transaction and enqueues file deletion through the outbox.
- **Membership:** a removal records the removal seq in the same transaction that takes the chat's counter lock. Every read path (REST, socket, sync, search, files, pushes) filters by membership as of the message's seq. History visibility for new members uses the join seq.
- **Invites:** `UPDATE invites SET uses = uses + 1 WHERE id = $1 AND uses < max_uses AND expires_at > $now RETURNING ...`, in the same transaction as the member insert.
- **Slow mode** is a group rule, not a disposable throttle. Enforce it in the send transaction from the member's last send time in Postgres, or document why Redis is acceptable and test the reset behaviour.
- **Transactional outbox:** jobs (fan-out, push, preview, file deletion, email) are written to an outbox table in the same transaction as the change. A reconciler enqueues outbox rows to BullMQ and re-enqueues them after Redis loss or a worker crash. The BullMQ `jobId` is the outbox id, so a job is never queued twice.
- **Pushes, exactly once:** a push row has a unique dedup key (device, chat, grouping window), recorded in Postgres. The request to the push stub carries that key as its idempotency key, so a retry after a timeout cannot duplicate. Tokens reported invalid are deleted.
- **Jobs are idempotent:** running the same job twice, or on two worker copies at once, must have the same effect as once.
- Use raw SQL with explicit locks or constraints wherever Prisma alone cannot guarantee correctness. Every state change is idempotent and safe to retry.
- Search uses Postgres full-text search with GIN indexes (or trigram), filtered by membership and history visibility in the same query.
- The seed is deterministic (fixed random seed) and fast enough for `docker compose up` (`COPY` or batched raw inserts). It runs only when the db is empty. A small profile exists for CI.

## Environment

- `.env.example` lists EVERY variable with a comment and a safe placeholder. It is committed. `.env` is gitignored and copied from the example. `cp .env.example .env && docker compose up --build` must work with no other steps.
- Each app (`apps/api`, `apps/worker`, `apps/web`, the push stub and the load script) has its own `src/config/env.ts`. For web, server-only variables and `NEXT_PUBLIC_*` variables are validated separately. Each file contains a zod schema, `safeParse(process.env)`, readable error and exit on failure. Defaults for NON-sensitive variables only (ports, timeouts, limits, log level). Secrets (JWT secret, push signing secret, db password, MinIO keys, file-link signing key) are required and have no default. Export one typed `Object.freeze`d `env`.
- Every limit is an env variable, as the assignment requires: messages per window per user per chat, login, registration, invites, and the optional per-IP limits. The push-stub chaos switch is also an env variable. Provide documented profiles (default, test/load, limiter) so acceptance scenarios never trip limits by accident, while the limiter tests can still turn them on.
- Nothing else touches `process.env`. docker compose and tests also read from the same `.env`.

## Security baseline

- Passwords: argon2id. Short-lived access tokens plus rotating refresh tokens per device, with reuse detection that revokes the family. Ending a device revokes its refresh token, disconnects its sockets on both copies and removes its push token.
- Constant-time comparisons for secrets and signatures. Generic auth errors, so no user enumeration on login, registration or password reset.
- Parameterized queries only. Strict body-size and content-type limits, at nginx and in the api. Helmet-style headers. CORS allowlist from env. The socket handshake checks origin.
- **Files:** they are reachable only through a short-lived signed link. Membership is checked when the link is issued and again when it is served, so a removed member's old links stop working, as e2e requires. Files are served with `Content-Disposition: attachment` (or a safe image type) and `nosniff`. Never trust the client's file name or MIME type.
- **Link previews:** the worker fetches only public addresses. It resolves DNS and rejects private, loopback, link-local and compose-internal targets, re-checks after each redirect, caps redirects, response size and time, and never forwards cookies.
- **Push stub:** requests are signed (HMAC) and the stub checks the signature. Device tokens are issued by the stub.
- **Rate limiting.** The assignment requires these limits, all in `.env`:
  - at most 20 messages per 10 s per user per chat;
  - the group's slow mode;
  - limits on login, registration and invitations.
- **Optional hardening (keep it):** per-IP limits on login, registration, password reset, upload, search and socket handshakes. It must obey these rules:
  - Every limit and window is an env variable. The test/load profile sets them loose enough that the acceptance scenarios never trip them. Those scenarios send thousands of requests from one IP: 50 concurrent senders, 10× duplicate sends, 100 invite joins, the 10 000-member group, and `pnpm load` with 1 000 users × 3 devices.
  - Never throttle sending, syncing, reading or realtime by IP in a way that blocks those scenarios. Message limits are per user per chat, not per IP.
  - Keyed by the real client IP (and by account where relevant, designed so an attacker cannot lock a victim out). Stored in Redis with atomic operations (Lua or INCR+EXPIRE), counted across both `api` copies. Throttle state is disposable, so losing Redis only resets counters. `X-Forwarded-For` is honored only from nginx and is spoofing-proof. Document fail-open vs fail-closed when Redis is down.
  - The adversarial limiter tests in the skill apply to it, run with the limiter profile enabled.
- Never log secrets, tokens, passwords, push tokens, signed file links or message text.

## Testing philosophy

Tests exist to find bugs. A test that cannot fail is worthless.

- Unit: pure domain functions in `packages/shared` and `domain/`, with edge cases, boundaries and property-style inputs. The merge function, unread calculation, permissions and state machines get property tests.
- Integration: the Nest app against real postgres and redis (docker compose or testcontainers), with real BullMQ workers. No mocking the db, redis, queues or sockets.
- Adversarial: real server, real network, real malicious client. Follow `.claude/skills/adversarial-testing/SKILL.md`. Every one of the 12 invariants in the assignment has a test that runs under concurrency, retries, process restarts, dropped connections and Redis loss.
- Chaos: `kill -9` of the worker and of one `api` copy, `FLUSHALL`, push-stub chaos mode.
- Load and performance: `pnpm load` (N users × M devices writing, reading, going offline and returning, ending with a device-vs-server comparison) and `scripts/perf` (p95 and p99 budgets on the full seed, results recorded).
- Frontend: test model/lib functions and the sync engine with Vitest (fake IndexedDB is allowed only in web unit tests). Add a boundary lint for FSD.
- E2E: Playwright against the full docker compose stack (nginx, two `api` copies, worker, web, MinIO, push stub, mail). Each device is a separate browser context. Cover every e2e scenario in the assignment.
- After writing security tests, run a mutation check: disable the protection and confirm the test fails. Restore it.
- No `.skip`, `.only` or flaky sleeps (poll with timeouts instead). Tests are deterministic and parallel-safe.

## CI (required by the assignment: CI on every commit)

- `.github/workflows/ci.yml` is created in the FIRST commit, and every later commit passes it.
- Jobs:
  - install with a frozen lockfile, typecheck, lint (including the FSD boundary lint);
  - regenerate the OpenAPI client and fail on any diff (`git diff --exit-code`);
  - unit tests, then integration and adversarial tests with real postgres and redis as services;
  - build;
  - a compose job that runs `docker compose up --build`, a smoke test through nginx, chaos and big-group tests on the small seed, and Playwright, once those parts exist.
- The full-seed performance run is too heavy for every commit. CI checks budgets on the small seed, and the full-seed run is a script whose results are recorded in plan.md and the README. Log this as an assumption.
- Run the same commands locally before each commit.

## Git

- Never push. History reflects stages of work (the assignment says so). Commit only complete blocks (see the plan.md commit plan), about 10–12 commits total. Each commit builds and is green in CI.
- Before every commit: typecheck, lint, test and build are green, and the working tree contains only that block.
- Conventional Commits, for example `feat(api): gap-free message seq and idempotent send`. The body lists what the block contains and what its tests prove.
- Never commit `.env`, secrets, `node_modules` or seed dumps.

## Working rules

- Run it. Never claim something works without executing it and reading the output.
- After the plan is approved, do not ask questions. Decide, log the decision in plan.md "Assumptions", and continue. Stop only for a true blocker.
- Do not stop after a commit. Update the plan.md checklist and continue to the next block until the finish line is met.
- Do not skip, stub or leave TODOs for any assignment requirement. No `console.log`, commented-out code or dead files left behind.
- Keep plan.md current. It is the memory of this job if the context resets.
- The assignment requires decisions on ambiguous points to be written in the README. Log each decision in plan.md "Assumptions" as you make it, and make sure it ends up in the README's decisions section.
- The README must contain every section the assignment lists:
  - how to run and test;
  - how message order is assigned and why it has no gaps or duplicates;
  - how the change feed and device sync work;
  - how unread counts are calculated and why they stay consistent;
  - how messages and pushes fan out to a big group through two `api` copies and the workers;
  - the background job list (when each is queued, retries, dedup, recovery after Redis loss);
  - the message state tables, sender side and server side (from, to, who or what triggers it);
  - db indexes and constraints;
  - the decisions made;
  - demo logins.
  It must match actual behavior.
- **Language:** only `ASSIGNMENT.md` is in Russian. Everything else is in English: README, plan.md, docs, code, comments, commit messages, test names, error messages and UI text. Log this as an assumption.

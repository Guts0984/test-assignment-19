# Performance

Measured on 2026-11-29. **Not every target is met**, and one acceptance check has not passed:
see the summary.

## Conditions

- One laptop (Intel, 4 cores and 8 threads) ran the whole compose stack **and** the program that
  generated the load, so both competed for the same processor.
- Turbo was switched off for all full-seed runs below, to keep the processor cool. A single
  request took about twice as long that way.
- Full seed: 100 000 users, 205 000 chats, 10 million messages. 41 of 41 seed checks passed.
- Test/load limit profile; requests went through nginx to both `api` copies.

## Summary

| Target                                      | Result                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------ |
| Chat list with counters < 150 ms (p95)      | **Met**: 100 ms                                                                      |
| Feed page < 100 ms (p95)                    | **Met**: 48–51 ms                                                                    |
| Sync after an hour offline < 1 s (p95)      | **Met**: 805 ms                                                                      |
| Search own messages < 300 ms (p95)          | Met for the measured single words. Two common words took 15 s, then fixed; see below |
| Big group: send < 200 ms (p99)              | **Not met**: 756 ms with 10 000 online, one message at a time                        |
| Big group: delivery to all < 1 s            | **Met** one message at a time (p99 861 ms). **Not met** with five at once (3.6 s)    |
| Load: 1 000 users × 3 devices, 10 minutes   | **Not passed**; fixes since then have not been rerun at this size                    |
| Recount of all stored state after that load | **Passed**: 12 of 12 checks over 576 000 memberships                                 |

## Request budgets, full seed

`pnpm perf`, 500 samples per request type, four in flight.

| Measurement                                | Samples | p50 ms | p95 ms | p99 ms | Budget     | Result |
| ------------------------------------------ | ------- | ------ | ------ | ------ | ---------- | ------ |
| Chat list with counters                    | 500     | 41     | 100    | 123    | p95 < 150  | pass   |
| Feed page, newest                          | 500     | 38     | 51     | 58     | p95 < 100  | pass   |
| Feed page, older                           | 500     | 37     | 48     | 54     | p95 < 100  | pass   |
| Feed page, jump                            | 500     | 38     | 49     | 66     | p95 < 100  | pass   |
| Search "meeting"                           | 100     | 48     | 81     | 99     | p95 < 300  | pass   |
| Search "tomor"                             | 100     | 62     | 87     | 93     | p95 < 300  | pass   |
| Search "review please"                     | 100     | 13706  | 15083  | 15224  | p95 < 300  | FAIL   |
| Search "kalodri"                           | 100     | 65     | 99     | 104    | p95 < 300  | pass   |
| Search "zzzyqx" (no match)                 | 100     | 60     | 88     | 91     | p95 < 300  | pass   |
| Sync after an hour offline (5 000 changes) | 20      | 725    | 805    | 1039   | p95 < 1000 | pass   |

After the search fix (bug 18), single requests on the same data for three demo users:

| Query                         | Time       |
| ----------------------------- | ---------- |
| "review please"               | 79–184 ms  |
| "meeting", "tomor", "kalodri" | 66–117 ms  |
| no match                      | 250–291 ms |
| four common words at once     | 720–760 ms |

The full 500-sample table was not repeated after that fix. All search numbers were taken
before migration `0005_search_words` changed how words are split. A query of several common words
remains **over the target**.

## Big group, 10 000 members online

`pnpm perf big-group`: every member signed in and connected, across both copies.

| Run                   | Measurement                 | p50 ms | p95 ms | p99 ms | Budget     | Result |
| --------------------- | --------------------------- | ------ | ------ | ------ | ---------- | ------ |
| One message at a time | Send                        | 559    | 622    | 756    | p99 < 200  | FAIL   |
| One message at a time | Delivery to the last member | 567    | 683    | 861    | p99 < 1000 | pass   |
| Five at once          | Send                        | 1939   | 3059   | 3543   | p99 < 200  | FAIL   |
| Five at once          | Delivery to the last member | 2017   | 3069   | 3561   | p99 < 1000 | FAIL   |

All 10 000 sockets joined and every message reached every one of them.

**Why:** a profile of one `api` copy holding 5 000 connections shows the time goes into writing
each message to each socket (one system call per connection), garbage collection and the presence
heartbeat. The test client, parsing 10 000 copies on the same processor, adds to it. Options not
taken: more `api` copies, faster hardware, a cheaper presence heartbeat.

## Load

| Run                                                          | Result                                 |
| ------------------------------------------------------------ | -------------------------------------- |
| 40 users × 3 devices, 60 s, 20 messages/s, drops, `FLUSHALL` | Passed: every device equals the server |
| 1 000 users × 3 devices, 600 s, 50 messages/s, full seed     | **Failed**                             |

The large run produced 502 errors, left 524 messages unsent when the settling time ran out and
6 245 differences between devices and the server. The server's own data stayed consistent (recount
above). Causes found and fixed afterwards: the `api` connection backlog overflowed 334 000 times
(bug 20), and nginx then marked both copies dead (bug 19). **The large run has not been repeated**,
so whether it passes now is unknown. Part of the last nine minutes of that run also overlapped
with unrelated work on the same machine.

## Continuous integration

CI runs on a 4-core runner against the small seed: the load script with drops and a Redis flush,
the request budgets (one request at a time, enforced), and a 1 000-member group, where delivery to
every member is required and times are only reported (plan D-12): send p99 there was 315 ms
against the 200 ms target.

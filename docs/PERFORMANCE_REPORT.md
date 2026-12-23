# Performance evidence

## Approved remediation runs

The historical measurements below are retained. New JSON reports use the remediation- prefix.

The first new G2 run assigned 200/200 with zero unexpected failures, duplicates or capacity violations, with dispatch p95 1943 ms. A final-source G2 repeat assigned 200/200 with p50 1483 ms, p95 2231 ms, p99 2265 ms and 721 transaction retries.

The first contention run failed with PostgreSQL FATAL “too many clients already” while isolated databases shared the same PostgreSQL server with the sustained workload. No workload was reduced. A configurable per-process pool budget was added. The same 300-order burst with two workers then assigned and delivered 300/300, with zero unexpected failures or invariant violations. Dispatch p95 was 34904 ms because the burst exceeded the 200 simultaneous assignment slots and awaited delivery capacity release.

The first remediation evaluator run delivered 300/300 with dispatch p50 648 ms, p95 1106 ms and p99 1213 ms, 312 transaction retries and zero unexpected failures. API latency to response headers was approximately 14.56 / 41.31 / 67.63 ms at p50/p95/p99.

The first sustained run lasted 933340 ms. It created and delivered 300 orders across fifteen minutes with 100 riders, five-second pings, ten open SSE streams, 477 received SSE chunks and 104607 API requests. It recorded zero unexpected failures, duplicates, capacity violations and failed jobs. Dispatch p50/p95/p99 was 621 / 1084 / 1182 ms. There were 22 transaction retries. Samples recorded a maximum API RSS of 243593216 bytes and 27 PostgreSQL connections for the isolated database.

Final-source evaluator, contention and sustained repetitions are recorded in the corresponding remediation-*-final.json files and the completion section. The sustained repetition includes the later pool budget and server-side Redis write deadline.

## Measurement boundaries

The API latency field measures time until fetch resolves response headers. It does not include complete response-body decoding. SSE receivedChunks counts transport chunks, which may split or combine events. The expected 409 from the explicit expired-offer probe is reported in HTTP status counts and is excluded from unexpected request failures.

Resource sample files record API process CPU/memory, active requests, SSE counts and PostgreSQL connections every five seconds. They do not provide worker CPU, a complete Redis-memory time series, stalled-job event counts or a continuous queue-backlog series. Queue counts are final snapshots. Those metrics remain unverified.

The local runners use independent databases and Redis namespaces on shared local services. Some scenarios overlapped on the same host. They are not independent hardware capacity benchmarks. Operational fault injection uses separate Docker services.

## Recorded local runs

| Scenario | Orders | Assigned | Delivered | Duplicate / capacity violations | Failures / failed jobs | Dispatch p50 / p95 / p99 |
| --- | --- | --- | --- | --- | --- | --- |
| G2, docs/g2-verification.json | 200 | 200 | Not measured | 0 / 0 | 0 / 0 | 2265 / 2986 / 3178 ms |
| Evaluator, docs/assessment-load-results.json | 300 | 300 | 300 | 0 / 0 | 0 / 0 | 656 / 1106 / 1163 ms |

The evaluator used 100 riders with capacity two, 300 creations across 120 seconds, 5-second pings, 8 seconds to pickup and another 20 seconds to delivery. These are compressed travel delays, with real API operations. Unassigned orders were zero with no unassigned reasons. An additional excluded expiry probe returned 409 on late acceptance. The report records 18,707 requests and 338 API-reported transaction retries. G2 records 1,136 retries across 377 requests with retries.

These are prior local results, not new measurements or production capacity guarantees. No raw HTTP latency distribution, CPU, memory, pool usage, backlog history or SSE count series accompanies the reports.

## Retry investigation

P2034 is Prisma's transaction conflict/deadlock category. Serializable operations can conflict despite unrelated order IDs because PostgreSQL predicate-read locks can cover index/page/relation ranges. Existing code and aggregate counts do not prove which PostgreSQL dependency caused every retry. Obtain SQLSTATE, PostgreSQL transaction/lock diagnostics and query plans in an isolated instrumented run before changing isolation or indexes. Do not label every P2034 as a confirmed deadlock.

## Unexecuted scenarios

The 300-READY burst with multiple workers and expiration contention, 15-minute sustained traffic with SSE, and overload/recovery ramp remain unexecuted. Existing simulators do not collect all requested resource metrics. Their instrumentation and isolated production-equivalent harness need implementation before results can be claimed.

## Final completed runs

| Scenario | Created / assigned / delivered | Unexpected request failures | Duplicates / capacity violations | Dispatch p50 / p95 / p99 ms | Retries |
| --- | --- | --- | --- | --- | --- |
| G2 | 200 / 200 / not measured | 0 | 0 / 0 | 1483 / 2231 / 2265 | 721 |
| evaluator | 300 / 300 / 300 | 0 | 0 / 0 | 656 / 1103 / 1194 | 376 |
| contention | 300 / 300 / 300 | 0 | 0 / 0 | 2463 / 30179 / 30285 | 1453 |
| sustained | 300 / 300 / 300 | 0 | 0 / 0 | 635 / 1105 / 1183 | 12 |

The sustained run lasted 932402 ms and recorded 104707 API requests, ten SSE connections and 476 transport chunks. All scenarios had zero unassigned orders and zero failed BullMQ jobs. Each 300-order scenario rejected the explicit late-offer probe with 409. The final contention snapshot retained one delayed expiry job, with no waiting/active assignments. The two-minute evaluator and sustained scenarios ended with no delayed jobs.

Resource summaries are in remediation-verification.json and raw samples in remediation-*-final.json.resources.json. Final sustained samples recorded maximum API RSS 234315776 bytes and 16 database connections. API response-header latency p50/p95/p99 was 14.36 / 37.27 / 52.89 ms in the sustained run.

The final soak included the pool budget and Redis write deadline. A later terminal-order coordinate privacy guard was verified separately in two full suites and the rebuilt production harness. The soak does not establish the behavior of that specific response guard.

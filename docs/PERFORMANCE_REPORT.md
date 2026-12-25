# Performance evidence

## Final release evaluator repeat

The isolated local evaluator generated 300 orders over two minutes with 100 riders, capacity two, and five-second location pings. The real API and worker completed all 300 payments, READY transitions, assignments and deliveries in 155.95 seconds. The simulation used eight seconds to pickup and twenty seconds to delivery.

| Metric | Result |
| --- | ---: |
| Orders unassigned or dispatch exhausted | 0 |
| Duplicate assignments or capacity violations | 0 |
| Unexpected request failures across 18,107 requests | 0 |
| Failed BullMQ jobs | 0 |
| Transaction retries | 437 |
| READY-to-assignment p50 / p95 / p99 | 777 / 1,172 / 1,229 ms |
| HTTP request p50 / p95 / p99 | 21.2 / 67.4 / 108.6 ms |

The separate expiry probe received the expected HTTP 409 for late acceptance. The prior evaluator tracked 653 / 1,112 / 1,169 ms for READY-to-assignment and 353 retries. The latest run was slower at each percentile and included other local verification processes on the host. These are single measurements. The saturated-fleet and lock-race tests independently verify that capacity contention preserves dispatch eligibility. [Evaluator JSON](release-evaluator.json) · [Resource samples](release-evaluator.json.resources.json) · [Dispatch tests](../tests/integration/dispatchRounds.test.js).

## Product upgrade measurements

This comparison uses real local API requests with 100 riders. G2 stops at assignment. The 300-order scenarios verify pickup and delivery, start with capacity two, and count the independent expired-offer probe separately. All completed upgrade scenarios shown here recorded zero unassigned orders, duplicates, capacity violations, unexpected request failures and failed BullMQ jobs.

| Scenario | Created / Paid / READY / Assigned / Delivered | Dispatch p50 / p95 / p99 in ms | Retries | Raw result |
| --- | --- | --- | ---: | --- |
| G2 | 200 / 200 / 200 / 200 / unmeasured | 1851 / 2584 / 2708 | 879 | [JSON](upgrade-verified-g2.json) |
| Paced evaluator, two minutes | 300 / 300 / 300 / 300 / 300 | 653 / 1112 / 1169 | 353 | [JSON](upgrade-verified-evaluator.json) |
| Two workers, burst | 300 / 300 / 300 / 300 / 300 | 3109 / 30023 / 43649 | 1543 | [JSON](upgrade-comparison-current.json) |

The previous submission measured G2 p95 4,908 ms and paced evaluator p95 1,174 ms. Its historical contention p95/p99 was 32,572/33,561 ms. Early product contention p95 reached 49,133 ms. Recovery tuning bounded the due scan, distinguished an unavailable rider from a full fleet, and let a capacity release request an early scan. The same-host, sequential contention rerun measured baseline p95/p99 **50,660/50,914 ms** and current **30,023/43,649 ms**, with all 300 delivered in both. The upgraded p99 remains higher than the earlier historical p99. These are single runs on shared hardware, with other verification processes active. [Same-host baseline JSON](upgrade-comparison-baseline.json).

| Scenario | API SQL statements during sample window | API peak RSS | Mean API CPU in logical cores | Peak PostgreSQL connections |
| --- | ---: | ---: | ---: | ---: |
| G2 | 18,850 | 264.4 MiB | 1.980 | 20 |
| Paced evaluator | 53,712 | 219.9 MiB | 0.332 | 15 |
| Same-host contention baseline | Uninstrumented | 251.9 MiB | 0.412 | 31 |
| Same-host contention upgrade | 48,379 | 272.8 MiB | 0.524 | 31 |

API SQL counters retain statement counts only. PostgreSQL connection samples cover the scenario database across API and worker processes. CPU and RSS refer to the API process, and the short G2 CPU window is sensitive to startup and scheduling. A separate controlled SSE case measured **four baseline SQL snapshot reads versus one current read** for one location update delivered to two subscribers. The sustained scenario's ten streams track distinct orders and therefore measure a different pattern. [Tracking test evidence](TEST_REPORT.md#product-upgrade-verification).

## Final submission measurements

| Scenario | Created / Paid / READY / Assigned / Delivered | Unassigned | Duplicates / Capacity / Request failures / Failed jobs | Dispatch p50 / p95 / p99 (ms) | Retries |
| --- | --- | ---: | --- | --- | ---: |
| G2 | 200 / 200 / 200 / 200 / not measured | 0 | 0 / 0 / 0 / 0 | 3287 / 4908 / 5490 | 740 |
| Evaluator | 300 / 300 / 300 / 300 / 300 | 0 | 0 / 0 / 0 / 0 | 722 / 1174 / 1238 | 335 |
| Two-worker contention | 300 / 300 / 300 / 300 / 300 | 0 | 0 / 0 / 0 / 0 | 3304 / 32572 / 33561 | 1250 |
| Sustained with SSE | 300 / 300 / 300 / 300 / 300 | 0 | 0 / 0 / 0 / 0 | 678 / 1123 / 1190 | 14 |

These measurements use the final application logic and unchanged scenario sizes. Some local checks overlapped on the same host, so latency readings should not be treated as dedicated-host capacity. The 300-order runs include an explicit late-offer 409 probe and count it separately from unexpected failures. G2 stops at assignment and does not measure delivery. JSON summaries and resource samples are named submission-*.json.

The sustained run lasted 929.442 seconds, served 103,207 requests and recorded 475 transport chunks across ten SSE connections. Response-header latency measured 19.28 / 44.19 / 62.34 ms at p50 / p95 / p99. The final queue had zero waiting, active, delayed or failed jobs. Each run had zero unassigned orders, so there were no unassigned reasons.

| Scenario | Resource samples | Mean API CPU (logical cores) | Peak API RSS (MiB) | Peak PostgreSQL connections |
| --- | ---: | ---: | ---: | ---: |
| G2 | 2 | 1.65 | 231 | 20 |
| Evaluator | 30 | 0.42 | 218 | 18 |
| Two-worker contention | 16 | 0.47 | 255 | 30 |
| Sustained with SSE | 186 | 0.31 | 217 | 15 |

Mean CPU uses the change in process CPU time between the first and last sample divided by elapsed wall time. RSS and connection counts are sampled maxima. The G2 CPU estimate covers one short interval. These figures cover the API process and database connections only.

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

## Outstanding measurements

A controlled overload/recovery ramp and continuous worker CPU, Redis memory and queue backlog measurements remain outstanding. The local burst and sustained runs provide the coverage described in this report.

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

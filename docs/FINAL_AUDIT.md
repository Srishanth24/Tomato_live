# Audit and approved remediation

The [final release review](FINAL_RELEASE.md) is the current finding-by-finding report. Earlier sections record their own baselines and evidence.

## Product upgrade review

The product work starts at `72e4d19` and keeps the assessment controllers and response contracts alongside ordinary menu ordering. The upgrade adds transactional line-item pricing, owned role workspaces, persisted dispatch recovery and preparation, mock refund state, shared SSE snapshot reads and browser refresh sessions. The [15-finding review](PRODUCT_UPGRADE.md#findings-and-scope) records each change and the release boundaries. The earlier sections describe the submitted baseline. The [test report](TEST_REPORT.md) and [benchmark report](PERFORMANCE_REPORT.md) distinguish the newer evidence.

## Final assessment review

The review started from GitHub commit `1deea0f` with a clean working tree. The priority order was Redis and tracking correctness, evaluator contract compatibility, combined deployment, then evidence and submission materials. The audited application was pushed after approval as `187f874`.

| Finding | Severity | Root cause | Change and verification |
| --- | --- | --- | --- |
| Redis cleanup could execute as a pipeline | Medium | The HTTP Redis wrapper called `pipeline()` for both batch methods. | `src/config/redis.js` preserves the selected command constructor and checks transaction errors. A WATCH conflict regression distinguishes MULTI from a plain batch. |
| Delayed location/status notifications bypassed terminal-state masking | High | Tracking read the current snapshot for ETA but then forwarded the original event coordinates and status. | `trackingService.js` refreshes owned order state, verifies the rider, suppresses terminal location events and sends authoritative status. Cross-process tests inject delayed data after delivery and cancellation. |
| A stream could outlive its JWT | Medium | Signature and expiry were checked only at subscription. | Auth middleware passes verified expiry and the tracking service closes and detaches at the deadline. Regression verifies streamed snapshot, timeout and denied reconnect. |
| Repeat evaluator provisioning had a hard-coded long throttle | Medium | Submissions behind one IP shared a one-per-five-minute bucket. | Env validation and bounded rate configuration permit repeat allocation. Production assessment requires explicit isolation opt-in. Exact 100-rider schema and throttle integration regression added. |
| OpenAPI omitted response shapes and had invalid 3.0 numeric syntax | Medium | Runtime validators and inline contract had diverged. | `src/config/openapi.js` uses current Zod request input schemas and documents actual envelopes. `npm run openapi:validate` and CI validate the spec. |
| No admin operator provisioning | Medium | ADMIN JWT support existed without a route or CLI to create an admin. | `scripts/create-admin.js` reads a private password on stdin, bcrypt-hashes it and creates a new account. Tests verify an ADMIN login and no role bypass or promotion. |
| Compose served only the API and local data ports bound on all interfaces | Medium | Nginx lacked frontend assets and SPA fallback. Local service mappings omitted the host bind. | Docker builds the React bundle into Nginx. API, docs, health and SSE remain proxied. Local PostgreSQL/Redis and the production proxy default to loopback. Clean-copy browser and recovery passed. |

The package audit returned four high entries confined to the Prisma CLI tree, with 6.19.3 still the latest 6.x release checked. Frontend audit reported zero. The runtime artifact excluded the affected CLI packages in the recovery test. An earlier provider probe returned HTTP 429 `credit_balance_exhausted`. The author later reported successful manual external testing. External tool calls and prompt-level grounding remain unconfirmed. [AI support test evidence](TEST_REPORT.md#ai-support-verification). Public deployment remains unverified. GitHub Actions passed on `187f874`, and a fresh clone of that revision passed local backend, frontend and browser checks. [Verified CI run](https://github.com/Srishanth24/Tomato_live/actions/runs/51775261701).

## Earlier remediation results

Final verification passed 62/62 tests twice consecutively with zero failures/skips. The final disposable production harness passed 11 checks. See remediation-tests.json and remediation-operations.json for actual results.

This section supersedes the historical Phase A findings below. All original 44 tests remain. Batch 1 passed 51/51, Batch 2 passed 55/55 after a Redis startup race was fixed, and Batch 3 passed 57/57. Expanded runs passed 60/60 twice. Final pagination/boundary results are in TEST_REPORT.md.

| Finding | Root cause / original problem | Files changed | Regression evidence | Final status |
| --- | --- | --- | --- | --- |
| A01 | Ignored stream backpressure and unlimited subscribers | sseWriter.js, trackingService.js, env.js | Three writer tests verify drain, byte/event bounds, timeout and healthy clients. HTTP test verifies shared subscription, limits and cleanup. Ten sustained SSE clients. | Fixed |
| A02 | Unlimited retention and new retry IDs every cycle | dispatchQueue.js, dispatchWorker.js | No-rider retry/restart test and retained exhausted repair test. Stable repair identity and count/age retention. | Fixed |
| A03 | ETA only in initial snapshot | trackingService.js | HTTP SSE test checks movement, pickup and null ETA at delivery. | Fixed |
| A04 | Duplicate event lookup omitted payload comparison | paymentService.js | Concurrent cross-order reuse, amount/type mismatch and identical retry tests. Persisted Payment events are payment.succeeded. | Fixed |
| A05 | Acceptance omitted a new freshness check | dispatchService.js | Stale acceptance rejects and releases the pending reservation. Age/expiry checked after capacity lock. | Fixed within documented Redis/PostgreSQL consistency boundary |
| A06 | Oversize exception fell through to 500 | errorHandler.js, nginx.conf | API 413 regression and production proxy configuration. | Fixed |
| A07 | GEO latitude mismatch and generated boundary offsets | schemas.js, evalSchemas.js, evalController.js | Invalid latitude/type and generated actor boundary regressions. | Fixed |
| A08 | Coercion accepted boolean/null input | schemas.js | Monetary and coordinate type regression, real numeric simulator requests. | Fixed |
| A09 | No owned payment tool/render field | supportService.js | Local provider payment fact test and old-owned-order fallback test. | Fixed and verified locally |
| A10 | Unbounded lookup, model lacked initial owned IDs | supportService.js, orderService.js, orderRepository.js, orderController.js | Old owned ID, multiple orders, bounded disjoint pagination tests. | Fixed locally |
| A11 | Unlimited worker connection policy used by HTTP | redis.js, locationService.js | Bounded HTTP connection, disabled offline queue, server-side stale-write deadline. Disposable outage and CLIENT PAUSE tests. | Fixed for tested paths. Already accepted non-location commands cannot be revoked |
| A12 | Published outbox could not repair lost/exhausted jobs | dispatchWorker.js, dispatchQueue.js | Bounded READY keyset repair, stable job identity, exhausted retry test and disposable Redis-loss recovery. | Fixed for tested recovery cases |
| A13 | Shutdown raced reconciliation and health checks lacked bounds | server.js, dispatchWorker.js, app.js, trackingService.js | Awaited reconciliation, shutdown deadlines, dependency 503, active SSE shutdown and service restart drills. | Fixed for tested graceful paths |
| A14 | Prisma CLI transitive advisories | Existing Dockerfile verified, verify-operations.js, reports | Latest published 6.x is 6.19.3. Four High CLI package entries remain. Final runtime test confirms affected packages absent. No forced major upgrade. | Partially Fixed |
| A15 | Missing resource/log budgets and operational evidence | compose.production.yml, observability.js, healthcheck.js, OPERATIONS_RUNBOOK.md, verify-operations.js | Protected metrics, IDs, health, restart persistence and separate-database dump/restore. Full rollback/RTO/alert drill unverified. | Partially Fixed |
| A16 | Incomplete OpenAPI contracts | app.js | Health, order response, pagination and 413/429/503 coverage added. Exhaustive schemas/contract comparison remain incomplete. | Partially Fixed |
| A17 | Historical GEO entries and N position commands | locationService.js, dispatchWorker.js | Atomic writes, batched GEOPOS and safe bounded cursor cleanup test. No microbenchmark improvement claimed. | Fixed for tested behavior |
| A18 | Pickup/delivery lacked assignment prerequisite | orderStatusService.js, paymentService.js, README.md | Assignment, capacity release, cancellation/acceptance race and late-payment review tests. No refund operation claimed. | Fixed |

Two additional deployment defects were verified. Concurrent workloads exhausted PostgreSQL default connection budgets. config/prisma.js now sets a configurable ten-connection process budget and the unchanged burst passed. Nginx returned 502 after simultaneous restarts while internal readiness returned 200 because its API address was stale. nginx.conf now refreshes Docker DNS every five seconds. The disposable recovery drill was repeated successfully.

A further privacy defect was found during remediation. An owned delivered/cancelled order retained its rider ID, so order details and a reconnected SSE snapshot could reveal that rider's current coordinates during later work. orderService.js and trackingService.js now expose live coordinates only for active order stages. The regression updates the rider's location after delivery and asserts that both owned order details and a reconnected stream return no live coordinates. This finding was treated as High and verified with the full suite.

Current verdict is Assessment Ready locally, with production qualification gaps. The external LLM request returned HTTP 429 credit_balance_exhausted. No live deployment or breaking dependency upgrade was performed.

## Files changed during remediation

- Configuration and entry points include src/config/env.js, prisma.js, redis.js, src/app.js and src/server.js.
- Services include trackingService.js, dispatchService.js, orderStatusService.js, orderService.js, paymentService.js, locationService.js and supportService.js.
- HTTP and persistence changes include middleware/errorHandler.js, rateLimit.js, the new observability.js, controllers/orderController.js, evalController.js, repositories/orderRepository.js and validators/schemas.js, evalSchemas.js.
- Queue and stream changes include queues/dispatchQueue.js, workers/dispatchWorker.js, the new workers/healthcheck.js and utils/sseWriter.js.
- Verification changes include scripts/run-assessment.js, assessment-simulator.js, the new verify-operations.js, integration/remediation.test.js, the payment-tool addition in support.test.js and unit/sseWriter.test.js, operations.test.js.
- Deployment/documentation changes include compose.production.yml, deploy/nginx.conf, both environment examples, .gitignore, .dockerignore, README.md, all six audit reports, OPERATIONS_RUNBOOK.md and JSON verification artifacts.

No Prisma schema migration was needed for these fixes. Both committed migrations were applied repeatedly to empty isolated databases. Existing package versions and lockfile were retained.

## Historical Phase A record

This is Phase A. Application code, infrastructure and tests were not changed. Documentation is the only repository change. Fixes and the expanded Phase B–J execution remain pending approval. Prior verification is distinguished from checks performed during this audit.

## Verdict

Not Ready for the expanded acceptance criteria. Existing assessment workflows have strong local evidence, but live ETA updates, bounded SSE consumption, recovery testing and external provider success remain incomplete. No Critical issue was established. High findings remain outstanding.

## Findings

| ID | Severity | Evidence and impact | Proposed fix and required verification |
| --- | --- | --- | --- |
| A01 | High | src/services/trackingService.js send ignores the return value of res.write. Every stream creates its own Redis connection, with no subscriber quota or buffer bound. Slow readers and many authenticated subscriptions can consume unbounded memory/connections. | Bound queued bytes and subscriber counts, disconnect slow consumers, handle drain and test sustained slow readers. Confirm capacity under load. |
| A02 | High | src/queues/dispatchQueue.js retains completed and failed jobs forever. The worker creates new retry job IDs every ten seconds while no rider is available. Redis memory grows without a retention policy. | Set bounded retention consistent with outbox deduplication, add backlog monitoring and a no-rider endurance regression. Verify job removal cannot replay committed effects. |
| A03 | High | src/services/trackingService.js calculates ETA only in the initial snapshot. locationService.js publishes coordinates and orderStatusService.js publishes status without recalculated ETA. A connected customer receives no ETA update after movement or pickup. | Recompute verified ETA for live location/status events. Add an HTTP SSE workflow asserting ETA before and after pickup and stale location handling. |
| A04 | Medium | src/services/paymentService.js treats an existing provider ID as duplicate without comparing its order or amount. P2002 is also converted to duplicate unconditionally. Signed event ID reuse with a different payload is acknowledged as success. No duplicate charge is demonstrated. | Compare stored event identity and amount, return a conflict for reuse, and test concurrent reuse across orders. |
| A05 | Medium | src/services/dispatchService.js checks fresh location while selecting candidates, but acceptOffer only checks PostgreSQL availability/capacity. A rider whose last ping ages past 60 seconds during the offer can accept. Freshness can also change between selection and commit. | Decide and document acceptance freshness policy, enforce it if required, and test a rider becoming stale during an outstanding offer. |
| A06 | Medium | src/middleware/errorHandler.js maps PayloadTooLargeError to 500. A direct Supertest reproduction with a body exceeding 1 MiB returned 500 INTERNAL_ERROR. | Handle entity.too.large with 413 and the common error format. Test API and Nginx behavior, whose generated 413 currently uses HTML. |
| A07 | Medium | src/validators/schemas.js allows latitude up to 90 while Redis GEO supports approximately ±85.0511 degrees. A latitude of 89 passes Zod and later fails at Redis. Evaluation restaurant offsets can cross valid geographic bounds near poles/dateline. | Define supported GEO bounds and normalize generated coordinates. Test boundaries and return validation errors before storage. |
| A08 | Medium | orderSchema coerces total and delivery coordinates. Direct schema reproduction accepts total=true as 1. OpenAPI declares numeric values. | Require numbers or explicitly document permitted string coercion. Reject booleans/null and add payload type tests. |
| A09 | Medium | src/services/supportService.js exposes no payment-status tool or verified payment field. Fallback does not recognize a standalone payment question. “Has my payment succeeded?” cannot be answered with payment evidence. | Add a customer-owned payment tool/rendered field and provider/fallback tests. |
| A10 | Medium | src/services/supportService.js sends allowed order IDs to the model only through list_my_orders, but the first tool call is not constrained to listing. A generic question may cause an invalid ID call and fallback. Orders are loaded without pagination and only the first 20 are permitted to model tools even for some explicit requests. | Supply minimal owned context or require listing first, support explicit older order lookup, paginate listing, and test generic/older-order questions against a real provider. |
| A11 | Medium | src/config/redis.js uses unlimited command retries for both workers and HTTP. withTimeout races promises without cancelling underlying commands. During outages timed-out writes may run later and commands may accumulate. | Separate bounded HTTP connections from worker connections, define offline-queue behavior, and test disconnect/reconnect with pending requests. |
| A12 | Medium | src/workers/dispatchWorker.js reconciliation marks published outbox rows once a job is added. Exhausted failed dispatch jobs and lost Redis data have no automatic READY-order repair path. Reconciliation only republishes unpublished rows and expires pending offers. | Define terminal failure/rebuild policy and test exhausted retries, Redis data loss and worker restarts using dedicated services. |
| A13 | Medium | src/server.js and worker shutdown have no encompassing error handling. Worker reconciliation can remain in flight after its timer is cleared and race connection closure. Readiness has no explicit PostgreSQL query deadline and returns generic 500 on dependency errors. | Await reconciliation, bound shutdown and readiness, use 503 for unready dependencies, and test signals with SSE and pending work. |
| A14 | Medium | npm audit --omit=dev currently reports four High package entries in the Prisma CLI tree, representing two underlying advisories. Dockerfile removes prisma, @prisma/config, deepmerge-ts and effect from runtime, but build/migration stages retain them. Runtime artifact/SBOM verification remains necessary. | Review compatible upgrade options in isolation. Do not force a major upgrade. Verify generated client and migrations afterward. |
| A15 | Medium | compose.production.yml lacks resource limits/log rotation. No request correlation IDs, metrics endpoint, backup/restore or rollback drill exists. Worker has no application health check. | Add operational budgets, bounded logs and tested recovery procedures. Define separate worker liveness and progress checks. |
| A16 | Low | src/app.js OpenAPI mostly has response descriptions instead of response schemas, omits health endpoints and many 429/503 responses, and does not fully specify strict fields, byte password limits, paired delivery coordinates or body errors. | Add reusable schemas and automated contract comparisons for every route. |
| A17 | Low | src/services/locationService.js GEO members have no expiry. Last-seen keys expire but GEO entries persist. Nearby lookup performs one GEOPOS per live candidate. | Reconcile stale GEO members safely and batch position lookups. Measure with large historical rider sets. |
| A18 | Medium | src/services/orderStatusService.js permits READY → PICKED_UP without an assigned rider. There is no invariant requiring assignment before delivery. Late successful payment on a CANCELLED order is recorded without a refund/manual-review policy. | Confirm business policy, enforce assignment if required, and add cancellation/payment and pickup-without-rider regressions. These are policy gaps, not proven money loss. |

## Correctness observations

Order creation uses a customer-scoped unique key and compares the persisted payload after uniqueness races. Payment/status transactions use Serializable with bounded P2034 retries. READY history and dispatch intent commit atomically. Dispatch locks order then rider and performs conditional assignment and capacity checks in PostgreSQL. These are sound design elements. Additional interleaving tests are still needed for cancellation, expiration, multiple workers and capacity release.

JWT verification restricts HS256 and issuer and verifies expiration. bcrypt uses cost 12 with a 72-byte password bound. Registration rejects supplied roles. Raw SQL assignment locks are parameterized. The fixed generated database names used by test runners are not API-controlled SQL. Ownership checks exist across orders, locations, offers, support and SSE.

## Scope and evidence limits

Reviewed source modules, schema/migrations, queue and worker behavior, test structure, simulator/report artifacts, production configuration, package manifest and advisory output. The traceability matrix is requirement-level. It does not assert that every combination of the newly requested endpoint test matrix has executed.

Fresh checks reproduced malformed JSON handling, oversized body handling and schema coercion/bounds. No new full suite, simulator, outage drill, 15-minute soak, image scan or external LLM call was run in this initial audit. Prior runs remain evidence of those exact earlier conditions only.

The original Phase 2 and Phase 3 attachment requirements were consulted along with the Phase 1 requirements in the conversation. Phase 1's temporary technology restriction was superseded by later phases.

At the time of the initial audit the project was untracked. That scan covered 76 candidate files with no matches. A later submission check scanned the current candidate files and two existing local commits with no matches. Actual environment files and dependencies remain ignored.

Next work should address A01–A03 first, then A04–A13/A18 and operational risks. Each fix needs regression coverage and a full suite run. Architectural changes and fixes await approval.

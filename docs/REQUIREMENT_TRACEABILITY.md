# Requirement traceability

The [final release review](FINAL_RELEASE.md) covers the latest capacity retry, registration privacy, customer projections and formatting gates. The prior product revision `3eaf99d` passed [GitHub Actions run #3](https://github.com/Srishanth24/Tomato_live/actions/runs/51844805801).

## Product upgrade compatibility

| Assessment path | Preserved behavior | Local evidence |
| --- | --- | --- |
| `/api/eval/actors`, `/api/orders` | Exact synthetic actor envelope and legacy total-based checkout under both assessment flags. Menu checkout uses server prices in ordinary mode. | [Actor contract](../tests/integration/submission.test.js) and [catalog checkout](../tests/integration/catalog.test.js) |
| `/api/orders/:id/status`, `/api/payments/webhook` | Existing state changes, raw-body HMAC and paid acceptance gate. Later signed failure or refund events preserve capture state. | [Existing HTTP contract](../tests/integration/http.test.js) and [payment lifecycle](../tests/integration/paymentLifecycle.test.js) |
| `/api/riders/:id/location`, offers and acceptance | Five-second pings, exact legacy offer keys, 30-second expiry and transactional capacity behavior. | [Rate limit](../tests/integration/rateLimit.test.js), [dispatch rounds](../tests/integration/dispatchRounds.test.js) and [workspaces](../tests/integration/workspaces.test.js) |
| `/api/orders/:id`, tracking, support and `/docs` | Customer ownership, fresh SSE, terminal privacy, grounded support and validated OpenAPI. | [Tracking](../tests/integration/tracking.test.js), [support](../tests/integration/support.test.js) and [OpenAPI](../tests/unit/openapi.test.js) |
| Bearer clients | Access token and actor claims remain directly usable. Browser refresh opt-in has separate rotation and revocation. | [Sessions](../tests/integration/sessions.test.js) and [submission tests](../tests/integration/submission.test.js) |

## Final assessment additions

The root [architecture](../ARCHITECTURE.md), [AI usage log](../AI_USAGE_LOG.md) and [checklist](SUBMISSION_CHECKLIST.md) are the submission entry points. The final regression adds tests for Redis MULTI semantics, repeat actor provisioning and exact hook keys, admin authorization, contract validation, terminal event privacy and SSE JWT expiry. The production Nginx image serves both React and the existing API. The clean-copy browser and operations tests use synthetic data and disposable services. Results in the final sections of the test and performance reports supersede the earlier baselines below.

GitHub Actions passed on `187f87484e5153fa0317f2c61d6b3c30ed558c03`. [Verified CI run](https://github.com/Srishanth24/Tomato_live/actions/runs/51775261701).

### Current M7 evidence

| Requirement | Verification | Status |
| --- | --- | --- |
| Configurable model tool calling and customer-owned facts | Local protocol test checks the tool results returned to the provider and the accepted grounded answer. [Support integration tests](../tests/integration/support.test.js) | Covered locally |
| Successful external provider use | The project author reports successful manual testing. An earlier automated probe returned HTTP 429 `credit_balance_exhausted`. | Manually reported. Tool calls unconfirmed for that run. |
| “Where is my order?” | Exact prompt exercised through deterministic fallback and the local protocol provider's owned status and location tools. [HTTP integration tests](../tests/integration/http.test.js) · [Support integration tests](../tests/integration/support.test.js) | Local coverage recorded. External answer and grounding unconfirmed. |
| “Why is my order late?” | Exact prompt exercises the local delay tool with unknown and recorded preparation evidence. Separate tests cover stalled dispatch and unavailable riders. [Support integration tests](../tests/integration/support.test.js) · [Delay integration tests](../tests/integration/delay.test.js) | Local coverage recorded. External answer and grounding unconfirmed. |

## Approved remediation update

The Phase A matrix below is historical. FINAL_AUDIT.md contains the current per-finding status and supersedes its original gaps.

| Requirement group | New implementation | Added verification |
| --- | --- | --- |
| A01/A03 bounded SSE and live ETA | trackingService.js, sseWriter.js | sseWriter.test.js and remediation shared-SSE HTTP test |
| A02/A12 queue retention and repair | dispatchQueue.js, dispatchWorker.js | No-rider/restart, exhausted retry and disposable Redis-loss tests |
| A18 lifecycle/payment policy | orderStatusService.js, paymentService.js | Pickup, delivery, cancellation race and late-payment tests |
| A04/A05 identity and freshness | paymentService.js, dispatchService.js | Concurrent event-ID integrity and stale acceptance tests |
| A06–A08 validation and boundaries | validators, evalController.js, API/proxy 413 handling | Strict input, oversize and actor-boundary tests |
| A09/A10 owned payment/older orders/pagination | supportService.js, order lookup modules | Payment tool protocol, old owned ID and disjoint page tests |
| A11/A13 outages and shutdown | HTTP Redis client, Lua write deadline, bounded readiness/shutdown | CLIENT PAUSE, Redis/PG outage, worker restart and active SSE shutdown |
| A14–A17 production | Runtime pruning, resources/logging, metrics, worker health, OpenAPI, GEO cleanup | operations.test.js, cleanup regression and disposable restore/persistence checks |
| Expanded concurrency | Existing invariants preserved | 50 simultaneous HTTP idempotency requests and 50 different-order payment HTTP calls |
| Expanded performance | Scenario-aware isolated runner | G2, evaluator, two-worker burst and fifteen-minute SSE run JSON artifacts |

The full endpoint-negative matrix, image OS vulnerability scan and destructive schema rollback remain unverified. See [current M7 evidence](#current-m7-evidence) for the later manual provider report.

Final evidence consists of 62/62 tests passing in each of two consecutive runs, 11 production recovery checks passing, and successful G2, evaluator, contention and fifteen-minute SSE runs. The final sustained run recorded 300 deliveries and 104707 requests. Terminal-order coordinate privacy was checked in the full suites and rebuilt production harness after the soak processes had started. See PERFORMANCE_REPORT.md for that version boundary.

Statuses distinguish implemented behavior with prior local tests (Covered), incomplete behavior or coverage (Partial), and absent evidence (Unverified). Prior results are 44/44. This audit did not execute the expanded test plan.

## Original Phase 1 requirements

| Requirement | Implementation | Endpoint / tests | Status |
| --- | --- | --- | --- |
| Node, Express, JavaScript modules, PostgreSQL, Prisma, JWT, bcrypt, Zod, documentation | package.json, src/app.js, prisma/schema.prisma | npm scripts, tests/unit/app.test.js | Covered. Native node:test replaces the originally requested Jest/Vitest, a stack deviation |
| Modular controllers/services/repositories | src/controllers, src/services, src/repositories | Existing integration suite | Covered |
| User, Restaurant, Rider, Order, Payment, StatusHistory | prisma/schema.prisma, both migrations | Fresh migration runs in scripts/run-tests.js | Covered locally |
| Primary/foreign keys, monetary precision, unique email/event/customer key, indexes | prisma/schema.prisma, migrations SQL | tests/integration/transactions.test.js | Covered. Additional invariants need race tests |
| Registration CUSTOMER-only, bcrypt, normalized unique email | authService.js, schemas.js | POST /api/auth/register, HTTP “registration, login…” and unit “registration normalizes…” | Covered |
| Login, JWT signature, expiration, HS256 issuer restriction | authService.js, middleware/auth.js | POST /api/auth/login, HTTP auth test | Partial. Explicit tampered/expired/issuer tests missing |
| CUSTOMER/RESTAURANT/RIDER/ADMIN authorization | middleware/auth.js, routes/index.js | HTTP role/ownership tests | Covered for implemented responsibilities. No dedicated admin endpoint |
| No request identity/role trust, strict validation | schemas.js, controllers | Unit supplied-role rejection and HTTP ownership | Covered with coercion gap A08 |
| Order creation requires CUSTOMER and key, validates restaurant/total | orderService.js | POST /api/orders, HTTP “order create…” | Covered |
| Matching retry, changed payload rejection, concurrent uniqueness | orderService.js, orderRepository.js, unique SQL index | HTTP “order create…” | Partial. Two-request race tested, 50-request HTTP race missing |
| PLACED/PENDING at creation, numeric total/id/status JSON | orderController.js, orderService.js | HTTP creation assertions | Covered inside success/data envelope |
| Normal transitions, cancellation rules, 409 conflicts | orderStatusService.js | POST /api/orders/:id/status, HTTP state test | Partial. Complete cancellation matrix absent |
| Restaurant ownership and successful-payment prerequisite | orderStatusService.js | HTTP “ownership and state machine…” | Covered |
| Atomic history and READY outbox | orderStatusService.js | Transaction “concurrent status updates…” | Covered at service level |
| Concurrent same-order transitions | retryTransaction.js, orderStatusService.js | Transaction “concurrent updates to the same order…” | Covered at service level |
| Raw HMAC bytes, timing-safe comparison, five-minute window | paymentController.js | POST /api/payments/webhook, HTTP “signed webhook…” and unit signature test | Covered for invalid/expired signatures. Future-window dedicated test missing |
| Event uniqueness, order existence, amount check, atomic payment update | paymentService.js | HTTP webhook test, concurrent duplicate transaction test | Partial. A04 payload reuse, late cancellation policy untested |
| Unexpected events safe, no automatic ACCEPTED | paymentService.js | HTTP webhook test and source | Covered by source. Full unknown-event validation combinations absent |
| Consistent errors, 400/401/403/404/409/500, no secret leakage | errorHandler.js | Unit and integration API tests | Partial. Oversize and dependency classifications A06/A13 |
| Required env startup validation and ignored actual env | env.js, .env.example, .gitignore | Startup checks, candidate scan | Partial. JWT duration not validated at startup |
| OpenAPI at /docs for implemented APIs | app.js | HTTP health/Swagger and unit docs tests | Partial. Response/schema gaps A16 |
| Real DB tests and fresh install/startup | run-tests.js, Dockerfile, production Compose | Prior 44/44 and Compose smoke | Covered under prior local conditions |
| README/walkthrough for isolation, transactions/state/webhook/replay | README.md, docs/architecture.md | Source audit | Partial where audit findings qualify claims |

## Original Phase 2 requirements

| Requirement | Implementation | Endpoint / tests | Status |
| --- | --- | --- | --- |
| Authenticated owned bounded location ingestion | locationService.js, locationSchema | POST /api/riders/:id/location, HTTP location test | Partial. Polar GEO mismatch A07 |
| Redis GEO/last-seen, 5-second pings, no per-ping PG writes | locationService.js | rateLimit “100 evaluator riders can ping…” | Covered. PostgreSQL reads still occur |
| Offline exclusion after 60 seconds, unavailable stays unavailable | locationService.js, dispatchService.js | HTTP offline/availability tests | Partial. Freshness at acceptance A05 |
| READY dispatch in queue, no synchronous rider selection | orderStatusService.js, dispatchQueue.js | Worker webhook test, transaction outbox test | Covered |
| Retry/idempotent dispatch and dedicated worker | dispatchService.js, dispatchWorker.js | HTTP asynchronous worker test | Partial. Terminal recovery and multi-worker restart tests missing |
| Nearest eligible, radius, distance, capacity reservation | locationService.js, dispatchService.js | HTTP nearest-rider test, transaction reservations | Covered for tested concurrency |
| Exact offers array with offer_id/order_id | riderController.js, dispatchService.js | GET /api/riders/:id/offers, HTTP offer tests | Covered |
| Owned authenticated atomic acceptance | dispatchService.js | POST /api/riders/:id/offers/:offerId/accept, HTTP races | Covered |
| 30s expiration, 409 late acceptance | dispatchService.js | HTTP expired test, prior real-time assessment probe | Covered. Acceptance/expiry race unverified |
| Sequential offers, rejection/expiry next candidate, no repeated rider | unique offer index, dispatchService.js | HTTP rejection and expiry tests | Covered |
| Row locks/conditional update protect duplicate assignment and capacity | dispatchService.js | HTTP two-rider and capacity tests, transaction reservations | Partial. Multi-worker and cancellation interleavings missing |
| SSE owned customer subscription, initial snapshot, timestamps | trackingService.js | GET /api/orders/:id/track, HTTP and tracking tests | Covered |
| Cross-process location/status events, cleanup | Redis orderChannel, trackingService.js | Tracking “independent APIs deliver location and status…” | Covered |
| Heartbeats, reconnect, slow clients | trackingService.js | Source heartbeat timer, no complete tests | Partial. A01 and outage/reconnect gaps |
| Configurable ETA before/after pickup returned in stream | utils/geo.js, trackingService.js | unit ETA tests, SSE snapshot tests | Partial. Live ETA events absent A03 |
| Separate configurable worker, graceful shutdown/logging/config/docs | server.js, dispatchWorker.js, production files | Prior Compose smoke | Partial. Reconciliation shutdown A13 |

## Original Phase 3 and final deployment requirements

| Requirement | Implementation | Endpoint / tests | Status |
| --- | --- | --- | --- |
| Customer support with real backend tools and owned data | supportService.js | POST /api/support/ask, support integration tests | Covered locally |
| Genuine configurable model tool calls feeding verified results back | supportService.js | Local provider “receives verified tool results…” | Covered locally. Current external evidence is recorded above. |
| No invented status/location/ETA, unsupported safe fallback | supportService.js | Foreign/invented/model failure tests | Covered in local protocol tests |
| Multiple orders and explicit IDs | supportService.js | Multiple/listed/foreign order tests | Partial. Recent-order selection limitation A10 |
| Payment question support in new audit scope | supportService.js | No payment-specific test/tool | Missing, A09 |
| Delay classes with persisted evidence/UNKNOWN | delayClassificationService.js | delay integration tests | Covered. CUSTOMER_UNAVAILABLE unavailable without evidence |
| ETA uses fresh location and stage | utils/geo.js | Two unit ETA tests, stale delay test | Covered calculation. Live delivery A03 |
| G2 100 riders/200 orders via APIs with required metrics | load-simulator.js | docs/g2-verification.json | Prior local run covered |
| Evaluator 300 orders/120s, capacity 2, completion/release | assessment-simulator.js, run-assessment.js | docs/assessment-load-results.json | Prior local run covered, compressed travel delays |
| G1 concurrency, duplicate jobs, multiple workers | dispatchService.js, transactions/http tests | Existing concurrency tests | Partial. Multiple real workers and recovery not established |
| Redis-backed auth/location/support rate limiting | middleware/rateLimit.js | rateLimit thresholds/expiry/Redis failure/ping tests | Covered. Cross-process limiter test missing |
| Actor flag and exact roles/tokens/capacity/near input | evalController.js, evalSchemas.js | POST /api/eval/actors, enabled HTTP and disabled unit tests | Covered common city. Geographic boundaries A07 |
| Order detail includes status/payment/rider/location/history/ETA | orderService.js | GET /api/orders/:id, HTTP owned details | Covered common case |
| Production Docker, independent API/worker, private DB/Redis, volumes | Dockerfile, compose.production.yml | Prior isolated fresh Compose smoke | Covered locally. Restart persistence drill absent |
| Migration procedure, readiness/liveness, shutdown, logging | production Compose, server.js, app.js | Prior smoke and suite health tests | Partial. Time bounds/reconciliation A13 |
| Configurable CORS/proxy and Nginx SSE | env.js, app.js, deploy/nginx.conf | Prior proxy SSE smoke | Covered common topology. TLS ingress unverified |
| Secrets excluded, no committed dependencies | .gitignore, .dockerignore, env examples | Candidate scan, no tracked project files | Partial. No committed submission/history exists |
| Deployment instructions, diagram, state/concurrency/tool/load explanation | README.md, docs/architecture.md | Source review | Covered with operational omissions A15 |
| Public deployment | Production Compose and operations runbook | Local production harness only | Public endpoint unverified |

## Expanded audit execution requirements

At the original audit checkpoint, Phases B–J tracked gaps in the endpoint negative matrix, delivery workflows, 50-way HTTP races, isolated outages, worker recovery, SSE, external provider outcomes, sustained and overload traffic, resource metrics, image scanning and database recovery. The table preserves that checkpoint. Use the [test report](TEST_REPORT.md), [performance evidence](PERFORMANCE_REPORT.md) and [submission checklist](SUBMISSION_CHECKLIST.md) for later results and remaining work.

The [test report](TEST_REPORT.md) includes reproducible commands for implemented scenarios.

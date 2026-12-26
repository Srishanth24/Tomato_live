# Test report

## Demo Center verification

The evaluator-center candidate passed **100 backend tests and 14 frontend tests**. The backend reported zero failures and zero skips, with all seven migrations applied to isolated PostgreSQL. A focused real PostgreSQL and Redis run passed all nine demo and workspace tests. Linters, Prettier, TypeScript, the production frontend build and the OpenAPI 3.0.3 validator passed.

The real Docker/Nginx browser walkthrough exercised desktop checkout replay, auth and state conflicts, mock payment replay, concurrent offer acceptance, SSE, grounded fallback answers and the isolated rate-limit bucket. The mobile run demonstrated that the one-slot rider could receive the second order after completing the first and the API rejected a third order. The final automated guided runs took 26 seconds at 1440px and 20 seconds at 390px. A separate browser session left the nearer rider's offer unaccepted until expiry, observed HTTP 409 on late acceptance and received the replacement offer for Rider 2. The browser used actual server timers and synthetic data. [Browser smoke source](../frontend/scripts/smoke.mjs) · [Demo Center guide](DEMO_SCRIPT.md).

The landing page reports the [previous local evaluator benchmark](PERFORMANCE_REPORT.md#final-release-evaluator-repeat). The new browser checks did not repeat that 300-order workload or exercise an external LLM provider.

## Interactive demo verification

The isolated regression run passed **99 backend tests**, with zero failures and zero skips. The frontend passed **13 tests**. Prisma validated and generated its client, seven migrations applied to a fresh PostgreSQL database, and both linters, Prettier, TypeScript, OpenAPI validation and the production frontend build passed.

The demo integration tests covered disabled flags, the shared actor-provisioning limit, cross-session checkout and payment rejection, one-order enforcement under concurrent checkout, deterministic payment replay under concurrent requests, and rider isolation in mixed nearby candidates. The original actor and rider offer response tests also ran. [Demo integration tests](../tests/integration/demo.test.js).

The production Docker smoke exercised the guided walkthrough at 1440px and 390px through Nginx. It paid and dispatched synthetic server-priced orders, received live tracking, asked both assessment support questions, and completed pickup and delivery. It exercised ordinary menu publication and checkout, restaurant preparation, rider history, session refresh, signed payment replay, late acceptance rejection and the disabled-demo route. The browser answers used deterministic fallback on real order records. This run used no external LLM key or public host. [Walkthrough and reproduction](DEMO_SCRIPT.md) · [Browser smoke source](../frontend/scripts/smoke.mjs).

## Final release verification

The final local backend run passed **96/96** tests in 161.5 seconds with zero failures and zero skips. The harness deployed all six committed migrations to a disposable PostgreSQL database. Redis data and queues used the isolated test configuration. The frontend passed **10/10** tests and built with TypeScript and Vite. Prisma validation and client generation, both lint checks, Prettier, and OpenAPI 3.0.3 validation passed.

The first full backend run passed 95/96. The owned-pagination test caught the removal of the customer's own ID from a customer list row. The final projection keeps that field and still omits internal actor IDs, idempotency keys and dispatch bookkeeping. The existing pagination assertions and the new privacy assertions both passed in the repeated full run. [Customer privacy test](../tests/integration/customerPrivacy.test.js) · [Pagination test](../tests/integration/remediation.test.js).

The dispatch suite exercised more full-fleet scans than the round limit, one acceptance after capacity release, round advancement and a case where a PostgreSQL lock race makes a previously eligible rider full. Registration tests verified response equivalence, a shared rate-limit bucket and legacy compatibility in assessment mode. The local provider protocol test passed for both assessment questions. [Dispatch tests](../tests/integration/dispatchRounds.test.js) · [Session tests](../tests/integration/sessions.test.js) · [Support tests](../tests/integration/support.test.js).

The production Docker browser walkthrough used the API and worker behind Nginx with disposable PostgreSQL and Redis. The evaluated flows included successful delivery, cancellation, rejection, expired offers, SSE, menu checkout, rider availability and session renewal. The separately paced evaluator delivered **300/300** orders and verified HTTP 409 for late acceptance. [Evaluator metrics](PERFORMANCE_REPORT.md#final-release-evaluator-repeat).

Reproduce the local checks with the repository scripts and an isolated PostgreSQL and Redis environment:

```sh
npx prisma validate
npm run db:generate
npm run lint
npm run lint:frontend
npm run format:check
npm run openapi:validate
npm test
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix frontend run smoke
npm run simulate:assessment
```

The test and browser runners deploy the committed migrations. Run `npm run db:deploy` for a separately configured application database. The release candidate remains local. [Baseline CI run #3](https://github.com/Srishanth24/Tomato_live/actions/runs/51844805801) applies to `3eaf99d`.

## Product upgrade verification

The product upgrade passed **92 backend tests**, with zero failures and zero skips in 153.377 seconds. The frontend passed **10 tests** with zero failures, and `tsc` and Vite built the production bundle. Both ESLint commands, Prisma validation and client generation, and OpenAPI 3.0 validation passed locally. The product revision `3eaf99d` later passed remotely. [GitHub Actions run #3](https://github.com/Srishanth24/Tomato_live/actions/runs/51844805801).

The [previous-schema drill](../scripts/verify-upgrade-migration.js) populated original order, offer and payment rows after applying the two existing migrations, then applied all four product migrations. It checked historical totals, idempotency and provider IDs, round-one offer history, and the mock refund backfill. The backend suite also applied all six migrations to an empty database.

The isolated clean copy installed both lockfiles from scratch. The browser exercised production SPA sign-in, the HttpOnly refresh-cookie rotation and logout, the existing Demo Lab lifecycle, and ordinary menu publication, Decimal checkout, kitchen preparation and rider delivery. The first new browser attempt exposed a missing accessible selector name. A later cookie assertion initially searched the root URL instead of the cookie's documented `/api/auth` scope. Both checks passed after those corrections. [Delivered synthetic menu order](screenshots/menu-order.png).

The production manifest rendered successfully. The disposable stack passed **11/11 recovery checks**, including Redis and PostgreSQL outages, lost queue state, Nginx SSE, worker and API shutdown, volume persistence, and a backup restore into a separate database. Production API and web images built for `linux/arm64`. The ARM64 API image also ran bcrypt and a real Prisma PostgreSQL query under local emulation. [Recovery JSON](upgrade-verified-operations.json).

The full suite initially found a worker-restart regression after performance tuning. A fresh ping from a rider marked unavailable was treated like a temporarily full fleet, allowing the fast repair path to spend the retry budget early. Dispatch now distinguishes the cases and respects the configured cooldown for unavailable riders. The original no-rider restart test and the new focused cooldown test passed in the final run.

The same two-subscriber location event caused four PostgreSQL snapshot reads on an instrumented disposable copy of `72e4d19` and one on the upgraded implementation. Both subscribers received the update and a different subscribed order remained isolated. The baseline instrumentation was temporary. [Tracking regression](../tests/integration/tracking.test.js).

The current provider protocol test executes both exact assessment questions with local tools and checks the resulting facts. Assignment and mock refund tool results have local coverage. The external provider evidence remains the author's earlier manual report. No new billable provider call was made. See [AI support verification](#ai-support-verification).

## Final Round 2 verification

The clean-copy install used both committed lockfiles, a fresh Prisma client and an empty Compose database. OpenAPI validation, the production Compose build and startup, and the isolated browser walkthrough passed. The browser asserted that a production deep link loads the sign-in page without Demo Lab, then used Vite in development for the synthetic delivery, cancellation, payment replay, offer rejection, expiry and SSE checks. [The production recovery report](submission-operations.json) records 11 passing checks.

The final backend suite passed **68/68 twice**, with zero failed and zero skipped in both runs. Runtime was 149.926 and 150.248 seconds. The frontend suite passed **10/10** with zero failures or skips, and the production build passed. The final clean browser repeat additionally verified actual production-frontend registration, incorrect credentials, login, session reload and sign-out.

Initial verification runs exposed an unavailable local Docker/Redis service and a Windows Prisma binary locked by existing processes. Docker was started, Prisma clients were generated in a fresh dependency tree and the smoke tests were repeated. The first expanded backend suite also showed that the new actor test shared another suite's loopback rate-limit key. The test now uses its own simulated client address behind a trusted local proxy. The production limiter remains enabled.

Use `npm run openapi:validate`, `npm test`, `npm --prefix frontend test`, `npm --prefix frontend run build`, `npm --prefix frontend run smoke` and `node scripts/verify-operations.js` to reproduce. The browser and recovery scripts own their Compose projects. The backend suite requires PostgreSQL with database-creation rights and reachable Redis, and owns only its temporary database and namespace.

Five production configuration probes passed. Ordinary production accepted private settings, rejected the test webhook secret and the actor hook outside assessment mode, and rejected a placeholder database password. Isolated assessment mode accepted the required test secret and actor hook together.

GitHub Actions passed on `187f87484e5153fa0317f2c61d6b3c30ed558c03`, including dependency installation, Prisma validation, generation and migrations, OpenAPI validation, backend tests, frontend tests and the frontend build. [Verified CI run](https://github.com/Srishanth24/Tomato_live/actions/runs/51775261701).

A separate fresh clone of that exact GitHub commit had no local `.env` files or dependency directories at checkout. Both lockfiles installed. The backend passed 68 tests with zero failures or skips against disposable PostgreSQL and Redis, and the frontend passed 10 with zero failures or skips. OpenAPI validation, a production Docker build and the isolated browser walkthrough also passed. These checks ran locally from the GitHub clone.

## AI support verification

The project author reported a successful manual external LLM provider test after an earlier automated probe returned HTTP 429 `credit_balance_exhausted`. The available material contains no response body or provider trace for the successful manual test. Its exact prompts, tool calls and rendered answers remain unconfirmed. The earlier 429 records the outcome of that probe.

| Check | Recorded evidence | External manual run |
| --- | --- | --- |
| Provider tool calls | The local protocol test asserts `llm_tools_grounded` and inspects the verified tool results sent back to its test provider. [Support integration tests](../tests/integration/support.test.js) | The author reports provider success. The tool-calling path is unconfirmed for that run. |
| “Where is my order?” | The exact prompt is exercised through `grounded_fallback` on a placed order and through `llm_tools_grounded` against the local protocol provider, where verified status and rider coordinates support the response. [HTTP integration tests](../tests/integration/http.test.js) · [Support integration tests](../tests/integration/support.test.js) | The external response and grounding are unconfirmed. |
| “Why is my order late?” | The exact prompt uses the local protocol delay tool. The tests cover unknown delay evidence and an overdue preparation estimate, with service-level coverage for stalled dispatch and rider availability. [Support integration tests](../tests/integration/support.test.js) · [Delay integration tests](../tests/integration/delay.test.js) | The external response and grounding are unconfirmed. |

For each prompt, a redacted `POST /api/support/ask` response can establish the route taken. `data.provider: "llm_tools_grounded"` indicates that the application accepted a tool-backed plan. `grounded_fallback` indicates that it rendered directly from backend data. The returned answer and its supporting test order facts establish which details were grounded. [Support service](../src/services/supportService.js).

## Earlier assignment submission verification

A clean temporary copy built from the Git submission candidates, with no local environment files or installed dependencies, passed fresh backend and frontend `npm ci`, the frontend production build and the documented isolated browser walkthrough. The browser checked the three demo roles, signed payment and replay, delivery, cancellation, offer rejection and expiry, SSE, support fallback and mobile navigation.

Those regression runs passed 62 backend tests and 10 frontend tests. Both lockfiles and the environment templates were included. Raw local test logs were removed after verification. The summary JSON and load evidence remain in this directory.

## Approved remediation evidence

Final full-suite verification passed twice consecutively with 62 passed, zero failed and zero skipped in each run. Durations were 136344.8638 ms and 136516.4016 ms. These runs include the 62-second no-rider retry test and the delivered-order coordinate privacy regression. Machine-readable results are in remediation-tests.json. The disposable final production harness passed 11 checks in remediation-operations.json.

The sections below this update preserve the historical initial audit. They no longer describe the full current coverage.

Batch 1 passed 51/51. Batch 2 initially passed 54/55 because the new HTTP Redis client rejected its first request before connecting. A bounded shared readiness wait corrected that regression and the full batch passed 55/55. Batch 3 passed 57/57. Expanded suites then passed 60/60 twice, and the pagination/boundary suite passed 62/62 twice. All original 44 tests and assertions remain.

The final retry-lifecycle regression runs without riders for 62 seconds across repeated worker reconciliation cycles, checks that the order has at most one queue job, restarts the worker and verifies dispatch when a rider becomes available. Its final full-suite results are recorded in the completion section.

New tests are in tests/unit/sseWriter.test.js, tests/unit/operations.test.js, tests/integration/remediation.test.js and the additional payment-tool case in tests/integration/support.test.js.

The disposable operations harness verifies fresh production startup, documentation and proxy JSON 413, Redis readiness failure, rejection of a paused obsolete location write, lost Redis queue state, worker restart, live SSE, PostgreSQL reconnect, persistent records after parallel restart, active SSE closure on API termination, a logical backup restored to a separate database and absence of known CLI advisory packages in the runtime.

Intermediate recovery runs exposed stale Nginx upstream addressing after parallel restarts. Internal readiness returned 200 while the proxy returned 502. The updated resolver configuration recovered on repetition. A separate intermediate test-start failure was a temporary subnet overlap while a diagnostic deployment was still cleaning up. The harness now uses a generated subnet.

The external provider probe during remediation returned HTTP 429 `credit_balance_exhausted`. The later manual report and its evidence limits are recorded under [AI support verification](#ai-support-verification).

## Reproducing the remediation checks

```powershell
npm ci
npm run db:generate
npm test
npm test
node scripts/verify-operations.js
$env:ASSESSMENT_SCENARIO='g2'
npm run simulate:assessment
$env:ASSESSMENT_SCENARIO='evaluator'
$env:SIM_REPORT_PATH='docs/my-evaluator-result.json'
npm run simulate:assessment
$env:ASSESSMENT_SCENARIO='contention'
npm run simulate:assessment
$env:ASSESSMENT_SCENARIO='sustained'
npm run simulate:assessment
Remove-Item Env:ASSESSMENT_SCENARIO
Remove-Item Env:SIM_REPORT_PATH
npm audit --omit=dev
```

The test and simulator runners require PostgreSQL CREATEDB privileges and a reachable Redis service. Each run owns its generated database and namespace. The operations harness requires Docker and destroys only its own unique deployment. It deliberately flushes only that deployment's disposable Redis instance.

The complete cross-product of negative cases for every endpoint, OS image vulnerability scanning and a destructive schema rollback have not been executed. The backup drill restores one paid assigned order and is a smoke verification.

## Evidence from earlier verification

The preceding session ran the complete suite twice with 44 passed, zero failed and zero skipped. The later run took 74,848.6432 ms. No implementation changes have occurred in this audit. These results were not rerun during Phase A.

Existing test names and exact reproducing commands are indexed in REQUIREMENT_TRACEABILITY.md. Some transaction tests call services against real PostgreSQL instead of exercising HTTP. Different-order payment/status tests use 40 operations, duplicate/same-order tests use eight, and the HTTP idempotency race uses two. They do not establish the newly requested 50-request HTTP cases.

## Fresh audit probes

| Probe | Observed | Assessment |
| --- | --- | --- |
| Malformed JSON through Supertest | 400 INVALID_JSON | Expected |
| JSON larger than 1 MiB | 500 INTERNAL_ERROR | Defect A06 |
| orderSchema total=true | Accepted as 1 | Defect A08 |
| locationSchema latitude=89 | Accepted | Redis compatibility gap A07 |
| npm audit --omit=dev | Four High package entries | CLI tree advisories remain |

These are diagnostic probes, not four additional passing regression tests.

The initial candidate scan covered 76 project files and found zero matches for the tested private-key, common provider-key and GitHub-token patterns. The project had no committed history at that point. The later submission scan covered the working tree candidates and both existing local commits and found no matches. Git confirms actual environment files and dependency directories are ignored.

## Tests still required

The complete per-endpoint negative matrix, full HTTP delivery workflow assertions, cancellation/assignment and acceptance/expiration races, late payment policy, event-ID payload reuse, 50-request idempotency/payment HTTP races, multi-worker fault recovery, Redis/PostgreSQL interruption, heartbeat/reconnection/slow SSE, production persistence restart, restore/rollback drills, 15-minute soak and overload recovery have not been established by existing tests.

The provider tests use a local protocol-compatible server. They cover tool results, foreign tool IDs, fabricated prose, errors, timeouts and fallback. Captured external tool calls and grounded responses for both assessment prompts remain outstanding. See [AI support verification](#ai-support-verification).

## Reproduction

Run from the project directory with PostgreSQL/Redis available and a configured ignored .env.

```powershell
npm ci
npm run db:generate
npm test
npm run simulate:assessment
npm audit --omit=dev
docker compose --env-file .env.production.example -f compose.production.yml config --quiet
```

npm test creates a disposable database and Redis namespace. Use TEST_DATABASE_ADMIN_URL for a maintenance account with CREATEDB. Do not invoke integration files directly. The requested expanded scenarios have no commands yet because their harnesses have not been implemented.

## Completion

Both final suites passed 62/62 with zero failures and skips. The final production harness passed 11 checks. The original 200-order G2, 300-order evaluator, two-worker 300-order burst and 15-minute SSE workload all completed successfully. See remediation-verification.json and PERFORMANCE_REPORT.md for measurements and their limits. Intermediate failures and their causes remain documented above.

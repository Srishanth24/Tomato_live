# Test report

## Assignment submission verification

A clean temporary copy built from the Git submission candidates, with no local environment files or installed dependencies, passed fresh backend and frontend `npm ci`, the frontend production build and the documented isolated browser walkthrough. The browser checked the three demo roles, signed payment and replay, delivery, cancellation, offer rejection and expiry, SSE, support fallback and mobile navigation.

The latest full regression runs passed 62 backend tests and 10 frontend tests. Both lockfiles and the environment templates are included. Raw local test logs were removed after verification. The summary JSON and load evidence remain in this directory.

## Approved remediation evidence

Final full-suite verification passed twice consecutively with 62 passed, zero failed and zero skipped in each run. Durations were 136344.8638 ms and 136516.4016 ms. These runs include the 62-second no-rider retry test and the delivered-order coordinate privacy regression. Machine-readable results are in remediation-tests.json. The disposable final production harness passed 11 checks in remediation-operations.json.

The sections below this update preserve the historical initial audit. They no longer describe the full current coverage.

Batch 1 passed 51/51. Batch 2 initially passed 54/55 because the new HTTP Redis client rejected its first request before connecting. A bounded shared readiness wait corrected that regression and the full batch passed 55/55. Batch 3 passed 57/57. Expanded suites then passed 60/60 twice, and the pagination/boundary suite passed 62/62 twice. All original 44 tests and assertions remain.

The final retry-lifecycle regression runs without riders for 62 seconds across repeated worker reconciliation cycles, checks that the order has at most one queue job, restarts the worker and verifies dispatch when a rider becomes available. Its final full-suite results are recorded in the completion section.

New tests are in tests/unit/sseWriter.test.js, tests/unit/operations.test.js, tests/integration/remediation.test.js and the additional payment-tool case in tests/integration/support.test.js.

The disposable operations harness verifies fresh production startup, documentation and proxy JSON 413, Redis readiness failure, rejection of a paused obsolete location write, lost Redis queue state, worker restart, live SSE, PostgreSQL reconnect, persistent records after parallel restart, active SSE closure on API termination, a logical backup restored to a separate database and absence of known CLI advisory packages in the runtime.

Intermediate recovery runs exposed stale Nginx upstream addressing after parallel restarts. Internal readiness returned 200 while the proxy returned 502. The updated resolver configuration recovered on repetition. A separate intermediate test-start failure was a temporary subnet overlap while a diagnostic deployment was still cleaning up. The harness now uses a generated subnet.

External provider verification returned HTTP 429 with credit_balance_exhausted. Local protocol tests demonstrate owned tools and fallback, and do not establish external provider success.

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

The provider tests use a local protocol-compatible server. They cover tool results, foreign tool IDs, fabricated prose, errors/timeouts and fallback. Successful external LLM service access remains unverified.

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

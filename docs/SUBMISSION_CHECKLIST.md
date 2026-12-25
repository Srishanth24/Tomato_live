# Final submission checklist

**Target** — India AI Open Round 2, Software Engineer (Backend). Local verification, GitHub Actions and public deployment have separate evidence.

The entries below preserve the verified submission baseline. The [product upgrade findings](PRODUCT_UPGRADE.md#findings-and-scope), [test report](TEST_REPORT.md) and [benchmark comparison](PERFORMANCE_REPORT.md) contain the new local evidence. Remote CI for the upgrade is pending an approved push.

| Product upgrade gate | Evidence |
| --- | --- |
| Baseline-to-current and empty-database migrations | Both passed, with historical fixture verification on the baseline migration drill. |
| Local regression and static checks | 92 backend and 10 frontend tests passed. Lint, frontend build and OpenAPI passed. |
| Ordinary ordering and original Demo Lab | Both passed the isolated clean-copy browser walkthrough, including refresh rotation and pickup and delivery. |
| Production recovery and ARM64 | All 11 disposable checks passed. API and web images built for ARM64, and bcrypt and Prisma ran under local emulation. |
| External provider and hosted deployment | Manual provider success was previously reported. External tool traces, public HTTPS and host monitoring remain pending. |

| Requirement | Status | Evidence | Remaining action |
| --- | --- | --- | --- |
| Fresh GitHub clone and documented commands | PASS | Commit `187f874` was cloned from GitHub. Both lockfiles installed, 68 backend and 10 frontend tests passed, and the production Docker browser walkthrough passed. | Repeat when the application revision changes. |
| Repository creation date | PASS | GitHub REST metadata reports `2026-12-23T16:12:01Z` for `Srishanth24/Tomato_live`. [Repository metadata](https://api.github.com/repos/Srishanth24/Tomato_live) | Apply any eligibility cutoff from the assessment rules separately. |
| M1 authentication and access | PASS | Both final suites passed customer login, synthetic role JWTs and operator-only admin provisioning. | Verify hosted HTTPS access when available. |
| M2 order state and idempotency | PASS | Browser verified unpaid acceptance rejection, delivery and cancellation. Both final suites verified a 50-request idempotency race. | Verify evaluator host lifecycle after deployment. |
| M3 Redis locations | PASS | Real browser pings and isolated paused-Redis recovery test passed. | Monitor real rider freshness and host clock drift after deployment. |
| M4 dispatch and G1 | PASS | Browser verified assignment, rejection and expiry. Recovery verified worker restart and lost queue state. The two-worker burst delivered 300/300 with zero assignment or capacity violations. | Monitor queue lag on the target host. |
| M5 tracking | PASS | Browser and production proxy verified live tracking. Targeted tests cover terminal privacy, ownership, expiry and disconnect. | Verify HTTPS SSE on the eventual endpoint. |
| M6 webhook | PASS | Browser verified signature, wrong amount, replay and acceptance gating. Recovery harness used the assessment secret. | Disable the assessment secret outside synthetic data. |
| M7 grounded support | PASS | Local protocol tests cover customer-owned tool results and grounded rendering. Deterministic fallback is verified against synthetic orders. [AI support test evidence](TEST_REPORT.md#ai-support-verification). | Retain the local coverage. |
| External LLM provider access | MANUALLY REPORTED | The project author reports a successful manual test. The earlier automated probe returned HTTP 429 `credit_balance_exhausted`. | Retain a redacted response if independent evidence is needed. |
| External tool calls and both assessment answers | PENDING EVIDENCE | The successful manual test has no available response or trace confirming tool calls and grounding for “Where is my order?” and “Why is my order late?” | Record each response's `data.provider` and the test order facts that support its answer. |
| G2 and evaluator load | PASS | G2 assigned 200/200 and the evaluator run delivered 300/300. No unexpected failures, duplicate assignments or capacity violations. | Keep performance expectations tied to the measured local environment. |
| Final 15-minute SSE soak | PASS | [Sustained run](submission-sustained.json) delivered 300/300, served 103,207 requests and opened ten streams with 475 transport chunks. Zero unexpected failures, duplicate assignments, capacity violations or failed jobs. | Monitor SSE and queue behavior on the target host. |
| Required evaluator hooks | PASS | OpenAPI check and real browser/operation requests verify paths and envelopes. Bounded repeat and exact 100-rider provisioning have regression coverage. | Confirm on hosted assessment instance. |
| Mandatory OpenAPI | PASS | OpenAPI 3.0.3 validator passed, with assertions for actor, offer, order and SSE contracts. | Keep spec validation enabled in CI. |
| Assignment bonus — rate limiting | PASS | Redis-backed limits have tests for HTTP 429, expiry, Redis failure and five-second rider pings. | Verify the trusted-proxy configuration on the eventual host. |
| Optional frontend | PASS | 10/10 Vitest tests, TypeScript and production build passed. Browser verified SPA fallback and no Demo Lab entry in production. | Verify public browser behavior after deployment. |
| Production Compose and recovery | PASS | All 11 isolated checks passed, including outages, shutdown, persistence and backup/restore. | Configure DNS, HTTPS, alerting and off-host backups. |
| Architecture and contribution disclosure | PASS | ARCHITECTURE.md and AI_USAGE_LOG.md include implemented designs and author-confirmed AI attribution. | Author may add confirmed personal contributions. |
| Secret history scan | PASS | No matching keys or private paths in Git candidates and local refs/reflogs. See submission-secret-scan.json. | Maintain exclusions during release. |
| Dependency audit | PENDING | Frontend zero reported. Four high advisory entries remain in the Prisma CLI tree. Known affected CLI packages are absent from the tested application runtime. | Review CLI upgrade and container OS scan before public launch. |
| GitHub Actions execution | PASS | [Run 51775261701](https://github.com/Srishanth24/Tomato_live/actions/runs/51775261701) passed on commit `187f87484e5153fa0317f2c61d6b3c30ed558c03`, including Prisma migrations, OpenAPI, backend tests, frontend tests and build. | Review checks on subsequent revisions. |
| Public deployment and uptime through January 31, 2027 | PENDING | OPERATIONS_RUNBOOK.md documents local-only ports, TLS, probes, backups and escalation. No public endpoint exists in the verified evidence. | Provide host/domain, install TLS, enable independent monitoring and verify from outside the host. |

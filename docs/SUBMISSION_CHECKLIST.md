# Final submission checklist

**Target:** India AI Open Round 2, Software Engineer (Backend). Only checks exercised locally receive a local pass. Deployment and CI publication require separate authorization.

| Requirement | Status | Evidence | Remaining action |
| --- | --- | --- | --- |
| Clean-copy setup and documented commands | PASS | Clean submission copy installed both lockfiles and passed OpenAPI validation and the browser walkthrough without local environment files. | Repeat from a GitHub clone after the approved push. |
| M1 authentication and access | PASS | Both final suites passed customer login, synthetic role JWTs and operator-only admin provisioning. | Verify hosted HTTPS access when available. |
| M2 order state and idempotency | PASS | Browser verified unpaid acceptance rejection, delivery and cancellation. Both final suites verified a 50-request idempotency race. | Verify evaluator host lifecycle after deployment. |
| M3 Redis locations | PASS | Real browser pings and isolated paused-Redis recovery test passed. | Monitor real rider freshness and host clock drift after deployment. |
| M4 dispatch and G1 | PASS | Browser verified assignment, rejection and expiry. Recovery verified worker restart and lost queue state. The two-worker burst delivered 300/300 with zero assignment or capacity violations. | Monitor queue lag on the target host. |
| M5 tracking | PASS | Browser and production proxy verified live tracking. Targeted tests cover terminal privacy, ownership, expiry and disconnect. | Verify HTTPS SSE on the eventual endpoint. |
| M6 webhook | PASS | Browser verified signature, wrong amount, replay and acceptance gating. Recovery harness used the assessment secret. | Disable the assessment secret outside synthetic data. |
| M7 grounded support | PASS | Deterministic fallback verified against synthetic orders. Existing local protocol-provider tests cover owned facts and tool selection. | External provider success remains pending separately. |
| External LLM tool calls | PENDING | Configured provider returned HTTP 429 credit_balance_exhausted on a synthetic tool request. | Restore quota if external verification is required. |
| G2 and evaluator load | PASS | G2 assigned 200/200 and the evaluator run delivered 300/300. No unexpected failures, duplicate assignments or capacity violations. | Keep performance expectations tied to the measured local environment. |
| Final 15-minute SSE soak | PASS | [Sustained run](submission-sustained.json) delivered 300/300, served 103,207 requests and opened ten streams with 475 transport chunks. Zero unexpected failures, duplicate assignments, capacity violations or failed jobs. | Monitor SSE and queue behavior on the target host. |
| Required evaluator hooks | PASS | OpenAPI check and real browser/operation requests verify paths and envelopes. Bounded repeat and exact 100-rider provisioning have regression coverage. | Confirm on hosted assessment instance. |
| OpenAPI | PASS | OpenAPI 3.0.3 validator passed, with assertions for actor, offer, order and SSE contracts. | Keep spec validation enabled in CI. |
| Frontend tests and production bundle | PASS | 10/10 Vitest tests, TypeScript and production build passed. Browser verified SPA fallback and no Demo Lab entry in production. | Verify public browser behavior after deployment. |
| Production Compose and recovery | PASS | All 11 isolated checks passed, including outages, shutdown, persistence and backup/restore. | Configure DNS, HTTPS, alerting and off-host backups. |
| Architecture and contribution disclosure | PASS | ARCHITECTURE.md and AI_USAGE_LOG.md include implemented designs and author-confirmed AI attribution. | Author may add confirmed personal contributions. |
| Secret history scan | PASS | No matching keys or private paths in Git candidates and local refs/reflogs. See submission-secret-scan.json. | Maintain exclusions during release. |
| Dependency audit | PENDING | Frontend zero reported. Four high advisory entries remain in the Prisma CLI tree. Known affected CLI packages are absent from the tested application runtime. | Review CLI upgrade and container OS scan before public launch. |
| GitHub Actions execution | PENDING | Local workflow parsed and checked for both triggers, PostgreSQL and Redis and required checks. No remote execution for this revision. | Approve push and confirm the actual run. |
| Public deployment and uptime through January 31, 2027 | PENDING | OPERATIONS_RUNBOOK.md documents local-only ports, TLS, probes, backups and escalation. No public endpoint exists in the verified evidence. | Provide host/domain, install TLS, enable independent monitoring and verify from outside the host. |

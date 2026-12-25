# Final release review

The India AI Open Round 2 deadline supplied for this cleanup is December 27, 2026 at 11:59 PM IST. The verified application baseline is `3eaf99d0d46f1d7983bd675bc74ae4e00c8780f7`. [GitHub Actions run #3](https://github.com/Srishanth24/Tomato_live/actions/runs/51844805801) passed on that commit. The release cleanup is an unpushed working-tree change. Public hosting and TLS have separate verification gates.

## Sixteen findings

| Finding | Severity | Disposition | Files and verification | Remaining risk |
| --- | --- | --- | --- | --- |
| 1. A full fleet could exhaust the re-offer budget | High | Under the order lock, capacity waits persist a due time and leave round and rounds used unchanged. | [Dispatch service](../src/services/dispatchService.js), [full-fleet regression](../tests/integration/dispatchRounds.test.js) | A shortage can keep a paid order READY until availability changes or the owning restaurant cancels. |
| 2. Capacity can disappear after ranking | High | Available but untried candidates block round completion. The offer transaction rechecks capacity under the rider lock. | [Capacity helper](../src/repositories/riderCapacity.js), [real PostgreSQL lock-race test](../tests/integration/dispatchRounds.test.js) | A listing can age between Redis and PostgreSQL. The next due scan refreshes candidate ranking. |
| 3. Concurrent workers can race round completion | High | Compare the current round after taking the order lock. Count only actual completed rejection or expiry once and keep the original cooldown and explicit exhaustion. | [Dispatch tests](../tests/integration/dispatchRounds.test.js) cover multiple attempts, rejection, expiry, and single acceptance. | Old exhausted rows remain recorded and can be retried by an operator. |
| 4. Waiting time differs from solicitation exhaustion | Medium | Keep pending READY work visible. Defer a new elapsed-time alert until an operating threshold is agreed. | [Dispatch design](architecture.md#dispatch-and-assignment) and [operations](OPERATIONS_RUNBOOK.md) | A waiting-time alert is an operating task. The application never silently cancels a paid order. |
| 5. Customer timeline exposed an audit actor ID | Medium | Project only previous status, next status and timestamp. Preserve `changedBy` in PostgreSQL. | [Order service](../src/services/orderService.js), [customer privacy test](../tests/integration/customerPrivacy.test.js), [OpenAPI](../src/config/openapi.js) | The customer can see the legitimate assigned rider's public profile ID in owned details. |
| 6. Customer list and cancellation exposed bookkeeping | Medium | Allowlist the returned row and omit the idempotency key and internal dispatch fields. Retain the authenticated customer's own ID for list and cancellation compatibility. | [Order projections](../src/repositories/orderRepository.js), [order controller](../src/controllers/orderController.js), [privacy test](../tests/integration/customerPrivacy.test.js) | Restaurant and evaluator status behavior retains its existing response. |
| 7. Legacy registration disclosed existing email addresses | Medium | Route both ordinary registration paths to the same 202 acknowledgement. Retain the 201/409 distinction only in explicit assessment mode. | [Auth controller](../src/controllers/authController.js), [registration regression](../tests/integration/sessions.test.js) | Keep assessment mode isolated from real accounts. |
| 8. Registration timing and abuse needed review | Medium | Both paths share one rate-limit bucket. Signup hashes before the unique insert for new and duplicate emails. The browser uses `/auth/signup`. | [Auth service](../src/services/authService.js), [routing](../src/routes/index.js), [session tests](../tests/integration/sessions.test.js) | Database outcomes can still vary in timing. The verification covers responses and bucket sharing. |
| 9. Pre-READY discovery may add stale, unused work | Low | Defer speculative lookup. Offers and reservations start at READY, with current radius ranking and capacity. | [Design trade-off](architecture.md#dispatch-and-assignment), [preparation/READY test](../tests/integration/dispatchRounds.test.js) | No claimed speedup from predictive dispatch. |
| 10. Mixed query access obscured the locking boundary | Medium | Keep transactions in services and move shared projections and locked capacity queries into helpers that accept the appropriate transaction client. | [Order projections](../src/repositories/orderRepository.js), [capacity helper](../src/repositories/riderCapacity.js), [transaction suite](../tests/integration/transactions.test.js) | Direct Prisma orchestration stays where the transaction owns correctness. |
| 11. Offer creation and refund flows were hard to scan | Medium | Extract a single offer attempt, pending lookup, and payment-event/refund helpers. Review status, tracking and AI helpers without rearranging their transaction or security boundaries. | [Dispatch](../src/services/dispatchService.js), [payments](../src/services/paymentService.js), [payment tests](../tests/integration/paymentLifecycle.test.js) | These flows still require reasoning about races and retries. |
| 12. Long source lines and inconsistent formatting | Low | Normalize application code with Prettier. The three application lines over 200 characters are Swagger text, an SSE wire example and the support prompt. They retain their exact contents. | [Formatting config](../.prettierrc.json), `npm run format:check` | Check scope covers backend and frontend application sources. |
| 13. CI lacked a non-mutating formatting gate | Low | Add `format:check` before lint and preserve the existing pipeline steps. | [Package scripts](../package.json), [workflow](../.github/workflows/ci.yml) | The release workflow has no remote run for the unpushed changes. |
| 14. README and CI references were stale | Low | Shorten README and move operational details into maintained documentation. Cite the exact verified baseline and keep raw benchmarks. | [README](../README.md), [demo script](DEMO_SCRIPT.md) | Public demo recording and URL remain pending. |
| 15. AI rationale and evidence needed clearer boundaries | Medium | Explain intent and tool selection, owned data, evidence classification, constrained rendering and fallback. | [Support design](architecture.md#customer-support-and-delay-evidence), [tool tests](../tests/integration/support.test.js) | The author's earlier external manual test has no prompt-level trace. |
| 16. Prior green CI did not verify release changes | High | Separate previous CI from the release's local checks, compare the unchanged evaluator workload and hold publication for approval. | [Test report](TEST_REPORT.md), [performance report](PERFORMANCE_REPORT.md) | Public TLS, externally monitored availability and post-push CI still require separate checks. |

## Local verification

The final run passed **96 backend** and **10 frontend** tests with zero failures and zero skips. All six committed migrations deployed to disposable databases. Prisma validation and generation, lint, Prettier, OpenAPI validation, the frontend production build and the isolated production Docker browser walkthrough passed. The first backend run caught a customer list compatibility issue. The final projection retains the customer's own ID, and both the unchanged pagination test and the new audit privacy test passed. [Commands and test evidence](TEST_REPORT.md#final-release-verification).

The local evaluator delivered all **300 of 300** orders in 155.95 seconds with zero unassigned, exhausted or duplicate assignments, zero capacity violations, zero unexpected failures across 18,107 requests, and zero failed BullMQ jobs. The independent late-acceptance probe returned HTTP 409. The worker and API recorded 437 transaction retries. READY-to-assignment p50/p95/p99 was **777/1,172/1,229 ms**. The previous run was faster at **653/1,112/1,169 ms**. [Comparable results and raw data](PERFORMANCE_REPORT.md#final-release-evaluator-repeat).

## Rollout

The release changes add no database migration or dependency. All six existing migrations still apply on an empty database. Externally reported provider success remains attributed to the author's earlier manual test. No new live provider result is claimed.

For deployment after review, use the isolated assessment configuration in the README and apply the committed migrations through the production Compose migration service. Then verify external HTTPS, readiness, Swagger and an authenticated SSE stream through the final ingress. Enable external uptime checks and test the alert destination. [Production setup](../README.md#deployment-and-limitations) · [Operations runbook](OPERATIONS_RUNBOOK.md).

Review the exact pending diff before authorizing publication:

```sh
git status --short --branch
git diff --check
git diff --stat
git diff
```

After approving the release, stage the reviewed files and inspect the index before the commit and push:

```sh
git add -A
git diff --cached --name-only
git diff --cached --check
git commit -m "Fix dispatch retry budgeting and finalize the release"
git push origin main
```

Keep development data separate from the isolated assessment stack. [Deployment and monitoring instructions](OPERATIONS_RUNBOOK.md) · [Migration and recovery](PRODUCT_UPGRADE.md#release-and-rollback).

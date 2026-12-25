# AI usage log

This log records the project history visible in the development conversation and the phase-by-phase attribution supplied by the project author. Automated and assistant-run verification is distinguished from personal work.

| Phase | AI assistance reported by the author | Verification evidence |
| --- | --- | --- |
| Planning | ChatGPT assisted architecture and implementation planning. | Architecture review was reported. The identity and extent of the human reviewer are unconfirmed. |
| Foundation | Codex assisted Express, Prisma and authentication implementation. | Backend integration suite. |
| Dispatch | Codex assisted Redis, BullMQ, locking and concurrency implementation. | Race, capacity, worker recovery and simulator checks. |
| Payments | Codex assisted webhook implementation. | Signature, payment amount and replay checks. |
| AI support | Codex assisted server-side provider integration. | Protocol tests for owned tools, field validation and deterministic fallback. |
| Frontend | Codex assisted UI implementation and API integration. | Frontend tests and Playwright browser walkthrough. |
| Security | ChatGPT and Codex assisted review and remediation. | Source checks, staged/history scans and regression runs. |
| Deployment | AI assisted Docker and Nginx configuration. | Disposable Compose startup, recovery and browser checks. |

## Human decisions and attribution

The author supplied the assignment objectives, technology constraints, required evaluator contracts and release boundaries. The author approved remediation and the final submission push, supplied the attribution table above, and reported seeing Demo Lab in their local UI. Code authorship and personally executed verification are recorded only when the author identifies the specific work.

The author was asked to confirm personally written, designed, reviewed, tested or verified work and AI usage outside the visible Codex conversation. The reply confirmed the phase-level AI tools and verification evidence above. Specific human-written files, personally executed checks beyond the observed Demo Lab report, and other unlisted AI use remain unconfirmed. Add those details only with the author's confirmation.

## Automated evidence

Codex made or proposed implementation, tests and documentation changes, ran local commands and verified the completed GitHub Actions run. Node test assertions, Vitest, OpenAPI validation, Playwright, Docker health checks, benchmark reports and GitHub Actions provide automated evidence. The [test report](docs/TEST_REPORT.md) and [submission checklist](docs/SUBMISSION_CHECKLIST.md) contain the results. The project author's separately reported external provider test is recorded as manual testing, with tool calls and answers unconfirmed. [AI support test evidence](docs/TEST_REPORT.md#ai-support-verification).

## Product upgrade

The author supplied the Phase 0–15 requirements, the compatibility priorities and the local-only release boundary. Codex implemented and locally reviewed the product upgrade, added regression tests and ran the verification commands. The earlier report of manual external-provider success remains attributed to the author. No additional personal verification of this upgrade is recorded. [Upgrade scope and evidence](docs/PRODUCT_UPGRADE.md).

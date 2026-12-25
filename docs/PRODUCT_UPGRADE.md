# Product upgrade checkpoints

The [final release review](FINAL_RELEASE.md) supersedes the registration and dispatch limitations recorded for this upgrade checkpoint.

The clean starting revision is `72e4d19`. GitHub Actions run `51776999719` passed 68 backend and 10 frontend tests on that revision. The earlier local submission evidence records 11 recovery checks and the 100-rider, 300-order run. Those results apply to the baseline.

The original assessment requires the existing JWT, order, signed payment, rider location and offer, SSE, support, evaluator and OpenAPI contracts. The public-hosting work is separate. The upgrade retains the Node.js API, Prisma/PostgreSQL, Redis/BullMQ and existing React application.

| Checkpoint | Source findings and implementation plan | Compatibility gate |
| --- | --- | --- |
| 1. Ordering | Current checkout accepts a caller-provided total. Add catalog and price snapshots, compute money with Decimal, and keep legacy checkout gated by assessment configuration. | Exact legacy order response and idempotency tests, plus concurrent menu checkout and price-history tests. |
| 2. Workspaces | Ordinary restaurant and rider screens rely on pasted IDs. Add scoped profile, queues and provisioning with explicit role checks. | Preserve customer JWTs and evaluator actor envelopes. Keep restaurant state transitions available. |
| 3. Dispatch and preparation | The unique order/rider pair excludes a rider forever. Introduce persisted round state and exhaustion, preserving the locked capacity path. Preparation estimates may inform ETA before READY. | Existing offer payload and 30-second deadline, no offer before READY, bounded retries and worker races. |
| 4. Payments | Payment failure is ignored and cancellation requires manual review. Record mock refund outcomes and extend the event state machine. | Existing signed success payload, replay and payment gating. |
| 5. Tracking | Per-client location handling rereads order state. Coalesce by order and event without retaining stale terminal coordinates. | Compare snapshot reads and prove authorization, delayed-event privacy and reconnect behavior. |
| 6–9. Engineering, sessions, support and tooling | Capacity queries are repeated, evaluator provisioning sits in the controller, logging is inconsistent, sessions lack rotation and the support renderer is narrowly scoped. Separate changes and exercise each security boundary. Keep backend ES modules. | Retain bearer JWT usage, provider fallback, isolated data and behavior under concurrency. |
| 10–15. Integration and release verification | Wire product flows into the existing UI, update evidence, verify migrations and rerun the applicable deployment and workload checks locally. | Preserve Demo Lab, all original tests and assessment endpoints. Track any deferred or unmeasured behavior explicitly. |

Migration risks include backfilling dispatch round identity without losing offer history, retaining legacy payment event identity, and deploying schema before code. Catalog rows and price snapshots are additive and existing orders may have no line items. Apply migrations to a disposable database upgraded from the prior schema and to an empty database. Keep constraints and indexes consistent with concurrent writes. Roll forward with a reviewed migration if a schema correction is needed.

## Backend JavaScript and TypeScript

Keep the tested JavaScript ES-module runtime for the assessment. Use ESLint on backend JavaScript and the existing TypeScript frontend. A later migration can add JSDoc to transaction inputs and public DTOs, enable `checkJs` incrementally by module, then convert leaf modules such as validators and formatters. Convert Prisma transaction orchestration and entry points after the API, worker and image startup checks run unchanged. The frontend retains its existing TypeScript build.

## Findings and scope

| Finding | Implemented change | Remaining boundary |
| --- | --- | --- |
| 1. Client-controlled pricing | Catalog CRUD, Decimal checkout, price snapshots and atomic idempotent insert | Total-only checkout still exists on the explicitly isolated assessment instance. |
| 2. Role onboarding and internal IDs | Authenticated self-profile, operator approval, owned kitchen and delivery queues | Approval is operator provisioning. Public applications and external identity verification remain outside scope. |
| 3. Dispatch stalls after rejection | Persisted bounded rounds, cooldown, operational reason and controlled retry | Operators handle the business decision when a paid order stays unassigned after exhaustion. |
| 4. Preparation estimate | Estimated readiness on ACCEPTED, adjustment by owner, pre-pickup ETA | No premature offer, capacity reservation or candidate precomputation. |
| 5. Failed payment and refunds | Logged failure events, protected capture state and signed mock refund lifecycle | A mock outcome records a simulation. It does not transfer money. |
| 6. SSE query amplification | One shared authoritative ping read per order/update group per API process | Redis has no event replay. A reconnect takes a fresh snapshot. |
| 7. Duplicated capacity logic | Shared capacity predicates and read-only eligibility helper | The authoritative count still runs after the rider lock. |
| 8. Data access and large functions | Evaluator orchestration moved to a service. Acceptance transaction and provider tool context have separate functions. | Services retain direct Prisma orchestration where the transaction boundary is important. |
| 9. Logging | Pino, structured request completion, queue and retry logs and secret redaction | Debug logging is opt-in. Raw database, provider and HTTP payloads are omitted. |
| 10. Refresh rotation and logout | Hashed cookies, absolute expiry, family revocation, logout-all and cleanup | Existing access JWTs expire independently. |
| 11. Email enumeration | Generic browser signup and comparable bcrypt work on login | The legacy registration endpoint retains its distinct duplicate status for clients using that contract. |
| 12. Limited AI support | Owned assignment, freshness, payment and mock refund facts and model-controlled template tone | Local tool evidence exists. The author's earlier manual external result has no captured trace for this revision. |
| 13. Lint and formatting | ESLint, Prettier and CI commands, with TypeScript frontend retained | Full backend TypeScript conversion is deferred. |
| 14. Frontend workflow gaps | Checkout, kitchen, rider and admin features use persisted data | Operating browser geolocation requires permission, and production deployments need a secure origin. |
| 15. Presentation and release evidence | Updated architecture, walkthrough, demo script and startup/migration instructions | Public hosting, TLS and new remote CI evidence require a separately approved release. |

See the [test report](TEST_REPORT.md) and [performance evidence](PERFORMANCE_REPORT.md) for the scope of verification.

## Release and rollback

Use `node scripts/verify-upgrade-migration.js` with a local maintenance URL to rehearse the previous-schema upgrade in a disposable database. The drill applies the two baseline migrations, seeds an old order, offer and payment event, then applies the four product migrations. Existing offers enter round one, old payment event IDs remain valid and historical paid cancellations receive mock refund requests. Existing legacy orders keep their original total and have no invented menu line items.

Take an encrypted PostgreSQL backup and test restoring it to a separate database before deployment. Stop the existing API and dispatch worker briefly during the schema upgrade because the offer unique key changes from `(orderId, riderId)` to `(orderId, riderId, round)`. Keep PostgreSQL and Redis volumes in place. For Compose, use the following commands from the approved source revision with the private production environment already configured.

```sh
docker compose --env-file .env.production -f compose.production.yml config --quiet
docker compose --env-file .env.production -f compose.production.yml stop api worker
docker compose --env-file .env.production -f compose.production.yml up -d --build --wait
docker compose --env-file .env.production -f compose.production.yml logs --tail 80 migrate api worker
curl --fail http://127.0.0.1:8080/health/ready
```

Compose runs `prisma migrate deploy` before the API and worker. If migration fails, inspect the migration state before restarting either writer. Prefer a transactional fix-forward migration. Reverting an image alone after the upgrade is unsafe once offers span rounds or supported payment events accumulate. Restoring the pre-upgrade backup to a separate database requires reconciliation of writes after the backup before traffic can switch. See the [operations runbook](OPERATIONS_RUNBOOK.md).

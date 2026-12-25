# Remaining limitations after approved remediation

The upgrade integrates the frontend in production Nginx and retains the TLS, monitoring and recovery plan through January 31, 2027. A public URL, certificate, external alerts and measured uptime are pending. The prior submission passed GitHub Actions on `72e4d19`. The product changes have local evidence and await review. [Baseline CI run](https://github.com/Srishanth24/Tomato_live/actions/runs/51776999719).

- The project author reports successful manual external LLM testing after an earlier automated HTTP 429 `credit_balance_exhausted`. No response or trace is available to confirm external tool calls or grounded answers to the two assessment questions. Local protocol tests cover tool invocation, ownership and fallback. [AI support test evidence](TEST_REPORT.md#ai-support-verification).
- Four High package entries remain in the Prisma CLI build/migration dependency tree. The latest published compatible 6.x release checked was 6.19.3. Known affected packages are absent from the tested runtime image. A general OS/container CVE scan has not been performed.
- OpenAPI has improved order, health, pagination and error contracts, but exhaustive schemas for every complex response and automated full contract comparison remain incomplete.
- Basic protected process metrics and worker reconciliation health exist. External alerts, a complete worker/Redis resource time series, stalled-job event accounting and continuous backlog collection remain incomplete.
- The backup/restore drill restored a small isolated fixture. It does not establish production recovery-time objectives. Destructive schema rollback has not been tested.
- Redis and PostgreSQL have no distributed atomic transaction. Rider freshness is read from Redis and its age is checked again after the PostgreSQL capacity lock. PostgreSQL remains authoritative for availability, assignment and capacity.
- Already accepted Redis commands generally cannot be cancelled. The location-write Lua deadline prevents obsolete delayed coordinates from being stored. Other in-flight operations rely on idempotency and database authority.
- Redis Pub/Sub has no durable replay. Reconnecting SSE clients receive a new snapshot. Slow clients are disconnected after configured bounds. User/order connection limits apply per API process.
- Delivered and cancelled orders retain historical rider identity but no longer expose live rider coordinates through details or tracking snapshots.
- ETA uses straight-line distance, configured speed and any recorded preparation estimate. Before assignment, the estimate omits rider travel to the restaurant. CUSTOMER_UNAVAILABLE has no persisted evidence and returns UNKNOWN.
- Checkout waits for a signed mock payment event. Refunds are simulated records, and a signed event is required to record a mock outcome. No financial processor moves money.
- Queue retention eviction follows BullMQ job completion or failure. The due-order repair scan is bounded and may take several passes for a large backlog.
- Logout and reuse detection revoke refresh sessions. Previously issued bearer access tokens remain valid until expiry. The legacy `/api/auth/register` response still distinguishes duplicate emails by status. Browser `/api/auth/signup` returns the same acknowledgement for both cases and creates no duplicate account.
- Restaurant and rider onboarding is operator-approved provisioning. There is no public application queue or automated identity verification.
- The full per-endpoint negative-case cross-product and hard-kill interleavings for every active database transaction remain unverified.
- Dispatch ranks eligible riders per order by distance. Route batching and surge-aware assignment are outside the implemented feature set.
- Local performance workloads share host hardware. Header latency is measured separately from response-body completion, and SSE chunk count is not event count.
- Public TLS, production ingress and live cloud deployment remain unverified.
- The pre-push submission scan covered Git candidates and all three commits available at the time in local refs and reflogs. The subsequent staged scan also found no matches for configured private values and common key formats. Credential formats outside those checks remain possible.

See FINAL_AUDIT.md for per-finding status and the other reports for actual evidence. No complete production-readiness claim follows from local test success.

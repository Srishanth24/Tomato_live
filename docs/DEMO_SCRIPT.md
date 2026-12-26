# Two-minute interactive demo

## Prepare the isolated instance

For a disposable test, run the [README browser smoke](../README.md#start-here-for-assessment). It creates and removes its own database, Redis and application stack.

For a human walkthrough, copy `.env.production.example` to an ignored `.env.assessment`, replace the database and Redis passwords and generate a private JWT secret. Set `ASSESSMENT_MODE=true`, `ENABLE_EVAL_ACTORS=true`, `ENABLE_INTERACTIVE_DEMO=true` and the assessment payment webhook value documented in the [README evaluator hooks](../README.md#exact-evaluator-hooks). Keep an isolated PostgreSQL database, Redis namespace and Compose project for this instance. If another instance is using the example subnet, set a different `APP_SUBNET`, matching `PROXY_IP` and `TRUST_PROXY`, and a free `HTTP_PORT`.

```sh
docker compose --env-file .env.assessment -f compose.production.yml -p tomato-assessment config --quiet
docker compose --env-file .env.assessment -f compose.production.yml -p tomato-assessment up -d --build --wait
```

Open [the local landing page](http://localhost:8080/) using the configured HTTP port. Everything below runs in the browser. The original evaluator actor endpoint remains available separately and shares the provisioning IP rate limit.

For Vite development against an isolated API, set the same three flags in the backend environment and restart the API after changing them. Vite proxies `/api` to `http://127.0.0.1:5000` by default. Once the updated API is running, `GET /api/demo` reports `enabled: false` when the demo is disabled. A 404 from that capability URL usually means Vite is reaching an older API build or a different service.

## Recording outline

| Time | Show | Narration |
| --- | --- | --- |
| 0:00–0:15 | Choose **Launch Interactive Demo**, then **Start demo session**. | Provisioning creates a synthetic customer, kitchen, two riders and actual menu records. |
| 0:15–0:45 | Add a menu item, place the order and choose **Retry with the same idempotency key**. Compare the returned IDs. Under Restaurant, try unpaid acceptance. Return to Customer, pay and replay the mock payment. | Checkout retry returns the same order. The payment gate rejects the unpaid transition. Mock payment uses the stored total and the shared event replay check. |
| 0:45–1:10 | Accept with the displayed preparation estimate, mark food ready, switch to Rider, and start simulated pings. Accept before the countdown ends. | READY writes an outbox event. The worker finds the session rider and issues a real timed offer. |
| 1:10–1:30 | Confirm pickup, use **Simulate movement**, and switch to **Live Tracking**. | Five-second pings send the labelled points along the synthetic route. The customer sees location and ETA over SSE. |
| 1:25–1:45 | Under support, ask “Where is my order?” and “Why is my order late?” | The provider-assisted or fallback label comes from the response. The answer may say that a delay cannot be established. |
| 1:45–2:15 | Return to Rider, confirm delivery and open **Engineering**. | The inspector shows observed API status, sanitized response fields and SSE events. The timeline reflects the completed backend order. |

End the session or use **Start new demo** in Overview to clear the tab’s actor context. Provisioning uses the same IP rate limit as the evaluator actor endpoint. Ordinary guided sessions allow one order. A capacity session allows at most two and starts each rider with one slot. This walkthrough requires no administrator login. Synthetic records remain in the assessment database until the operator recycles it.

## Independent feature probes

- **Authorization and state.** In Overview, open Authentication and check the three roles and the rejected cross-role request. In Restaurant, try skipping PLACED directly to READY.
- **Nearest rider and expiry.** Select either feature, place and pay for an order, then start both riders’ pings before marking it READY. Rider 1 starts closer to the kitchen. The expiry run leaves the first offer untouched until its real server deadline, tries late acceptance and observes Rider 2’s replacement offer.
- **Concurrent acceptance.** In the Concurrency feature, submit the two genuine requests for the same offer. Read the committed assignment and the idempotent replay in the inspector.
- **Capacity.** Start a new capacity session. Leave Rider 2’s pings off. Accept the first offer with Rider 1, then use **Try a second order at capacity**. The panel shows the real order and offer reads. Deliver the first order so the worker can offer the second one.
- **Location.** Select Rider locations and start or stop synthetic pings. The panel shows the backend timestamp and age of the last acknowledged point. Wait the normal freshness window to observe staleness. The availability controls can take Rider 1 offline explicitly.
- **Rate limits.** Run the Engineering probe. It uses an authenticated synthetic-only route with an independent per-customer bucket. Two requests are allowed per minute. The third returns 429 without spending the checkout, support, location or actor provisioning limits.

The landing food image was made with built-in ImageGen. [Saved food image](../frontend/public/images/tomato-masala.jpg).

> Original photorealistic editorial food photograph for Tomato Live landing page, wide landscape 3:2 image. Overhead near-45 degree close framing on rust-red tomato masala rice with grilled paneer, fresh cilantro, sliced lime and roasted cherry tomatoes in a simple cream takeaway tray on a warm terracotta table, a folded unbranded napkin. Late afternoon side light with soft shadows, natural textures, premium independent Hyderabad restaurant feel. Dish fills frame with breathing room at edges for responsive crops. No text, hands, signage, branding, or collage.

For the ordinary-product walkthrough, sign in as an operator created through the CLI and provision synthetic restaurant and rider profiles in Operations. Publish a menu item as the restaurant. Sign in as a customer, check out from the menu, then use the isolated signed webhook to record mock payment. The kitchen and rider queues find their owned work without pasted IDs.

## Operator account

Run the command from the source checkout with operator access to the intended database. Enter a private password of 16–72 bytes. Use the browser's ordinary signup for customers. Admins can provision restaurant and rider accounts from Operations.

```powershell
Read-Host -MaskInput 'New admin password' | npm run --silent admin:create -- ops@example.test
```

On Bash:

```bash
read -rs -p 'New admin password: ' admin_password
printf '%s' "$admin_password" | npm run --silent admin:create -- ops@example.test
unset admin_password
```

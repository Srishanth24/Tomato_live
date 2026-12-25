# Two-minute local demo

Prepare the disposable synthetic environment using the [README walkthrough](../README.md#start-here-for-assessment). For an interactive recording, use the [Demo Lab setup](../README.md#demo-workflow) and keep actor tokens, credentials and local configuration out of the recording.

| Time | Show | Narration |
| --- | --- | --- |
| 0:00–0:15 | Open the dashboard and select Demo Lab. Provision one set of actors in the isolated environment. | The same API serves ordinary ordering and the isolated assessment compatibility flow. |
| 0:15–0:40 | In the customer panel, create one synthetic order. In the restaurant panel, show that the unpaid order cannot be accepted. Run the displayed signed payment command. | The signature uses the raw request body. Status remains PLACED until the restaurant accepts. |
| 0:40–1:05 | Accept the order, then mark it READY. Start location pings in the Rider panel and accept the offer. | READY writes an outbox event. The worker ranks nearby fresh riders, and an order and rider lock protect assignment and capacity. |
| 1:05–1:30 | Show the customer tracking panel updating. Confirm pickup and delivery in the Restaurant panel. | Redis distributes live updates. Each API shares a checked snapshot across subscribers for the same order. Delivery clears live location and ETA. |
| 1:30–1:45 | Ask “Where is my order?” or “Why is my order late?” | The displayed route uses owned data through the configured provider or deterministic fallback. |
| 1:45–2:00 | Open Swagger and briefly show the catalog and operational paths. | Ordinary customers choose menu quantities. The server snapshots prices. The public deployment verification is pending. |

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

# GitHub Webhook Setup Guide

## 1. Creating a GitHub Webhook

1. Open your GitHub repository (or organization) → **Settings** → **Webhooks** → **Add webhook**.
2. Configure:
   - **Payload URL**: `https://<your-api-domain>/api/v1/webhooks/github`
   - **Content type**: `application/json`
   - **Secret**: A strong random secret matching `GITHUB_WEBHOOK_SECRET`.
   - **SSL verification**: Enable SSL verification in production.
3. Under **Which events would you like to trigger this webhook?**, select **Let me select individual events** and choose:
   - `Pushes` (`push`)
   - `Pull requests` (`pull_request`)
   - `Pull request reviews` (`pull_request_review`)
   - `Repositories` (`repository`)

---

## 2. Payload URL Configuration

| Environment | Payload URL |
|---|---|
| Local (via tunnel) | `https://<ngrok-or-smee-url>/api/v1/webhooks/github` |
| Staging / Production | `https://<api-domain>/api/v1/webhooks/github` |

---

## 3. Secret Configuration

Set `GITHUB_WEBHOOK_SECRET` in `.env` to the exact secret configured in GitHub:
```env
GITHUB_WEBHOOK_SECRET=your-high-entropy-webhook-secret
```

---

## 4. Supported Webhook Events

| Event | Handled Actions / Behavior |
|---|---|
| `ping` | Acknowledged immediately (`COMPLETED`) |
| `push` | Extracts commit references, updates repository activity timestamps |
| `pull_request` | `opened`, `edited`, `synchronize`, `reopened`, `closed` (distinguishes `MERGED` vs `CLOSED`) |
| `pull_request_review` | `submitted`, `edited`, `dismissed` |
| `repository` | Lifecycle updates (`archived`, `unarchived`, metadata & sync eligibility) |

Unsupported events are recorded as `IGNORED` without failing the request.

---

## 5. Signature Verification

DevPulse verifies every incoming webhook using the `X-Hub-Signature-256` header (`sha256=<hex>`) against the **raw request body** using `crypto.timingSafeEqual` (`GitHubWebhooks`). Requests with missing or invalid signatures are rejected with `401 Unauthorized`.

---

## 6. Local Webhook Testing

1. Start a tunnel to your local API (`port 3001`):
   ```bash
   ngrok http 3001
   ```
2. Set the ngrok HTTPS URL + `/api/v1/webhooks/github` as your GitHub webhook Payload URL.
3. Alternatively, send a signed test request locally using `curl` with an HMAC-SHA256 signature computed from `GITHUB_WEBHOOK_SECRET` and a unique `X-GitHub-Delivery` UUID.

---

## 7. Delivery Inspection & Troubleshooting

- **Inspect Delivery**: `GET /api/v1/webhooks/deliveries/:id` — returns `status` (`RECEIVED`, `QUEUED`, `PROCESSING`, `COMPLETED`, `FAILED`, `IGNORED`), `attemptCount`, `error`, and `correlationId`.
- **Reprocess Failed Delivery**: `POST /api/v1/webhooks/deliveries/:id/reprocess` — safely re-enqueues a `FAILED` delivery.
- **Recover Unqueued Deliveries**: `POST /api/v1/webhooks/deliveries/recover` — sweeps `RECEIVED` deliveries that were persisted during a Redis outage and enqueues them.

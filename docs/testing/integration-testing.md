# Integration Testing Guide

## Isolated Test Infrastructure

DevPulse uses isolated PostgreSQL (`5433`) and Redis (`6380`) containers defined in `docker-compose.test.yml` so tests never touch development data.

### Start Test Services
```bash
docker compose -f docker-compose.test.yml up -d
```

### Stop & Clean Up Test Services
```bash
docker compose -f docker-compose.test.yml down -v
```

### Environment Configuration
Copy `.env.test.example` to `.env.test` (dummy GitHub credentials only — live GitHub credentials are never required):
```bash
cp .env.test.example .env.test
```

## Running Tests

### API Unit & Integration Tests
```bash
pnpm --filter @devpulse/api test
```
Covers:
- Global error handling, health checks, JWT auth, token encryption & leak prevention
- Repository synchronization (`repository-sync.spec.ts`, `repository-sync.integration.spec.ts`)
- Commit & Pull Request persistence (`commit-pr-sync.integration.spec.ts`)
- Webhook signature validation & delivery lifecycle (`webhooks.spec.ts`)
- Commit, PR & Review metrics (`commit-metrics.spec.ts`, `pr-metrics.spec.ts`, `review-metrics.spec.ts`)
- Analytics, historical snapshots, BullMQ background jobs, UTC boundaries, query validation, security & E2E pipeline (`analytics.spec.ts`, `snapshot.spec.ts`, `analytics-queue.spec.ts`, `background-jobs.integration.spec.ts`, `e2e-pipeline.integration.spec.ts`, `utc-period.spec.ts`, `analytics-query.spec.ts`, `analytics-security.spec.ts`)

### Worker Tests
```bash
pnpm --filter @devpulse/worker test
```
Covers:
- GitHub sync processor, webhook event handlers (`push`, `pull_request`, `pull_request_review`, `repository`), BullMQ queues, retries, and graceful shutdown.

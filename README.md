# Webhook Delivery Service

Receives events through an HTTP API and delivers them to every subscribed webhook endpoint.

PostgreSQL is the source of truth and Redis only transports work. `POST /events` stores the event and
its deliveries in a single transaction and never talks to Redis (transactional outbox).

## Running

Requires Docker with Compose.

```bash
cp .env.example .env
```

Set `SECRET_ENCRYPTION_KEY` in `.env` to the output of `openssl rand -base64 32`, then start
everything:

```bash
docker compose up --build
```

The API listens on `http://localhost:3000`.

## Trying it

Start a receiver on your machine:

```bash
node -e "require('http').createServer((q, s) => { q.pipe(process.stdout); s.end() }).listen(4000)"
```

Register it as an endpoint. The signing `secret` is returned only in this response:

```bash
curl -X POST localhost:3000/endpoints -H 'content-type: application/json' \
  -d '{"url":"http://host.docker.internal:4000","event_types":["order.created"]}'
```

Send an event, then use the returned `id` to follow its deliveries:

```bash
curl -X POST localhost:3000/events -H 'content-type: application/json' \
  -d '{"type":"order.created","payload":{"order_id":42}}'

curl localhost:3000/events/<id>
```

## Development

Requires Node.js 24.9 or later, plus PostgreSQL and Redis reachable at the URLs in `.env`. The tests
use the database in `TEST_DATABASE_URL`, which must already exist and is cleared on every run.

```bash
npm ci
npm run db:migrate
npm run build
npm run start:api
npm run start:worker
```

```bash
npm run lint
npm run typecheck
npm test
```

## Status

Work in progress. Retries, idempotency, API keys, request signing and SSRF protection are not
implemented yet, so do not expose this service to untrusted networks.

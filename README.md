# Webhook Delivery Service

Receives events through an HTTP API and delivers them to every subscribed webhook endpoint. When an
endpoint fails, the delivery is retried with backoff without losing the event or holding back
deliveries to other endpoints.

Built with TypeScript, NestJS, PostgreSQL (Drizzle ORM), BullMQ and Redis.

## How it works

```mermaid
flowchart LR
    client([Client]) -->|POST /events| api[API]
    api -->|event + deliveries<br/>one transaction| db[(PostgreSQL)]

    subgraph worker [Worker]
        publisher[Publisher]
        consumer[Consumer]
    end

    db -->|claims due deliveries<br/>SKIP LOCKED| publisher
    publisher -->|delivery id| queue[(Redis / BullMQ)]
    queue --> consumer
    consumer -->|signed POST| endpoint([Endpoint])
    consumer -->|attempt + next status| db
```

1. `POST /events` stores the event and one `pending` delivery per active, subscribed endpoint in a
   single transaction, then answers `202`. It never talks to Redis.
2. The publisher claims due deliveries, marks them `processing` with a lock expiry and enqueues them.
3. The consumer registers the attempt, signs and sends the request, then records the result.
4. The delivery becomes `succeeded`, `failed`, or `pending` again with a later `next_attempt_at`.

## Running

Requires Docker with Compose.

1. Create the configuration file:

   ```bash
   cp .env.example .env
   ```

2. Generate an API key. Keep the printed key: only its hash is stored.

   ```bash
   API_KEY=$(openssl rand -hex 32)
   echo "API key: $API_KEY"
   printf %s "$API_KEY" | openssl dgst -sha256 -r | cut -d' ' -f1
   ```

3. In `.env`, set `API_KEY_HASH` to the hash printed above and `SECRET_ENCRYPTION_KEY` to the output
   of `openssl rand -base64 32`. To try the service against a receiver on your own machine, also set
   `ALLOW_LOCAL_ENDPOINTS=true`. Link-local and cloud metadata addresses stay blocked even then.

4. Start everything. Migrations run before the API and the worker:

   ```bash
   docker compose up --build
   ```

The API listens on `http://localhost:3000`.

### Trying it

Start a receiver in another terminal:

```bash
node -e "require('http').createServer((q, s) => { console.log(q.headers); q.pipe(process.stdout); s.end() }).listen(4000)"
```

In the terminal where `API_KEY` is set, register the receiver. The signing `secret` is returned only
in this response:

```bash
curl -X POST localhost:3000/endpoints \
  -H "Authorization: Bearer $API_KEY" -H 'Content-Type: application/json' \
  -d '{"url":"http://host.docker.internal:4000","event_types":["order.created"]}'
```

Send an event, then use the returned `id` to follow its deliveries:

```bash
curl -X POST localhost:3000/events \
  -H "Authorization: Bearer $API_KEY" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: order-42' \
  -d '{"type":"order.created","payload":{"order_id":42}}'

curl -H "Authorization: Bearer $API_KEY" localhost:3000/events/<id>
```

## API

Every route except `/health` requires `Authorization: Bearer <API key>`.

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/endpoints` | Registers an endpoint and returns its `secret` once |
| `GET` | `/endpoints` | Lists endpoints, without the `secret` |
| `PATCH` | `/endpoints/:id` | Changes `url`, `event_types` or `is_active` |
| `POST` | `/events` | Accepts an event and answers `202` |
| `GET` | `/events/:id` | Shows an event and the state of its deliveries |
| `GET` | `/deliveries?status=failed` | Lists deliveries by status; accepts `limit` and `cursor` |
| `POST` | `/deliveries/:id/retry` | Restarts a failed delivery |
| `GET` | `/metrics` | Reports queue, latency and failure metrics in the Prometheus text format |
| `GET` | `/health` | Reports PostgreSQL and Redis; `503` only when PostgreSQL is down |

`POST /events` accepts an `Idempotency-Key` header. Repeating a key with the same request body returns
the original event; reusing it with a different body returns `409`. Bodies are compared byte by byte.

Event types match exactly. There are no wildcards.

Limits: request bodies up to 100 kB of JSON, payloads up to 100 levels of nesting, event types up to 255
characters, and URLs up to 2048 characters, without a user name or password.

## Metrics

`GET /metrics` can be scraped by Prometheus, with the API key as the bearer token.

| Metric | Meaning |
| --- | --- |
| `webhook_deliveries{status}` | Deliveries that are `pending`, `processing` or `failed` now |
| `webhook_oldest_due_delivery_age_seconds` | How far behind the worker is |
| `webhook_recent_attempts{result}` | `succeeded` (`2xx`), `rejected` (another status), `unreachable` (no response) or `unfinished` |
| `webhook_recent_attempt_duration_seconds{percentile}` | How long endpoints take to answer |
| `webhook_recent_first_attempt_delay_seconds{percentile}` | How long events wait for their first attempt |

The `recent` metrics cover the last five minutes (`METRICS_WINDOW_MS`).

## Receiving webhooks

```http
POST /your-path
Content-Type: application/json
Webhook-Id: 57d26553-aad6-435a-be2b-c72713729b0e
Webhook-Timestamp: 1766685600
Webhook-Signature: v1=<hex HMAC-SHA256>

{"id":"57d26553-…","type":"order.created","created_at":"2026-12-25T18:00:00.000Z","data":{"order_id":42}}
```

To verify a request, compute the HMAC-SHA256 of `<Webhook-Id>.<Webhook-Timestamp>.<raw body>` with the
full `secret` (including `whsec_`) as the key, and compare it in constant time. Use the raw body bytes,
not re-serialized JSON, and reject old timestamps.

```js
const { createHmac, timingSafeEqual } = require('node:crypto')

function isValid(secret, headers, rawBody) {
  const expected = createHmac('sha256', secret)
    .update(`${headers['webhook-id']}.${headers['webhook-timestamp']}.`)
    .update(rawBody)
    .digest()
  const received = Buffer.from(headers['webhook-signature'].replace('v1=', ''), 'hex')

  return received.length === expected.length && timingSafeEqual(received, expected)
}
```

Delivery is at least once and unordered. `Webhook-Id` is the event id and stays the same across
attempts, so use it to ignore duplicates.

| Response | Result |
| --- | --- |
| `2xx` | Succeeded |
| Network error, timeout (10 s), `408`, `429`, `5xx` | Retried after about 10 s, 30 s, 2 min, 10 min and 1 h |
| Anything else, including redirects | Failed permanently |

## Design decisions

- **Transactional outbox.** The `deliveries` table is the outbox. An event can never be stored without
  its deliveries, and losing Redis only delays them.
- **Claiming with `FOR UPDATE SKIP LOCKED`.** Several workers can publish at once without claiming the
  same delivery or waiting for each other.
- **The publisher marks deliveries as `processing`.** If the consumer did it, a delivery waiting in the
  queue would still be `pending` and would be enqueued again on the next cycle.
- **One scheduler.** `next_attempt_at` in PostgreSQL decides every retry. BullMQ retries and stalled job
  recovery are off.
- **Bounded queue.** The publisher only claims what fits in the queue, so locks do not expire while
  deliveries wait, and nothing is claimed while Redis is down.
- **Limit per endpoint.** At most `ENDPOINT_CONCURRENCY` deliveries (3 by default) are in progress for one
  endpoint, so a slow one cannot occupy the whole worker. The rest wait in PostgreSQL. Each finished
  delivery wakes the publisher, so a fast endpoint does not wait for the next polling cycle.
- **Metrics from PostgreSQL.** The API and the worker need no shared counters, and a restart loses nothing.
  Rates cover a recent window, so reading them does not get slower as the history grows.
- **Lock expiry.** If a worker dies, its deliveries return to `pending` when `locked_until` passes. If it
  was only slow, its late success still counts, but a late failure cannot override a newer attempt.
- **Attempts are counted before sending.** A delivery that keeps crashing the worker still stops at the
  attempt limit. An attempt without a `duration_ms` was interrupted or is in progress.
- **Secrets.** Endpoint secrets are encrypted with AES-256-GCM because signing needs the original value.
  The API key is only compared, so its SHA-256 hash is enough.
- **SSRF protection at connection time.** The address is checked when the socket connects, not only at
  registration, so a DNS change cannot redirect a delivery to a private network.
- **Larger thread pool in the image.** Node.js resolves host names in a small thread pool, where two slow
  DNS servers would block every delivery. The image sets `UV_THREADPOOL_SIZE=64` to prevent it.
- **Payloads are opaque.** The default NestJS validation silently removes keys such as `constructor`. This
  service turns that off, because it only stores and forwards payloads and never merges them.

## Load test

Measured on a MacBook with an Apple M4 (10 cores, 16 GB), on battery, with Docker on OrbStack and the
default settings. The endpoints answer after 20 ms. Each value is the median of three runs, with the range
in parentheses.

| Scenario | Result |
| --- | --- |
| `POST /events` with 50 connections | 3,311 events/s (2,488–3,741), p95 of 29 ms |
| 10,000 waiting deliveries, 1 worker | 387 deliveries/s (341–391) |
| 10,000 waiting deliveries, 2 workers | 737 deliveries/s (584–756) |
| 10,000 waiting deliveries, 3 workers | 1,044 deliveries/s (687–1,049) |

No delivery was lost or duplicated. With 10 concurrent sends of 20 ms, one worker could reach at most 500
deliveries/s.

The next table shows the time from accepting an event to its arrival, at 50 events/s to 20 healthy endpoints
with one worker, while another endpoint hangs with 30 deliveries:

| Scenario | p50 | p95 | p99 |
| --- | --- | --- | --- |
| No hanging endpoint | 26 ms | 68 ms | 328 ms |
| One hanging endpoint | 25 ms | 42 ms | 191 ms |
| One hanging endpoint, limit per endpoint disabled | 19,890 ms | 25,738 ms | 26,252 ms |

The load generator, the endpoints and the service shared one machine, so these numbers are a reference and
not the maximum of the service. To repeat the test in a separate stack, which is removed at the end:

```bash
npm run load-test
```

## Limitations

- A crash between sending a request and recording it causes a duplicate delivery.
- Recovery after a crash waits for `locked_until`, five minutes by default. Until then, the interrupted
  deliveries still count towards the limit of their endpoints.
- A worker asked to stop while Redis is down only exits when it is killed. No delivery is lost.
- There is a single API key and no tenant separation.
- Endpoint secrets and the encryption key cannot be rotated yet.
- Deactivating an endpoint stops new deliveries, but the ones already created are still attempted.
- Integers above 2^53 in payloads lose precision, because JSON is parsed as JavaScript numbers.
- An event that arrives while the worker is idle waits for the next polling cycle, up to one second by
  default.
- Several slow endpoints together can still occupy the worker: with the defaults, four are enough.

## Development

Requires Node.js 24.9 or later. With `.env` configured as above, start PostgreSQL and Redis and create
the test database:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --wait postgres redis
docker compose exec postgres createdb -U postgres webhook_delivery_test
```

Then install, migrate and run the two processes in separate terminals:

```bash
npm ci
npm run db:migrate
npm run build
npm run start:api
npm run start:worker
```

Checks:

```bash
npm run lint
npm run typecheck
npm test
```

The tests use real PostgreSQL and Redis instances and clear `TEST_DATABASE_URL` on every run. Its
database name must end in `_test`.

After changing `src/database/schema.ts`, run `npm run db:generate` to create a migration.

Every setting and its default is in [`.env.example`](.env.example).

import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { type Percentiles, toPercentiles } from './percentiles.mts'
import type { ReceiverStats } from './receiver.mts'

interface IngestionResult {
  eventsPerSecond: number
  latencyMs: Percentiles
}

const run = promisify(execFile)
const apiKey = randomBytes(32).toString('hex')
const apiUrl = 'http://127.0.0.1:3200'
const receiverUrl = 'http://127.0.0.1:4200'
const composeEnvironment = {
  ...process.env,
  PORT: '3200',
  RECEIVER_PORT: '4200',
  POSTGRES_PASSWORD: 'postgres',
  API_KEY_HASH: createHash('sha256').update(apiKey).digest('hex'),
  SECRET_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
}

async function compose(args: string[], endpointConcurrency = 3): Promise<void> {
  const files = ['-f', 'docker-compose.yml', '-f', 'load-test/docker-compose.yml']

  await run('docker', ['compose', '-p', 'webhook-delivery-load', ...files, ...args], {
    env: { ...composeEnvironment, ENDPOINT_CONCURRENCY: String(endpointConcurrency) },
  })
}

function startWorkers(count: number, endpointConcurrency?: number): Promise<void> {
  return compose(['up', '-d', '--scale', `worker=${count}`], endpointConcurrency)
}

async function post(path: string, body: unknown): Promise<void> {
  const response = await fetch(`${apiUrl}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

  if (!response.ok) {
    throw new Error(`POST ${path} answered ${response.status}: ${await response.text()}`)
  }

  await response.arrayBuffer()
}

function createEvent(type: string): Promise<void> {
  return post('/events', { type, payload: { order_id: 42, total: '199.90', currency: 'BRL' } })
}

function createFastEvent(index: number): Promise<void> {
  return createEvent(`fast.${index % 20}`)
}

async function readStats(): Promise<ReceiverStats> {
  return (await (await fetch(`${receiverUrl}/stats`)).json()) as ReceiverStats
}

async function waitUntilReady(): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt++) {
    const responses = await Promise.allSettled([
      fetch(`${apiUrl}/health`),
      fetch(`${receiverUrl}/stats`),
    ])

    if (responses.every((response) => response.status === 'fulfilled' && response.value.ok)) {
      return
    }

    await sleep(500)
  }

  throw new Error('The services did not start in time')
}

async function waitForDeliveries(expected: number): Promise<ReceiverStats> {
  const deadline = Date.now() + 180_000

  while (Date.now() < deadline) {
    const stats = await readStats()

    if (stats.received === expected) {
      return stats
    }

    await sleep(250)
  }

  throw new Error(`Only ${(await readStats()).received} of ${expected} deliveries arrived`)
}

async function clearDeliveries(): Promise<void> {
  await startWorkers(0)
  await compose(['exec', '-T', 'redis', 'redis-cli', 'flushall'])
  await compose(
    'exec -T postgres psql -U postgres -d webhook_delivery -c'
      .split(' ')
      .concat('truncate deliveries, delivery_attempts, events'),
  )
  await fetch(`${receiverUrl}/reset`)
}

async function measureIngestion(count: number): Promise<IngestionResult> {
  const latencies: number[] = []
  const startedAt = performance.now()
  let nextIndex = 0

  async function sendUntilDone(): Promise<void> {
    while (nextIndex < count) {
      const sentAt = performance.now()

      await createFastEvent(nextIndex++)
      latencies.push(performance.now() - sentAt)
    }
  }

  await Promise.all(Array.from({ length: 50 }, sendUntilDone))

  return {
    eventsPerSecond: Math.round((count * 1000) / (performance.now() - startedAt)),
    latencyMs: toPercentiles(latencies),
  }
}

async function measureBacklog(workers: number): Promise<void> {
  await clearDeliveries()

  const count = 10_000
  const ingestion = await measureIngestion(count)

  report('POST /events, 50 connections', `${ingestion.eventsPerSecond}/s`, ingestion.latencyMs)
  await startWorkers(workers)

  const { duplicates, elapsedMs } = await waitForDeliveries(count)
  const deliveriesPerSecond = Math.round((count * 1000) / elapsedMs)

  report(`Backlog, ${workers} worker(s)`, `${deliveriesPerSecond}/s, ${duplicates} duplicates`)
}

async function measureSteadyFlow(
  description: string,
  hangingDeliveries: number,
  endpointConcurrency?: number,
): Promise<void> {
  await clearDeliveries()
  await startWorkers(1, endpointConcurrency)
  await Promise.all(Array.from({ length: hangingDeliveries }, () => createEvent('hanging')))
  await sleep(4000)

  const eventsPerSecond = 50
  const count = eventsPerSecond * 15
  const requests: Promise<void>[] = []
  const startedAt = performance.now()

  for (let index = 0; index < count; index++) {
    await sleep(Math.max(0, startedAt + (index * 1000) / eventsPerSecond - performance.now()))
    requests.push(createFastEvent(index))
  }

  await Promise.all(requests)

  const { latencyMs, duplicates } = await waitForDeliveries(count)

  report(description, `${eventsPerSecond}/s, ${duplicates} duplicates`, latencyMs)
}

function report(scenario: string, result: string, latencyMs?: Percentiles): void {
  const latency = latencyMs ? `${latencyMs.p50} / ${latencyMs.p95} / ${latencyMs.p99} ms` : '-'

  console.log(`| ${scenario} | ${result} | ${latency} |`)
}

try {
  await compose(['up', '-d', '--build', '--scale', 'worker=0'])
  await waitUntilReady()

  for (let index = 0; index < 20; index++) {
    await post('/endpoints', { url: 'http://receiver:4000/fast', event_types: [`fast.${index}`] })
  }

  await post('/endpoints', { url: 'http://receiver:4000/hanging', event_types: ['hanging'] })
  await measureIngestion(2000)

  console.log('| Scenario | Result | p50 / p95 / p99 |\n| --- | --- | --- |')
  await measureBacklog(1)
  await measureBacklog(2)
  await measureBacklog(3)
  await measureSteadyFlow('Steady flow, no slow endpoint', 0)
  await measureSteadyFlow('Steady flow, one hanging endpoint', 30)
  await measureSteadyFlow('Steady flow, one hanging endpoint, limit disabled', 30, 1000)
} finally {
  await compose(['down', '-v'])
}

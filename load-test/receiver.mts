import { createServer } from 'node:http'
import { json } from 'node:stream/consumers'
import { type Percentiles, toPercentiles } from './percentiles.mts'

export interface ReceiverStats {
  received: number
  duplicates: number
  elapsedMs: number
  latencyMs: Percentiles
}

const latencies = new Map<string, number>()
let requests = 0
let firstArrival = 0
let lastArrival = 0

function reset(): void {
  latencies.clear()
  requests = 0
  firstArrival = 0
}

function register(event: { id: string; created_at: string }): void {
  lastArrival = Date.now()
  firstArrival ||= lastArrival
  requests++

  if (!latencies.has(event.id)) {
    latencies.set(event.id, lastArrival - Date.parse(event.created_at))
  }
}

function getStats(): ReceiverStats {
  return {
    received: latencies.size,
    duplicates: requests - latencies.size,
    elapsedMs: lastArrival - firstArrival,
    latencyMs: toPercentiles([...latencies.values()]),
  }
}

createServer(async (request, response) => {
  if (request.url === '/stats') {
    response.end(JSON.stringify(getStats()))
  } else if (request.url === '/reset') {
    reset()
    response.end()
  } else if (request.url === '/fast') {
    register((await json(request)) as { id: string; created_at: string })
    setTimeout(() => response.end(), 20)
  } else {
    request.resume()
  }
}).listen(4000)

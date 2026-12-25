export interface Percentiles {
  p50: number
  p95: number
  p99: number
}

export function toPercentiles(values: number[]): Percentiles {
  const sorted = values.toSorted((first, second) => first - second)

  function at(ratio: number): number {
    return Math.round(sorted[Math.ceil(sorted.length * ratio) - 1] ?? 0)
  }

  return { p50: at(0.5), p95: at(0.95), p99: at(0.99) }
}

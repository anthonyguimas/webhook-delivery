import { stubConfig } from '../../../test/stub-config'
import { RetryPolicyService } from './retry-policy.service'

describe('RetryPolicyService', () => {
  const policy = new RetryPolicyService(
    stubConfig({ RETRY_DELAYS_MS: [1000, 2000], RETRY_JITTER_RATIO: 0.2 }),
  )

  function decide(statusCode: number | null, attemptCount = 1) {
    return policy.decide({ statusCode, error: null, durationMs: 1 }, attemptCount)
  }

  afterEach(() => jest.restoreAllMocks())

  it.each([200, 204, 299])('succeeds on %i', (statusCode) => {
    expect(decide(statusCode)).toEqual({ status: 'succeeded' })
  })

  it.each([null, 408, 429, 500, 503, 599])('retries on %p', (statusCode) => {
    expect(decide(statusCode).status).toBe('pending')
  })

  it.each([301, 302, 400, 401, 404, 410])('fails permanently on %i', (statusCode) => {
    expect(decide(statusCode)).toEqual({ status: 'failed' })
  })

  it.each([
    [1, 0, 1000],
    [1, 1, 1200],
    [2, 0, 2000],
    [2, 0.5, 2200],
  ])('after attempt %i and random %d waits %i ms', (attemptCount, random, retryInMs) => {
    jest.spyOn(Math, 'random').mockReturnValue(random)

    expect(decide(503, attemptCount)).toEqual({ status: 'pending', retryInMs })
  })

  it('fails permanently when the address is blocked', () => {
    const result = { statusCode: null, error: 'BLOCKED_ADDRESS', durationMs: 1 }

    expect(policy.decide(result, 1)).toEqual({ status: 'failed' })
  })

  it('fails when every attempt was used', () => {
    expect(decide(503, 3)).toEqual({ status: 'failed' })
  })
})

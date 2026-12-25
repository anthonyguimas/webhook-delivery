import { stubConfig } from '../../../test/stub-config'
import { RetryPolicyService } from './retry-policy.service'

describe('RetryPolicyService', () => {
  const policy = new RetryPolicyService(
    stubConfig({ RETRY_DELAYS_MS: [1000, 2000], RETRY_JITTER_RATIO: 0.2 }),
  )

  function decide(statusCode: number | null, previousAttempts = 0) {
    return policy.decide({ statusCode, error: null, durationMs: 1 }, previousAttempts)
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
    [0, 0, 1000],
    [0, 1, 1200],
    [1, 0, 2000],
    [1, 0.5, 2200],
  ])('after %i previous attempts and random %d waits %i ms', (attempts, random, retryInMs) => {
    jest.spyOn(Math, 'random').mockReturnValue(random)

    expect(decide(503, attempts)).toEqual({ status: 'pending', retryInMs })
  })

  it('fails permanently when the address is blocked', () => {
    const result = { statusCode: null, error: 'BLOCKED_ADDRESS', durationMs: 1 }

    expect(policy.decide(result, 0)).toEqual({ status: 'failed' })
  })

  it('fails when every attempt was used', () => {
    expect(decide(503, 2)).toEqual({ status: 'failed' })
  })
})

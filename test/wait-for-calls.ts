import { setTimeout as sleep } from 'node:timers/promises'

export async function waitForCalls(mock: jest.Mock, count: number): Promise<void> {
  while (mock.mock.calls.length < count) {
    await sleep(5)
  }
}

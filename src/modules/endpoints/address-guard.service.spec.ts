import type { LookupAddress } from 'node:dns'
import { stubConfig } from '../../../test/stub-config'
import { AddressGuardService } from './address-guard.service'

const resolveHost = jest.fn<LookupAddress[], [string]>()

jest.mock('node:dns', () => ({
  lookup: (
    hostname: string,
    _options: unknown,
    callback: (error: Error | null, addresses: LookupAddress[]) => void,
  ) => callback(null, resolveHost(hostname)),
}))

describe('AddressGuardService', () => {
  const guard = new AddressGuardService(stubConfig({ ALLOW_LOCAL_ENDPOINTS: false }))

  function toAddress(address: string): LookupAddress {
    return { address, family: address.includes(':') ? 6 : 4 }
  }

  function toUrl(address: string): URL {
    return new URL(`http://${address.includes(':') ? `[${address}]` : address}/hooks`)
  }

  function lookup(all: boolean): Promise<unknown[]> {
    return new Promise((resolve) => {
      guard.lookup('example.com', { all }, (...result) => resolve(result))
    })
  }

  const blockedAddresses = [
    ['unspecified', '0.0.0.0'],
    ['private 10/8', '10.0.0.1'],
    ['private 172.16/12 start', '172.16.0.1'],
    ['private 172.16/12 end', '172.31.255.255'],
    ['private 192.168/16', '192.168.1.1'],
    ['carrier-grade NAT', '100.64.0.1'],
    ['Alibaba Cloud metadata', '100.100.100.200'],
    ['loopback', '127.0.0.1'],
    ['loopback range', '127.255.255.254'],
    ['link-local', '169.254.1.1'],
    ['AWS, GCP and Azure metadata', '169.254.169.254'],
    ['Azure platform address', '168.63.129.16'],
    ['Oracle Cloud metadata', '192.0.0.192'],
    ['documentation 1', '192.0.2.1'],
    ['6to4 relay', '192.88.99.1'],
    ['benchmarking', '198.18.0.1'],
    ['documentation 2', '198.51.100.1'],
    ['documentation 3', '203.0.113.1'],
    ['multicast', '224.0.0.1'],
    ['reserved', '240.0.0.1'],
    ['broadcast', '255.255.255.255'],
    ['IPv6 unspecified', '::'],
    ['IPv6 loopback', '::1'],
    ['IPv4-mapped loopback', '::ffff:127.0.0.1'],
    ['IPv4-mapped metadata', '::ffff:169.254.169.254'],
    ['IPv4-compatible loopback', '::127.0.0.1'],
    ['NAT64 metadata', '64:ff9b::a9fe:a9fe'],
    ['local NAT64', '64:ff9b:1::1'],
    ['Teredo', '2001::1'],
    ['IPv6 documentation', '2001:db8::1'],
    ['6to4 loopback', '2002:7f00:1::'],
    ['IPv6 documentation 2', '3fff::1'],
    ['IPv6 unique-local', 'fc00::1'],
    ['AWS IPv6 metadata', 'fd00:ec2::254'],
    ['IPv6 link-local', 'fe80::1'],
    ['IPv6 multicast', 'ff02::1'],
  ] as const

  it.each(blockedAddresses)('blocks %s when resolved from DNS', async (_name, address) => {
    resolveHost.mockReturnValue([toAddress(address)])

    expect(await lookup(true)).toEqual([expect.objectContaining({ code: 'BLOCKED_ADDRESS' }), ''])
    expect(await guard.pointsToBlockedAddress(new URL('http://example.com'))).toBe(true)
  })

  it.each(blockedAddresses)('blocks %s when written in the URL', (_name, address) => {
    expect(() => guard.assertLiteralAllowed(toUrl(address))).toThrow('blocked address')
  })

  it.each(['http://2130706433', 'http://0x7f.1', 'http://0177.0.0.1', 'http://127.1'])(
    'blocks the alternative notation %s',
    (url) => {
      expect(() => guard.assertLiteralAllowed(new URL(url))).toThrow('blocked address')
    },
  )

  it.each(['8.8.8.8', '172.15.255.255', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111'])(
    'allows the public address %s',
    async (address) => {
      resolveHost.mockReturnValue([toAddress(address)])

      expect(() => guard.assertLiteralAllowed(toUrl(address))).not.toThrow()
      expect(await lookup(true)).toEqual([null, [toAddress(address)]])
      expect(await lookup(false)).toEqual([null, address, toAddress(address).family])
    },
  )

  it('connects only to the public addresses of a mixed answer', async () => {
    resolveHost.mockReturnValue([toAddress('127.0.0.1'), toAddress('8.8.8.8')])

    expect(await lookup(true)).toEqual([null, [toAddress('8.8.8.8')]])
  })

  it('checks every resolution, so a changed DNS answer is blocked', async () => {
    resolveHost.mockReturnValueOnce([toAddress('8.8.8.8')])
    resolveHost.mockReturnValueOnce([toAddress('127.0.0.1')])

    expect(await guard.pointsToBlockedAddress(new URL('http://example.com'))).toBe(false)
    expect(await lookup(true)).toEqual([expect.objectContaining({ code: 'BLOCKED_ADDRESS' }), ''])
  })

  describe('when local endpoints are enabled', () => {
    const localGuard = new AddressGuardService(stubConfig({ ALLOW_LOCAL_ENDPOINTS: true }))

    it.each(['127.0.0.1', '10.0.0.1', '192.168.1.1', '0.250.250.254', '::1', 'fc00::1'])(
      'allows %s',
      (address) => {
        expect(() => localGuard.assertLiteralAllowed(toUrl(address))).not.toThrow()
      },
    )

    it.each([
      '169.254.169.254',
      '169.254.170.2',
      '100.100.100.200',
      '168.63.129.16',
      '192.0.0.192',
      '::ffff:169.254.169.254',
      '64:ff9b::a9fe:a9fe',
      'fd00:ec2::254',
      'fe80::1',
    ])('still blocks the link-local or metadata address %s', (address) => {
      expect(() => localGuard.assertLiteralAllowed(toUrl(address))).toThrow('blocked address')
    })
  })
})

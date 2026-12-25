import { type LookupAddress, lookup } from 'node:dns'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { EnvConfig } from '../../config/env.config'
import { BLOCKED_ADDRESS } from '../../consts'

@Injectable()
export class AddressGuardService {
  private readonly reservedIpv4 = this.createBlockList([
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['168.63.129.16', 32],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.88.99.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4],
  ])
  private readonly globalIpv6 = this.createBlockList([['2000::', 3]])
  private readonly reservedIpv6 = this.createBlockList([
    ['2001::', 23],
    ['2001:db8::', 32],
    ['2002::', 16],
    ['3fff::', 20],
  ])
  private readonly alwaysBlocked = this.createBlockList([
    ['100.100.100.200', 32],
    ['168.63.129.16', 32],
    ['169.254.0.0', 16],
    ['192.0.0.192', 32],
    ['64:ff9b::a9fe:0', 112],
    ['fd00:ec2::254', 128],
    ['fe80::', 10],
  ])

  constructor(private readonly config: ConfigService<EnvConfig, true>) {}

  readonly lookup: LookupFunction = (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) {
        callback(error, '')
        return
      }

      const [firstAllowed, ...otherAllowed] = addresses.filter(({ address }) =>
        this.isAllowed(address),
      )

      if (!firstAllowed) {
        callback(this.createBlockedError(), '')
      } else if (options.all) {
        callback(null, [firstAllowed, ...otherAllowed])
      } else {
        callback(null, firstAllowed.address, firstAllowed.family)
      }
    })
  }

  assertLiteralAllowed(url: URL): void {
    const host = this.getHost(url)

    if (isIP(host) && !this.isAllowed(host)) {
      throw this.createBlockedError()
    }
  }

  async pointsToBlockedAddress(url: URL): Promise<boolean> {
    try {
      this.assertLiteralAllowed(url)
      await this.resolve(this.getHost(url))

      return false
    } catch (error) {
      return error instanceof Error && 'code' in error && error.code === BLOCKED_ADDRESS
    }
  }

  private getHost(url: URL): string {
    return url.hostname.replace(/^\[|\]$/g, '')
  }

  private resolve(hostname: string): Promise<string | LookupAddress[]> {
    return new Promise((resolve, reject) => {
      this.lookup(hostname, { all: true }, (error, addresses) =>
        error ? reject(error) : resolve(addresses),
      )
    })
  }

  private isAllowed(address: string): boolean {
    if (this.alwaysBlocked.check(address, this.getFamily(address))) {
      return false
    }

    return this.config.get('ALLOW_LOCAL_ENDPOINTS', { infer: true }) || this.isPublic(address)
  }

  private isPublic(address: string): boolean {
    if (this.getFamily(address) === 'ipv4') {
      return !this.reservedIpv4.check(address, 'ipv4')
    }

    return this.globalIpv6.check(address, 'ipv6') && !this.reservedIpv6.check(address, 'ipv6')
  }

  private getFamily(address: string): 'ipv4' | 'ipv6' {
    return isIP(address) === 4 ? 'ipv4' : 'ipv6'
  }

  private createBlockList(subnets: [string, number][]): BlockList {
    const blockList = new BlockList()

    for (const [network, prefix] of subnets) {
      blockList.addSubnet(network, prefix, this.getFamily(network))
    }

    return blockList
  }

  private createBlockedError(): NodeJS.ErrnoException {
    return Object.assign(new Error('Endpoint resolves to a blocked address'), {
      code: BLOCKED_ADDRESS,
    })
  }
}

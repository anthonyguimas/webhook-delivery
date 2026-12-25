import { randomBytes } from 'node:crypto'
import type { ConfigService } from '@nestjs/config'
import type { EnvConfig } from '../../config/env.config'
import { SecretCipherService } from './secret-cipher.service'

function createCipher(): SecretCipherService {
  const key = randomBytes(32).toString('base64')

  return new SecretCipherService({ get: () => key } as unknown as ConfigService<EnvConfig, true>)
}

describe('SecretCipherService', () => {
  it('decrypts what it encrypted', () => {
    const cipher = createCipher()

    expect(cipher.decrypt(cipher.encrypt('whsec_example'))).toBe('whsec_example')
  })

  it('produces a different ciphertext every time', () => {
    const cipher = createCipher()

    expect(cipher.encrypt('whsec_example')).not.toBe(cipher.encrypt('whsec_example'))
  })

  it('rejects a tampered ciphertext', () => {
    const cipher = createCipher()
    const tampered = Buffer.from(cipher.encrypt('whsec_example'), 'base64')

    tampered.writeUInt8(tampered.readUInt8(tampered.length - 1) ^ 1, tampered.length - 1)

    expect(() => cipher.decrypt(tampered.toString('base64'))).toThrow()
  })

  it('rejects a ciphertext created with another key', () => {
    const ciphertext = createCipher().encrypt('whsec_example')

    expect(() => createCipher().decrypt(ciphertext)).toThrow()
  })
})

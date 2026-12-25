import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { Injectable } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { EnvConfig } from '../../config/env.config'

@Injectable()
export class SecretCipherService {
  private readonly algorithm = 'aes-256-gcm'
  private readonly ivLength = 12
  private readonly authTagLength = 16
  private readonly key: Buffer

  constructor(config: ConfigService<EnvConfig, true>) {
    this.key = Buffer.from(config.get('SECRET_ENCRYPTION_KEY', { infer: true }), 'base64')
  }

  encrypt(secret: string): string {
    const iv = randomBytes(this.ivLength)
    const cipher = createCipheriv(this.algorithm, this.key, iv, {
      authTagLength: this.authTagLength,
    })
    const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])

    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')
  }

  decrypt(ciphertext: string): string {
    const data = Buffer.from(ciphertext, 'base64')
    const encryptedStart = this.ivLength + this.authTagLength
    const iv = data.subarray(0, this.ivLength)
    const authTag = data.subarray(this.ivLength, encryptedStart)
    const encrypted = data.subarray(encryptedStart)
    const decipher = createDecipheriv(this.algorithm, this.key, iv, {
      authTagLength: this.authTagLength,
    })

    decipher.setAuthTag(authTag)

    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
  }
}

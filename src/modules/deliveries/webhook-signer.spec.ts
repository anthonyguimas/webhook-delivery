import { signWebhook } from './webhook-signer'

describe('signWebhook', () => {
  const message = { id: 'event-1', timestamp: 1766685600, body: Buffer.from('{"note":"olá"}') }

  it('matches a signature computed independently with OpenSSL', () => {
    expect(signWebhook('whsec_test', message)).toBe(
      'v1=1b5ae21b88fdd39426afab4bca296dc7ff22ea1da9e0c6cb492534f850221d7d',
    )
  })

  it.each([
    ['id', { id: 'event-2' }],
    ['timestamp', { timestamp: 1766685601 }],
    ['body', { body: Buffer.from('{"note":"ola"}') }],
  ])('changes when the %s changes', (_field, change) => {
    expect(signWebhook('whsec_test', { ...message, ...change })).not.toBe(
      signWebhook('whsec_test', message),
    )
  })

  it('changes when the secret changes', () => {
    expect(signWebhook('whsec_other', message)).not.toBe(signWebhook('whsec_test', message))
  })
})

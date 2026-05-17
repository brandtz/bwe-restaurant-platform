import { randomBytes, createCipheriv, createDecipheriv, scryptSync } from 'node:crypto'
import { env } from './env.js'

// AES-256-GCM for encrypted-at-rest tenant secrets (e.g., Clover API tokens).
// Format: base64(iv(12) || authTag(16) || ciphertext)

const KEY = Buffer.from(env.SECRETS_ENCRYPTION_KEY, 'hex')
if (KEY.length !== 32) {
  throw new Error('SECRETS_ENCRYPTION_KEY must decode to exactly 32 bytes')
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', KEY, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  return Buffer.concat([iv, authTag, ciphertext]).toString('base64')
}

export function decryptSecret(encoded: string): string {
  const buf = Buffer.from(encoded, 'base64')
  if (buf.length < 12 + 16 + 1) {
    throw new Error('Invalid encrypted payload')
  }
  const iv = buf.subarray(0, 12)
  const authTag = buf.subarray(12, 28)
  const ciphertext = buf.subarray(28)
  const decipher = createDecipheriv('aes-256-gcm', KEY, iv)
  decipher.setAuthTag(authTag)
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  return plaintext.toString('utf8')
}

// Deterministic hash for OTP storage — never store the OTP itself.
export function hashOtp(otp: string, salt: string): string {
  return scryptSync(otp, salt, 32).toString('hex')
}

export function newSalt(): string {
  return randomBytes(16).toString('hex')
}

export function newRequestId(): string {
  return randomBytes(8).toString('hex')
}

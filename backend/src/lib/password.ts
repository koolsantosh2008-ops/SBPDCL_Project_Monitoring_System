import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>
const PARAMS = { N: 16384, r: 8, p: 1 }

// Format: scrypt$N$r$p$salt$hash (base64url)
export async function hashPassword(pw: string) {
  const salt = randomBytes(16)
  const hash = await scryptAsync(pw, salt, 64, PARAMS)
  return `scrypt$${PARAMS.N}$${PARAMS.r}$${PARAMS.p}$${salt.toString('base64url')}$${hash.toString('base64url')}`
}

export async function verifyPassword(pw: string, stored: string) {
  const [alg, N, r, p, salt, hash] = stored.split('$')
  if (alg !== 'scrypt') return false
  const expected = Buffer.from(hash, 'base64url')
  const actual = await scryptAsync(pw, Buffer.from(salt, 'base64url'), expected.length, { N: +N, r: +r, p: +p })
  return timingSafeEqual(expected, actual)
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
export const randomToken = () => randomBytes(32).toString('base64url')
export const otpCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0')

export const PASSWORD_RULE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,}$/

import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'

export const PASSWORD = process.env.SEED_PASSWORD ?? 'Sbpdcl@2026'

export function client(app: FastifyInstance) {
  const tokens: Record<string, string> = {}
  async function login(id: string) {
    if (tokens[id]) return tokens[id]
    const r1 = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { login: id, password: PASSWORD } })
    assert.equal(r1.statusCode, 200, `${id}: ${r1.body}`)
    const { challengeId, devCode } = r1.json()
    const r2 = await app.inject({ method: 'POST', url: '/api/v1/auth/otp', payload: { challengeId, code: devCode } })
    assert.equal(r2.statusCode, 200, r2.body)
    return (tokens[id] = r2.json().accessToken)
  }
  const call = async (id: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object) =>
    app.inject({ method, url: `/api/v1${url}`, headers: { authorization: `Bearer ${await login(id)}` }, payload })

  async function upload(id: string, url: string, fields: Record<string, string>, file: Buffer, mime: string, filename = 'file.bin') {
    const boundary = `----sbpdcl${randomBytes(6).toString('hex')}`
    const parts = Object.entries(fields).map(([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)
    const body = Buffer.concat([
      Buffer.from(parts.join('') + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`),
      file,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    return app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { authorization: `Bearer ${await login(id)}`, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: body })
  }
  return { login, call, upload }
}

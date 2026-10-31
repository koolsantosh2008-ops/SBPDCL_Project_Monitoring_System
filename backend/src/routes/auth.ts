import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { config, isDev, showDevOtp } from '../config.js'
import { one, pool, q, tx } from '../db.js'
import { authenticate } from '../lib/auth.js'
import { AppError, badRequest, unauthorized } from '../lib/errors.js'
import { hashPassword, otpCode, PASSWORD_RULE, randomToken, sha256, verifyPassword } from '../lib/password.js'
import type { Role } from '../lib/types.js'
import { audit } from '../services/audit.js'

const COOKIE = 'sbpdcl_rt'
const MAX_FAILED = 5
const LOCK_MINUTES = 15
const OTP_TTL_MIN = 5

interface UserRow {
  id: string
  loginId: string
  email: string | null
  name: string
  designation: string | null
  role: Role
  agencyId: string | null
  agencyName: string | null
  circleId: number | null
  divisionId: number | null
  subdivisionId: number | null
  sectionId: number | null
  officeName: string | null
  mobile: string | null
  mfaEnabled: boolean
}

export const USER_COLS = `u.id, u.login_id AS "loginId", u.email, u.name, u.designation, u.role, u.mobile,
  u.agency_id AS "agencyId", a.name AS "agencyName",
  u.circle_id AS "circleId", u.division_id AS "divisionId", u.subdivision_id AS "subdivisionId", u.section_id AS "sectionId",
  COALESCE(xs.name || ' section', xsd.name || ' subdivision', xdv.name || ' division', xc.name || ' circle') AS "officeName",
  u.mfa_enabled AS "mfaEnabled"`
export const USER_FROM = `FROM users u
  LEFT JOIN agencies a ON a.id = u.agency_id
  LEFT JOIN circles xc ON xc.id = u.circle_id
  LEFT JOIN divisions xdv ON xdv.id = u.division_id
  LEFT JOIN subdivisions xsd ON xsd.id = u.subdivision_id
  LEFT JOIN sections xs ON xs.id = u.section_id`
export const USER_SELECT = `SELECT ${USER_COLS} ${USER_FROM}`

const maskMobile = (m: string | null) => (m ? `+91 ••••• ••${m.slice(-3)}` : 'your registered mobile')

export default async function authRoutes(app: FastifyInstance) {
  const loginLimit = { config: { rateLimit: { max: config.LOGIN_RATE_LIMIT, timeWindow: '1 minute' } } }

  async function issueSession(req: FastifyRequest, reply: FastifyReply, user: UserRow) {
    const token = randomToken()
    await q(
      `INSERT INTO sessions (user_id, token_hash, expires_at, ip, user_agent)
       VALUES ($1, $2, now() + make_interval(days => $3), $4, $5)`,
      [user.id, sha256(token), config.REFRESH_TOKEN_DAYS, req.ip, req.headers['user-agent'] ?? null],
    )
    reply.setCookie(COOKIE, token, {
      httpOnly: true,
      secure: !isDev,
      sameSite: 'strict',
      path: '/api/v1/auth',
      maxAge: config.REFRESH_TOKEN_DAYS * 86400,
    })
    const accessToken = app.jwt.sign(
      {
        sub: user.id, role: user.role, name: user.name, agencyId: user.agencyId, typ: 'access',
        circleId: user.circleId, divisionId: user.divisionId, subdivisionId: user.subdivisionId, sectionId: user.sectionId,
      },
      { expiresIn: config.ACCESS_TOKEN_TTL },
    )
    return { accessToken, user }
  }

  app.post('/auth/login', loginLimit, async (req, reply) => {
    const body = z.object({ login: z.string().trim().min(3), password: z.string().min(1) }).parse(req.body)
    const login = body.login.toLowerCase()
    const row = await one<UserRow & { passwordHash: string; isActive: boolean; lockedUntil: Date | null; failedLogins: number }>(
      `SELECT ${USER_COLS}, u.password_hash AS "passwordHash", u.is_active AS "isActive",
              u.locked_until AS "lockedUntil", u.failed_logins AS "failedLogins"
       ${USER_FROM}
       WHERE u.login_id = $1 OR u.email = $1 OR lower(u.employee_id) = $1`,
      [login],
    )
    // Same message for unknown user and wrong password, so accounts can't be enumerated.
    const invalid = unauthorized('Invalid login ID or password')
    if (!row || !row.isActive) throw invalid
    if (row.lockedUntil && row.lockedUntil > new Date()) {
      throw new AppError(423, 'LOCKED', `Account locked after repeated failures. Try again after ${row.lockedUntil.toLocaleTimeString('en-IN')}.`)
    }
    if (!(await verifyPassword(body.password, row.passwordHash))) {
      const failed = row.failedLogins + 1
      await q(
        `UPDATE users SET failed_logins = $2,
           locked_until = CASE WHEN $3 THEN now() + interval '${LOCK_MINUTES} minutes' ELSE NULL END
         WHERE id = $1`,
        [row.id, failed >= MAX_FAILED ? 0 : failed, failed >= MAX_FAILED],
      )
      await audit(pool, null, { action: 'auth.login_failed', entity: 'user', entityId: row.id, actorId: row.id, actorRole: row.role }).catch(() => {})
      throw invalid
    }
    await q(`UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1`, [row.id])
    const { passwordHash: _p, isActive: _a, lockedUntil: _l, failedLogins: _f, ...user } = row

    if (!user.mfaEnabled) {
      await q(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id])
      return { mfaRequired: false, ...(await issueSession(req, reply, user)) }
    }

    const code = otpCode()
    const ch = await one<{ id: string }>(
      `INSERT INTO login_challenges (user_id, code_hash, expires_at)
       VALUES ($1, $2, now() + interval '${OTP_TTL_MIN} minutes') RETURNING id`,
      [user.id, sha256(code)],
    )
    // TODO(prod): send via SMS gateway (DLT-registered template) instead of logging.
    req.log.info({ userId: user.id }, `OTP for ${user.loginId}: ${code}`)
    return { mfaRequired: true, challengeId: ch!.id, sentTo: maskMobile(user.mobile), ...(showDevOtp ? { devCode: code } : {}) }
  })

  app.post('/auth/otp', loginLimit, async (req, reply) => {
    const body = z.object({ challengeId: z.string().uuid(), code: z.string().regex(/^\d{6}$/) }).parse(req.body)
    const ch = await one<{ userId: string; codeHash: string; attempts: number; expired: boolean; consumed: boolean }>(
      `SELECT user_id AS "userId", code_hash AS "codeHash", attempts,
              expires_at < now() AS expired, consumed_at IS NOT NULL AS consumed
       FROM login_challenges WHERE id = $1`,
      [body.challengeId],
    )
    if (!ch || ch.expired || ch.consumed || ch.attempts >= 5) throw unauthorized('Code expired. Please sign in again.')
    if (ch.codeHash !== sha256(body.code)) {
      await q(`UPDATE login_challenges SET attempts = attempts + 1 WHERE id = $1`, [body.challengeId])
      throw unauthorized('Incorrect code')
    }
    await q(`UPDATE login_challenges SET consumed_at = now() WHERE id = $1`, [body.challengeId])
    await q(`UPDATE users SET last_login_at = now() WHERE id = $1`, [ch.userId])
    const user = (await one<UserRow>(`${USER_SELECT} WHERE u.id = $1`, [ch.userId]))!
    await audit(pool, null, { action: 'auth.login', entity: 'user', entityId: user.id, actorId: user.id, actorRole: user.role })
    return issueSession(req, reply, user)
  })

  app.post('/auth/refresh', async (req, reply) => {
    const token = req.cookies[COOKIE]
    if (!token) throw unauthorized()
    const result = await tx(async (c) => {
      const s = await one<{ id: string; userId: string }>(
        `UPDATE sessions SET revoked_at = now()
         WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
         RETURNING id, user_id AS "userId"`,
        [sha256(token)],
        c,
      )
      if (!s) return null
      return one<UserRow & { isActive: boolean }>(`SELECT ${USER_COLS}, u.is_active AS "isActive" ${USER_FROM} WHERE u.id = $1`, [s.userId], c)
    })
    if (!result || !result.isActive) {
      reply.clearCookie(COOKIE, { path: '/api/v1/auth' })
      throw unauthorized()
    }
    const { isActive: _a, ...user } = result
    return issueSession(req, reply, user) // rotate: old refresh token is now revoked
  })

  app.post('/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE]
    if (token) await q(`UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [sha256(token)])
    reply.clearCookie(COOKIE, { path: '/api/v1/auth' })
    return { ok: true }
  })

  app.get('/auth/me', { preHandler: authenticate }, async (req) => {
    return one<UserRow>(`${USER_SELECT} WHERE u.id = $1`, [req.user.id])
  })

  app.post('/auth/change-password', { preHandler: authenticate }, async (req) => {
    const body = z.object({ current: z.string(), next: z.string() }).parse(req.body)
    if (!PASSWORD_RULE.test(body.next)) throw badRequest('Password must be 10+ characters with upper, lower, digit and symbol', 'WEAK_PASSWORD')
    const row = await one<{ hash: string }>(`SELECT password_hash AS hash FROM users WHERE id = $1`, [req.user.id])
    if (!row || !(await verifyPassword(body.current, row.hash))) throw unauthorized('Current password is incorrect')
    await tx(async (c) => {
      await q(`UPDATE users SET password_hash = $2 WHERE id = $1`, [req.user.id, await hashPassword(body.next)], c)
      await q(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [req.user.id], c)
      await audit(c, req, { action: 'auth.change_password', entity: 'user', entityId: req.user.id })
    })
    return { ok: true }
  })
}

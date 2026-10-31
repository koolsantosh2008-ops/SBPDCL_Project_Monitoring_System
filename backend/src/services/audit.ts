import type { FastifyRequest } from 'fastify'
import { type Db, q } from '../db.js'

export async function audit(
  db: Db,
  req: FastifyRequest | null,
  e: { action: string; entity: string; entityId: string; before?: unknown; after?: unknown; actorId?: string; actorRole?: string; actorName?: string },
) {
  await q(
    `INSERT INTO audit_log (actor_id, actor_role, action, entity, entity_id, before, after, ip, user_agent, actor_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      e.actorId ?? req?.user?.id ?? null,
      e.actorRole ?? req?.user?.role ?? null,
      e.action,
      e.entity,
      e.entityId,
      e.before === undefined ? null : JSON.stringify(e.before),
      e.after === undefined ? null : JSON.stringify(e.after),
      req?.ip ?? null,
      req?.headers['user-agent'] ?? null,
      e.actorName ?? req?.user?.name ?? null,
    ],
    db,
  )
}

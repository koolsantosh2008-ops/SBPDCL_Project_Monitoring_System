import pg from 'pg'
import { config } from './config.js'

// NUMERIC → number, DATE → 'YYYY-MM-DD' string (no timezone shifting)
pg.types.setTypeParser(1700, (v) => parseFloat(v))
pg.types.setTypeParser(20, (v) => parseInt(v, 10))
pg.types.setTypeParser(1082, (v) => v)

export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 })

export type Db = pg.Pool | pg.ClientBase

export async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = [], db: Db = pool): Promise<T[]> {
  const r = await db.query(sql, params)
  return r.rows as T[]
}

export async function one<T = Record<string, unknown>>(sql: string, params: unknown[] = [], db: Db = pool): Promise<T | undefined> {
  return (await q<T>(sql, params, db))[0]
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const out = await fn(c)
    await c.query('COMMIT')
    return out
  } catch (e) {
    await c.query('ROLLBACK')
    throw e
  } finally {
    c.release()
  }
}

// Collects positional parameters while building dynamic WHERE clauses.
export class Params {
  values: unknown[] = []
  add(v: unknown) {
    this.values.push(v)
    return `$${this.values.length}`
  }
}

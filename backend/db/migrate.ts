// Applies db/migrations/*.sql in filename order, once each.
//   npm run db:migrate            apply pending migrations
//   npm run db:migrate -- --reset DROP EVERYTHING, then apply (dev only)
import { readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import pg from 'pg'

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is not set')
const reset = process.argv.includes('--reset')

if (reset && process.env.NODE_ENV === 'production') throw new Error('Refusing to reset a production database')
if (reset && process.env.DB_TARGET === 'aws') throw new Error('Refusing to reset the AWS database from a dev machine')

const client = new pg.Client({ connectionString: url })
await client.connect()

if (reset) {
  console.log('⚠  Resetting database schema and local uploads')
  await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;')
  await rm(join(process.cwd(), process.env.UPLOAD_DIR ?? './uploads'), { recursive: true, force: true })
}

await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`)
const done = new Set((await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name))
const dir = join(import.meta.dirname, 'migrations')
const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()

for (const f of files) {
  if (done.has(f)) continue
  const sql = await readFile(join(dir, f), 'utf8')
  try {
    await client.query('BEGIN')
    await client.query(sql)
    await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [f])
    await client.query('COMMIT')
    console.log(`✔ applied ${f}`)
  } catch (e) {
    await client.query('ROLLBACK')
    console.error(`✘ failed ${f}`)
    throw e
  }
}
console.log('Migrations up to date')
await client.end()

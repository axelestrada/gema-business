import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import postgres from 'postgres'

const url = process.env.GEMA_MIGRATION_URL
if (!url)
	throw new Error(
		'Falta GEMA_MIGRATION_URL, conexión directa a PostgreSQL de desarrollo.',
	)
const root = new URL('../../supabase/migrations/', import.meta.url)
const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} })
try {
	const files = (await readdir(root))
		.filter((n) => /^[0-9]+_[a-z0-9_]+\.sql$/.test(n))
		.sort()
	await sql.begin(async (tx) => {
		await tx`select pg_advisory_xact_lock(75211381)`
		await tx`create schema if not exists gema_migrations`
		await tx`create table if not exists gema_migrations.history(name text primary key, checksum text not null, applied_at timestamptz not null default now())`
		for (const file of files) {
			const content = (await readFile(new URL(file, root), 'utf8')).replaceAll(
				'\r\n',
				'\n',
			)
			const checksum = createHash('sha256').update(content).digest('hex')
			const [existing] =
				await tx`select checksum from gema_migrations.history where name=${file}`
			if (existing) {
				if (existing.checksum !== checksum)
					throw new Error(`Migración modificada: ${file}`)
				continue
			}
			await tx.unsafe(content)
			await tx`insert into gema_migrations.history(name,checksum) values(${file},${checksum})`
			console.info('Preparada', file)
		}
	})
	console.info('Migraciones confirmadas')
} finally {
	await sql.end()
}

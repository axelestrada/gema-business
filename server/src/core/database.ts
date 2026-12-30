import postgres from 'postgres'

export type Value = string | boolean | number | null
export interface Database {
	query<T extends object>(statement: string, args?: Value[]): Promise<T[]>
	transaction<T>(work: (tx: Database) => Promise<T>): Promise<T>
}

export function database(url: string) {
	// Supavisor en modo transacción requiere deshabilitar las sentencias preparadas.
	const pool = postgres(url, {
		max: 10,
		prepare: false,
		connect_timeout: 8,
		idle_timeout: 30,
		connection: { application_name: 'gema-api', statement_timeout: 15000 },
	})
	const wrap = (client: Pick<postgres.Sql, 'unsafe'>): Database => ({
		async query<T extends object>(statement: string, args: Value[] = []) {
			// Las consultas se definen en los repositorios. Los valores viajan como parámetros.
			return Array.from(await client.unsafe<T[]>(statement, args))
		},
		async transaction<T>(work: (tx: Database) => Promise<T>): Promise<T> {
			if (client !== pool)
				throw new Error('No se admiten transacciones anidadas')
			const value = await pool.begin(async (sql) => ({
				result: await work(wrap(sql)),
			}))
			return value.result
		},
	})
	return { db: wrap(pool), close: () => pool.end({ timeout: 10 }) }
}

export class HttpError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
	) {
		super(code)
	}
}
export function required<T>(
	value: T | null | undefined,
	status = 403,
	code = 'forbidden',
): T {
	if (value == null) throw new HttpError(status, code)
	return value
}
export async function audit(
	tx: Database,
	actor: string,
	action: string,
	resource: string,
	business: string | null = null,
) {
	await tx.query(
		'insert into gema.audit(actor_id,business_id,action,resource_id) values($1,$2,$3,$4)',
		[actor, business, action, resource],
	)
}

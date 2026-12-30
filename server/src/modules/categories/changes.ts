import { z } from 'zod'
import { audit, type Database, HttpError } from '../../core/database.js'
import type { Access } from '../tenancy/access.js'

// Las vistas de PowerSync enviarán enteros SQLite y marcas UTC. El servidor fija negocio y fechas.
const fields = z.strictObject({
	name: z.string().trim().min(1).max(512),
	description: z.string().trim().max(8192).nullable().optional(),
	is_active: z.union([z.literal(0), z.literal(1)]),
	deleted: z.literal(0),
	created_at: z.iso.datetime({ offset: true }),
	updated_at: z.iso.datetime({ offset: true }),
})
export const change = z.discriminatedUnion('op', [
	z.strictObject({
		op: z.literal('PUT'),
		mutation: z.uuid(),
		id: z.uuid(),
		data: fields,
	}),
	z.strictObject({
		op: z.literal('PATCH'),
		mutation: z.uuid(),
		id: z.uuid(),
		data: fields
			.omit({ created_at: true, deleted: true })
			.partial()
			.extend({ deleted: z.literal(1).optional() })
			.refine(
				(v) =>
					v.name !== undefined ||
					v.description !== undefined ||
					v.is_active !== undefined ||
					v.deleted !== undefined,
			),
	}),
])
type Change = z.infer<typeof change>

export async function upload(tx: Database, access: Access, body: Change) {
	const { businessId, membershipId, accountId } = access
	const { id, op, mutation, data } = body
	const kind = op === 'PUT' ? 'created' : data.deleted ? 'deleted' : 'updated'
	const key = [
		businessId,
		membershipId,
		mutation,
		id,
		JSON.stringify({ op, data }),
	]
	const receipt = await tx.query(
		`insert into gema.receipts(business_id,membership_id,mutation_id,category_id,payload)
  values($1,$2,$3,$4,$5::jsonb) on conflict do nothing returning mutation_id`,
		key,
	)
	if (!receipt.length) {
		const prior = await tx.query(
			`select 1 from gema.receipts where business_id=$1 and membership_id=$2
     and mutation_id=$3 and category_id=$4 and payload=$5::jsonb`,
			key,
		)
		if (prior.length) return { accepted: true, replayed: true }
		throw new HttpError(409, 'mutation_reused')
	}
	const rows =
		op === 'PUT'
			? await tx.query(
					`insert into public.categories(id,business_id,name,description,is_active)
     values($1,$2,$3,$4,$5) on conflict do nothing returning id`,
					[id, businessId, data.name, data.description ?? null, data.is_active],
				)
			: await tx.query(
					`update public.categories set name=coalesce($3,name),
      description=case when $4::boolean then $5 else description end,
      is_active=coalesce($6,is_active), deleted=coalesce($7,deleted), updated_at=now()
     where id=$1 and business_id=$2 and deleted=0 returning id`,
					[
						id,
						businessId,
						data.name ?? null,
						Object.hasOwn(data, 'description'),
						data.description ?? null,
						data.is_active ?? null,
						data.deleted ?? null,
					],
				)
	if (!rows.length) throw new HttpError(409, 'category_conflict')
	await audit(tx, accountId, `category.${kind}`, id, businessId)
	return { accepted: true, replayed: false }
}

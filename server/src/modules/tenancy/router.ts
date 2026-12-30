import { type Request, Router } from 'express'
import { z } from 'zod'
import type { Config } from '../../core/config.js'
import {
	audit,
	type Database,
	HttpError,
	required,
} from '../../core/database.js'
import type { Changes } from '../../core/events.js'
import { authenticated, uuid } from '../../core/http.js'
import type { Identity, Verify } from '../../core/identity.js'
import { change, upload } from '../categories/changes.js'
import {
	type Access,
	authorize,
	input,
	membership,
	type Permission,
	scope,
	unlock,
} from './access.js'
import {
	assignment,
	businessName,
	claim,
	create,
	directory,
	invite,
	registerDevice,
	revoke,
	roleData,
	roleKey,
	teamQuery,
} from './directory.js'
import type { Tickets } from './tickets.js'

export function tenantRoutes(
	db: Database,
	verify: Verify,
	tickets: Tickets,
	config: Config,
	events: Changes,
) {
	const router = Router()
	const login = authenticated(db, verify)
	const base = '/businesses/:businessId'
	const tenant = (req: Request) => uuid(req.params.businessId)

	function guarded<T>(
		permission: Permission,
		work: (
			tx: Database,
			user: Identity,
			profile: Access,
			request: Request,
			expires: number,
		) => Promise<T>,
	) {
		return login(async (req, user) => {
			const ctx = scope(req)
			return db.transaction(async (tx) => {
				const access = await membership(tx, user, tenant(req), ctx, true)
				authorize(access, permission)
				const expires = await tickets.validate(ctx.ticket, access, user)
				return work(tx, user, access, req, expires)
			})
		})
	}
	router.get(
		'/session',
		login((_, user) => directory(db, user)),
	)
	router.post(
		'/businesses',
		login(async (req, user) => {
			const { name } = z.strictObject({ name: businessName }).parse(req.body)
			const result = await create(db, user, name, config)
			events.publish({ topic: 'businesses', business: result.id })
			return result
		}),
	)
	router.post(
		'/invitations/:id/accept',
		login((req, user) => claim(db, user, uuid(req.params.id))),
	)
	router.post(
		`${base}/installations`,
		login(async (req, user) => {
			const device = z
				.strictObject({
					installationId: z.uuid(),
					label: z.string().trim().min(1).max(120),
					platform: z.enum(['windows', 'android']),
				})
				.parse(req.body)
			const result = await registerDevice(db, user, tenant(req), device)
			events.publish({ topic: 'devices', business: tenant(req) })
			return result
		}),
	)
	router.post(
		`${base}/profile`,
		login(async (req, user) => {
			const profile = await unlock(
				db,
				user,
				tenant(req),
				scope(req),
				input.parse(req.body),
			)
			return tickets.issue(profile, user)
		}),
	)
	router.get(
		`${base}/members`,
		guarded('members.read', async (tx, _user, b) =>
			tx.query(teamQuery, [b.businessId]),
		),
	)
	router.post(
		`${base}/invitations`,
		guarded('members.write', (tx, user, b, req) =>
			invite(tx, user, b.businessId, assignment.parse(req.body), b.permissions),
		),
	)
	router.delete(
		`${base}/members/:id`,
		guarded('members.write', (tx, user, b, req) =>
			revoke(tx, user, b.businessId, uuid(req.params.id)),
		),
	)
	router.get(
		`${base}/roles`,
		guarded('members.read', (tx, _user, b) =>
			tx.query(
				'select key,name,to_json(permissions) as permissions from gema.roles where business_id=$1 order by key',
				[b.businessId],
			),
		),
	)
	router.put(
		`${base}/roles/:key`,
		guarded('roles.write', async (tx, user, b, req) => {
			if (b.roleKey !== 'owner') throw new HttpError(403, 'owner_required')
			const key = roleKey.parse(req.params.key)
			const role = roleData.parse(req.body)
			if (role.permissions.includes('roles.write'))
				throw new HttpError(403, 'owner_required')
			await tx.query(
				`insert into gema.roles(business_id,key,name,permissions)
    values($1,$2,$3,array(select jsonb_array_elements_text($4::jsonb)))
    on conflict(business_id,key) do update set permissions=excluded.permissions,name=excluded.name`,
				[
					b.businessId,
					key,
					role.name,
					JSON.stringify(Array.from(new Set(role.permissions))),
				],
			)
			await tx.query(
				'update gema.memberships set security_version=security_version+1 where business_id=$1 and role_key=$2',
				[b.businessId, key],
			)
			await audit(tx, user.id, 'role.saved', b.businessId, b.businessId)
			return { key }
		}),
	)
	router.patch(
		`${base}/members/:id`,
		guarded('roles.write', async (tx, user, b, req) => {
			if (b.roleKey !== 'owner') throw new HttpError(403, 'owner_required')
			const { role } = z.strictObject({ role: roleKey }).parse(req.body)
			const id = uuid(req.params.id)
			required(
				(
					await tx.query(
						`update gema.memberships set role_key=$3,security_version=security_version+1,updated_at=now()
    where business_id=$1 and id=$2 and role_key<>'owner' and status<>'revoked'
    and exists(select 1 from gema.roles where business_id=$1 and key=$3) returning id`,
						[b.businessId, id, role],
					)
				)[0],
			)
			await audit(tx, user.id, 'membership.role_changed', id, b.businessId)
			return { id }
		}),
	)
	router.patch(
		base,
		guarded('business.write', async (tx, user, b, req) => {
			const { name } = z.strictObject({ name: businessName }).parse(req.body)
			await tx.query('update gema.businesses set name=$1 where id=$2', [
				name,
				b.businessId,
			])
			await audit(tx, user.id, 'business.renamed', b.businessId, b.businessId)
			return { id: b.businessId }
		}),
	)
	router.delete(
		`${base}/devices/:id`,
		guarded('devices.write', async (tx, user, b, req) => {
			const id = uuid(req.params.id)
			required(
				(
					await tx.query(
						'update gema.devices set revoked_at=now() where installation_id=$1 and business_id=$2 and revoked_at is null returning installation_id',
						[id, b.businessId],
					)
				)[0],
			)
			await audit(tx, user.id, 'device.revoked', id, b.businessId)
			return { id }
		}),
	)
	router.post(
		`${base}/replication/token`,
		guarded('categories.read', (_tx, _user, b, _req, exp) =>
			tickets.credentials(b, exp),
		),
	)
	router.post(
		`${base}/categories/mutations`,
		guarded('categories.write', async (tx, _user, b, req) => {
			const result = await upload(tx, b, change.parse(req.body))
			return result
		}),
	)
	return router
}

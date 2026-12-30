import { Router } from 'express'
import { z } from 'zod'
import {
	audit,
	type Database,
	HttpError,
	required,
} from '../../core/database.js'
import type { Changes } from '../../core/events.js'
import { authenticated, staff, uuid } from '../../core/http.js'
import type { Verify } from '../../core/identity.js'
import { teamQuery } from '../tenancy/directory.js'

const license = z.strictObject({
	plan: z.enum(['free', 'pro']),
	state: z.enum(['active', 'trial', 'suspended']),
	deviceLimit: z.number().int().min(1).max(10000),
	expiresAt: z.iso.datetime({ offset: true }).nullable(),
})
const userState = z.strictObject({ suspended: z.boolean() })
const status = z.strictObject({ status: z.enum(['active', 'suspended']) })

export function administration(db: Database, verify: Verify, events: Changes) {
	const router = Router()
	const login = authenticated(db, verify)
	router.get(
		'/overview',
		login(async (req, user) => {
			await staff(db, user)
			const filter = z
				.string()
				.trim()
				.max(120)
				.default('')
				.parse(req.query.search)
			const page = z.coerce
				.number()
				.int()
				.min(1)
				.max(100000)
				.default(1)
				.parse(req.query.page)
			const [businesses, accounts, auditLog, totals] = await Promise.all([
				db.query(
					`select b.id,b.name,b.status,b.created_at as "createdAt",a.email as owner,l.plan,l.state,
     l.device_limit as "deviceLimit",l.expires_at as "expiresAt",
     (select count(*)::int from gema.devices d where d.business_id=b.id and d.revoked_at is null) as devices,
     (select count(*)::int from gema.memberships m where m.business_id=b.id and m.status='active') as users,
     (select count(*)::int from public.categories c where c.business_id=b.id and deleted=0) as categories
     from gema.businesses b join gema.entitlements l on l.business_id=b.id join gema.accounts a on a.id=b.owner_id
     where strpos(lower(b.name||' '||a.email),lower($1))>0
     order by b.created_at desc,b.id limit 25 offset $2`,
					[filter, (page - 1) * 25],
				),
				db.query(
					`select id,email,display_name as "displayName",suspended,last_seen_at as "lastSeenAt"
      from gema.accounts where strpos(lower(display_name||' '||email),lower($1))>0
      order by created_at desc,id limit 25 offset $2`,
					[filter, (page - 1) * 25],
				),
				db.query(`select t.id,t.action,t.created_at as "createdAt",a.email,b.name as business,t.resource_id as resource
      from gema.audit t join gema.accounts a on a.id=t.actor_id left join gema.businesses b on b.id=t.business_id
      order by t.created_at desc,t.id limit 40`),
				db.query(`select (select count(*)::int from gema.businesses) as businesses,
      (select count(*)::int from gema.accounts) as accounts,
      (select count(*)::int from gema.entitlements where state='active' and(expires_at is null or expires_at>now())) as licensed`),
			])
			return {
				operator: user.email,
				businesses,
				accounts,
				audit: auditLog,
				totals: totals[0],
			}
		}),
	)
	router.get(
		'/businesses/:id',
		login(async (req, user) => {
			await staff(db, user)
			const id = uuid(req.params.id)
			const team = await db.query(teamQuery, [id])
			const devices = await db.query(
				`select installation_id as id,label,platform,registered_at as "registeredAt",
     revoked_at as "revokedAt" from gema.devices where business_id=$1 order by registered_at desc`,
				[id],
			)
			return { team, devices }
		}),
	)
	router.put(
		'/businesses/:id/license',
		login(async (req, user) => {
			const id = uuid(req.params.id)
			const change = license.parse(req.body)
			await db.transaction(async (tx) => {
				await staff(tx, user, true)
				required(
					(
						await tx.query(
							'select 1 from gema.entitlements where business_id=$1 for update',
							[id],
						)
					)[0],
					404,
				)
				const [{ used } = { used: 0 }] = await tx.query<{ used: number }>(
					'select count(*)::int as used from gema.devices where business_id=$1 and revoked_at is null',
					[id],
				)
				if (used > change.deviceLimit) throw new HttpError(409, 'device_limit')
				await tx.query(
					`update gema.entitlements set state=$1,plan=$2,device_limit=$3,expires_at=$4,updated_at=now() where business_id=$5`,
					[change.state, change.plan, change.deviceLimit, change.expiresAt, id],
				)
				await audit(tx, user.id, `license.${change.state}`, id, id)
			})
			events.publish({ topic: 'entitlements', business: id })
			return { id }
		}),
	)
	router.patch(
		'/businesses/:id',
		login(async (req, user) => {
			const id = uuid(req.params.id)
			const body = status.parse(req.body)
			await db.transaction(async (tx) => {
				await staff(tx, user, true)
				required(
					(
						await tx.query(
							'update gema.businesses set status=$2 where id=$1 returning id',
							[id, body.status],
						)
					)[0],
					404,
				)
				await audit(tx, user.id, `business.${body.status}`, id, id)
			})
			events.publish({ topic: 'businesses', business: id })
			return { id }
		}),
	)
	router.patch(
		'/accounts/:id',
		login(async (req, user) => {
			const id = uuid(req.params.id)
			const body = userState.parse(req.body)
			await db.transaction(async (tx) => {
				await staff(tx, user, true)
				required(
					(
						await tx.query(
							`update gema.accounts a set suspended=$2 where id=$1 and
      not exists(select 1 from gema.administrators where account_id=a.id and enabled) returning id`,
							[id, body.suspended],
						)
					)[0],
				)
				await audit(
					tx,
					user.id,
					body.suspended ? 'account.disabled' : 'account.enabled',
					id,
				)
			})
			events.publish({ topic: 'accounts', business: null })
			return { id }
		}),
	)
	router.delete(
		'/businesses/:id/devices/:installation',
		login(async (req, user) => {
			const id = uuid(req.params.id)
			const installation = uuid(req.params.installation)
			await db.transaction(async (tx) => {
				await staff(tx, user, true)
				required(
					(
						await tx.query(
							'update gema.devices set revoked_at=now() where business_id=$1 and installation_id=$2 and revoked_at is null returning installation_id',
							[id, installation],
						)
					)[0],
				)
				await audit(tx, user.id, 'device.revoked', installation, id)
			})
			events.publish({ topic: 'devices', business: id })
			return { id: installation }
		}),
	)
	return router
}

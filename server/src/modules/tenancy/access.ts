import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { Request } from 'express'
import { z } from 'zod'
import { type Database, HttpError, required } from '../../core/database.js'
import type { Identity } from '../../core/identity.js'

export const grants = [
	'categories.read',
	'categories.write',
	'members.read',
	'members.write',
	'roles.write',
	'devices.write',
	'business.write',
] as const
export type Permission = (typeof grants)[number]
export interface Access {
	membershipId: string
	businessId: string
	roleKey: string
	permissions: Permission[]
	version: number
	deviceId: string
	accountId: string
	expiresAt: string | null
}
export interface Scope {
	membershipId: string
	deviceId: string
	ticket?: string
}
export function scope(req: Request): Scope {
	const membershipId = z.uuid().parse(req.get('x-membership-id'))
	const deviceId = z.uuid().parse(req.get('x-installation-id'))
	const ticket = req.get('x-profile-session')
	return { membershipId, deviceId, ...(ticket ? { ticket } : {}) }
}
export function authorize(access: Access, permission: Permission) {
	if (access.roleKey !== 'owner' && !access.permissions.includes(permission))
		throw new HttpError(403, 'permission_required')
}

export async function membership(
	tx: Database,
	user: Identity,
	id: string,
	scope: Scope,
	lock = false,
) {
	const sql = `select m.id as "membershipId",m.business_id as "businessId",m.role_key as "roleKey",
    to_json(r.permissions) as permissions,m.security_version as version,l.expires_at::text as "expiresAt",
    m.account_id as "accountId",d.installation_id as "deviceId"
    from gema.memberships m
    join gema.roles r on r.business_id=m.business_id and r.key=m.role_key
    join gema.businesses b on b.id=m.business_id
    join gema.accounts a on a.id=m.account_id
    join gema.entitlements l on l.business_id=b.id
    join gema.devices d on d.business_id=b.id and d.installation_id=$4
    where m.account_id=$1 and m.business_id=$2 and m.id=$3 and m.status='active' and b.status='active'
     and a.suspended=false and d.revoked_at is null and l.state in ('active','trial')
     and (l.expires_at is null or l.expires_at>now())`
	const statement = lock ? `${sql} for share of m,r,b,a,l,d` : sql
	return required(
		(
			await tx.query<Access>(statement, [
				user.id,
				id,
				scope.membershipId,
				scope.deviceId,
			])
		)[0],
		403,
		'profile_unavailable',
	)
}

const derive = promisify(scrypt)
const insecure = new Set(['0000', '1111', '1234', '2222', '3333', '4444'])
export const input = z.strictObject({
	pin: z.string().regex(/^[0-9]{4}$/),
	setup: z.boolean(),
})
type PinRow = { digest: Uint8Array; salt: Uint8Array; blocked: boolean }
export async function unlock(
	db: Database,
	actor: Identity,
	business: string,
	ctx: Scope,
	body: z.infer<typeof input>,
) {
	// El digesto se calcula fuera del bloqueo para que PIN y replicación no se bloqueen mutuamente.
	const profile = await membership(db, actor, business, ctx)
	const find =
		'select digest,salt,coalesce(locked_until>now(),false) as blocked from gema.pins where membership_id=$1'
	const previous = (await db.query<PinRow>(find, [profile.membershipId]))[0]
	if (previous?.blocked) throw new HttpError(423, 'profile_locked')
	if (
		(body.setup && (previous || insecure.has(body.pin))) ||
		(!body.setup && !previous)
	)
		throw new HttpError(403, 'pin_denied')
	const salt = previous ? Buffer.from(previous.salt) : randomBytes(16)
	const attempt = (await derive(body.pin, salt, 64)) as Buffer
	const ok =
		!previous ||
		(previous.digest.length === attempt.length &&
			timingSafeEqual(attempt, previous.digest))
	const flag = await db.transaction(async (tx) => {
		const current = await membership(tx, actor, business, ctx, true)
		if (body.setup) {
			const rows = await tx.query(
				`insert into gema.pins(membership_id,digest,salt)
      values($1,decode($2,'hex'),decode($3,'hex')) on conflict do nothing returning membership_id`,
				[current.membershipId, attempt.toString('hex'), salt.toString('hex')],
			)
			if (!rows.length) throw new HttpError(409, 'profile_exists')
		} else {
			const changed = await tx.query<{ blocked: boolean }>(
				`update gema.pins set
      failures=case when $2::boolean or failures>=4 then 0 else failures+1 end,
      locked_until=case when not $2 and failures>=4 then now()+interval '15 minutes' else null end,
      updated_at=now() where membership_id=$1 and digest=decode($3,'hex')
       and (locked_until is null or locked_until<=now())
       returning locked_until is not null as blocked`,
				[
					current.membershipId,
					ok,
					Buffer.from(required(previous).digest).toString('hex'),
				],
			)
			if (!changed.length || changed[0]?.blocked) return 'locked'
			if (!ok) return 'denied'
		}
		return current
	})
	if (flag === 'locked') throw new HttpError(423, 'profile_locked')
	if (flag === 'denied') throw new HttpError(403, 'pin_denied')
	return flag
}

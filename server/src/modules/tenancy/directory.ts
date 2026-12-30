import { z } from 'zod'
import type { Config } from '../../core/config.js'
import {
	audit,
	type Database,
	HttpError,
	required,
} from '../../core/database.js'
import type { Identity } from '../../core/identity.js'
import { grants } from './access.js'

export const businessName = z.string().trim().min(1).max(120)
export const roleKey = z
	.string()
	.regex(/^[a-z][a-z0-9_]{1,40}$/)
	.refine((k) => k !== 'owner')
export const roleData = z
	.strictObject({
		name: z.string().trim().min(1).max(80),
		permissions: z.array(z.enum(grants)).max(grants.length),
	})
	.refine((r) => r.permissions.includes('categories.read'))
export const assignment = z.strictObject({
	email: z.email().trim().toLowerCase(),
	role: roleKey,
})
export async function directory(db: Database, actor: Identity) {
	const businesses = await db.query(
		`select m.id as "membershipId",b.id as "businessId",b.name as "businessName",
 m.security_version as version,m.role_key as "roleKey",to_json(r.permissions) as permissions,b.status,l.state as license,l.plan,l.expires_at as "expiresAt",
 p.membership_id is null as "needsPin" from gema.memberships m
 join gema.businesses b on b.id=m.business_id join gema.roles r on r.business_id=b.id and r.key=m.role_key
 join gema.entitlements l on l.business_id=b.id left join gema.pins p on p.membership_id=m.id
 where m.account_id=$1 and m.status='active' order by b.name,b.id`,
		[actor.id],
	)
	const invitations = await db.query(
		`select m.id as "membershipId",b.name as "businessName"
  from gema.memberships m join gema.businesses b on b.id=m.business_id
  where m.status='invited' and m.email=$1 and b.status='active' order by b.name`,
		[actor.email],
	)
	return {
		account: { id: actor.id, email: actor.email },
		businesses,
		invitations,
	}
}
export async function create(
	db: Database,
	actor: Identity,
	name: string,
	settings: Pick<Config, 'GEMA_TRIAL_DAYS' | 'GEMA_TRIAL_DEVICES'>,
) {
	return db.transaction(async (tx) => {
		const business = required(
			(
				await tx.query<{ id: string }>(
					'insert into gema.businesses(name,owner_id) values($1,$2) returning id',
					[name, actor.id],
				)
			)[0],
		)
		const id = business.id
		const roles = [
			['owner', 'Propietario', grants],
			['admin', 'Administrador', grants.filter((p) => p !== 'roles.write')],
			['inventory', 'Inventario', ['categories.read', 'categories.write']],
			['cashier', 'Cajero', ['categories.read']],
			['readonly', 'Solo lectura', ['categories.read']],
		] as const
		for (const [key, label, items] of roles) {
			await tx.query(
				`insert into gema.roles(business_id,key,name,permissions)
       values($1,$2,$3,array(select jsonb_array_elements_text($4::jsonb)))`,
				[id, key, label, JSON.stringify(items)],
			)
		}
		await tx.query(
			`insert into gema.memberships(business_id,account_id,email,role_key,status)
     values($1,$2,$3,'owner','active')`,
			[id, actor.id, actor.email],
		)
		await tx.query(
			`insert into gema.entitlements(business_id,plan,state,device_limit,expires_at)
    values($1,'pro',$2,$3,now()+$4::int*interval '1 day')`,
			[
				id,
				settings.GEMA_TRIAL_DAYS ? 'trial' : 'suspended',
				settings.GEMA_TRIAL_DEVICES,
				settings.GEMA_TRIAL_DAYS,
			],
		)
		await audit(tx, actor.id, 'business.created', id, id)
		return { id }
	})
}
export async function claim(db: Database, user: Identity, id: string) {
	return db.transaction(async (tx) => {
		const row = required(
			(
				await tx.query<{ business_id: string }>(
					`update gema.memberships set account_id=$2,status='active',updated_at=now()
   where id=$1 and email=$3 and account_id is null and status='invited' returning business_id`,
					[id, user.id, user.email],
				)
			)[0],
		)
		await audit(tx, user.id, 'membership.claimed', id, row.business_id)
		return { id }
	})
}
export async function registerDevice(
	db: Database,
	user: Identity,
	tenant: string,
	device: { installationId: string; label: string; platform: string },
) {
	return db.transaction(async (tx) => {
		const entitlement = required(
			(
				await tx.query<{ device_limit: number }>(
					`select l.device_limit
  from gema.entitlements l join gema.businesses b on b.id=l.business_id
  join gema.memberships m on m.business_id=b.id where m.account_id=$1 and m.status='active'
    and b.id=$2 and b.status='active' and l.state in ('trial','active')
    and (l.expires_at is null or l.expires_at>now()) for update of l`,
					[user.id, tenant],
				)
			)[0],
			403,
			'license_required',
		)
		const registered = (
			await tx.query<{ revoked_at: Date | null }>(
				'select revoked_at from gema.devices where business_id=$1 and installation_id=$2',
				[tenant, device.installationId],
			)
		)[0]
		if (registered?.revoked_at) throw new HttpError(403, 'device_revoked')
		if (registered) return { id: device.installationId }
		const count = required(
			(
				await tx.query<{ used: number }>(
					'select count(*)::int as used from gema.devices where business_id=$1 and revoked_at is null',
					[tenant],
				)
			)[0],
		)
		if (count.used >= entitlement.device_limit)
			throw new HttpError(409, 'device_limit')
		await tx.query(
			`insert into gema.devices(business_id,installation_id,label,platform,registered_by)
 values($1,$2,$3,$4,$5)`,
			[tenant, device.installationId, device.label, device.platform, user.id],
		)
		await audit(tx, user.id, 'device.enrolled', device.installationId, tenant)
		return { id: device.installationId }
	})
}

export const teamQuery = `select m.id as "membershipId",m.email,m.role_key as "roleKey",m.status,
 to_json(r.permissions) as permissions,m.account_id as "accountId",m.updated_at as "updatedAt"
 from gema.memberships m join gema.roles r on r.business_id=m.business_id and r.key=m.role_key
 where m.business_id=$1 and m.status<>'revoked' order by m.email`

export async function invite(
	tx: Database,
	user: Identity,
	tenant: string,
	body: z.infer<typeof assignment>,
	allowed: readonly string[],
) {
	if (body.email === user.email) throw new HttpError(409, 'use_another_email')
	const member = required(
		(
			await tx.query<{ id: string }>(
				`insert into gema.memberships(business_id,email,role_key,status)
   select business_id,$2,key,'invited' from gema.roles where business_id=$1 and key=$3
     and permissions <@ array(select jsonb_array_elements_text($4::jsonb)) returning id`,
				[tenant, body.email, body.role, JSON.stringify(allowed)],
			)
		)[0],
		422,
		'invalid_role',
	)
	await audit(tx, user.id, 'membership.invited', member.id, tenant)
	return member
}
export async function revoke(
	tx: Database,
	user: Identity,
	tenant: string,
	id: string,
) {
	required(
		(
			await tx.query(
				`update gema.memberships set status='revoked',security_version=security_version+1,updated_at=now()
 where business_id=$1 and id=$2 and status<>'revoked' and role_key<>'owner' and account_id is distinct from $3
 returning id`,
				[tenant, id, user.id],
			)
		)[0],
	)
	await audit(tx, user.id, 'membership.revoked', id, tenant)
	return { id }
}

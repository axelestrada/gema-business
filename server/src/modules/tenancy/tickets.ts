import { jwtVerify, SignJWT } from 'jose'
import { HttpError } from '../../core/database.js'
import type { Identity } from '../../core/identity.js'
import type { Access } from './access.js'

export function sessionPolicy(
	powerKey: Uint8Array,
	kid: string,
	profileKey: Uint8Array,
) {
	function expires(profile: Access, now: number) {
		return Math.min(
			now + 28800,
			profile.expiresAt
				? Math.floor(Date.parse(profile.expiresAt) / 1000)
				: Infinity,
		)
	}
	async function issue(profile: Access, actor: Identity) {
		const verified = Math.floor(Date.now() / 1000)
		const until = expires(profile, verified)
		if (!Number.isSafeInteger(until) || until <= verified)
			throw new HttpError(403, 'license_expired')
		const ticket = await new SignJWT({
			membership: profile.membershipId,
			business: profile.businessId,
			version: profile.version,
			installation: profile.deviceId,
			sid: actor.session,
		})
			.setProtectedHeader({ alg: 'HS256', typ: 'gema-profile+jwt' })
			.setAudience('gema-pos')
			.setSubject(actor.id)
			.setIssuedAt(verified)
			.setExpirationTime(until)
			.sign(profileKey)
		return { ticket, verified, until }
	}
	async function validate(
		ticket: string | undefined,
		profile: Access,
		actor: Identity,
	) {
		if (!ticket) throw new HttpError(403, 'profile_required')
		const { payload } = await jwtVerify(ticket, profileKey, {
			algorithms: ['HS256'],
			typ: 'gema-profile+jwt',
			audience: 'gema-pos',
			subject: actor.id,
			requiredClaims: ['iat', 'exp'],
		}).catch(() => {
			throw new HttpError(403, 'profile_expired')
		})
		if (
			payload.business !== profile.businessId ||
			payload.membership !== profile.membershipId ||
			payload.version !== profile.version ||
			payload.installation !== profile.deviceId ||
			payload.sid !== actor.session ||
			!payload.exp
		)
			throw new HttpError(403, 'profile_revoked')
		return payload.exp
	}
	async function credentials(access: Access, expiry: number) {
		const now = Math.floor(Date.now() / 1000)
		const end = Math.min(now + 300, expiry, expires(access, now))
		if (end <= now) throw new HttpError(403, 'profile_expired')
		const token = await new SignJWT({
			business_id: access.businessId,
			membership_id: access.membershipId,
		})
			.setProtectedHeader({ alg: 'HS256', kid })
			.setSubject(access.accountId)
			.setAudience('powersync')
			.setIssuedAt(now)
			.setExpirationTime(end)
			.sign(powerKey)
		return { token }
	}
	return { issue, validate, credentials }
}
export type Tickets = ReturnType<typeof sessionPolicy>

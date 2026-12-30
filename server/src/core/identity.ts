import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose'
import { z } from 'zod'
import { type Database, HttpError } from './database.js'

export interface Identity {
	id: string
	email: string
	displayName: string
	session: string
}
export type Verify = (bearer: string) => Promise<Identity>
export const bearer = (header?: string) => {
	const parts = /^Bearer ([^\s]+)$/i.exec(header ?? '')
	if (!parts?.[1]) throw new HttpError(401, 'auth_required')
	return parts[1]
}

const claims = z.object({
	sub: z.uuid(),
	email: z.email(),
	session_id: z.uuid(),
	role: z.literal('authenticated'),
	is_anonymous: z.literal(false).optional(),
	app_metadata: z.object({ provider: z.literal('google') }),
	user_metadata: z
		.object({ full_name: z.string().max(256).optional() })
		.optional(),
})

export function supabaseVerifier(base: string, keys?: JWTVerifyGetKey): Verify {
	const issuer = `${base}/auth/v1`
	const jwks =
		keys ?? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`))
	return async (token) => {
		const verified = await jwtVerify(token, jwks, {
			issuer,
			audience: 'authenticated',
			algorithms: ['ES256', 'RS256'],
			requiredClaims: ['iat', 'exp', 'sub'],
		}).catch(() => {
			throw new HttpError(401, 'invalid_identity')
		})
		const result = claims.safeParse(verified.payload)
		if (!result.success) throw new HttpError(401, 'unverified_identity')
		const { sub, email, user_metadata, session_id } = result.data
		return {
			id: sub,
			email: email.trim().toLowerCase(),
			displayName: user_metadata?.full_name?.trim() || email,
			session: session_id,
		}
	}
}

export async function resolveAccount(db: Database, user: Identity) {
	const rows = await db.query<{ suspended: boolean }>(
		`
   insert into gema.accounts(id,email,display_name) values($1,$2,$3)
   on conflict(id) do update set email=excluded.email,display_name=excluded.display_name,last_seen_at=now()
   where accounts.email is distinct from excluded.email or accounts.display_name is distinct from excluded.display_name
     or accounts.last_seen_at<now()-interval '5 minutes'
   returning suspended`,
		[user.id, user.email, user.displayName],
	)
	const row =
		rows[0] ??
		(
			await db.query<{ suspended: boolean }>(
				'select suspended from gema.accounts where id=$1',
				[user.id],
			)
		)[0]
	if (!row || row.suspended) throw new HttpError(403, 'account_disabled')
}

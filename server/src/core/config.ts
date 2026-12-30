import { z } from 'zod'

const httpsUrl = z
	.url()
	.refine((v) => {
		const url = new URL(v)
		return (
			!url.username &&
			!url.password &&
			!url.search &&
			!url.hash &&
			(url.protocol === 'https:' ||
				(url.protocol === 'http:' &&
					['127.0.0.1', 'localhost'].includes(url.hostname)))
		)
	})
	.transform((v) => v.replace(/\/$/, ''))
const settings = z.object({
	PORT: z.coerce.number().int().positive().max(65535).default(3200),
	SUPABASE_URL: httpsUrl,
	GEMA_PROFILE_KEY_BASE64: z
		.base64()
		.transform((x) => Buffer.from(x, 'base64'))
		.refine((v) => v.length >= 32),
	GEMA_POSTGRES_URL: z
		.url()
		.refine(
			(v) => v.startsWith('postgres://') || v.startsWith('postgresql://'),
		),
	GEMA_SYNC_KEY_BASE64: z
		.base64()
		.transform((x) => Buffer.from(x, 'base64'))
		.refine((v) => v.length >= 32),
	GEMA_SYNC_KID: z.string().min(1).default('gema-v1'),
	GEMA_ADMIN_ORIGIN: httpsUrl.transform((s) => new URL(s).origin),
	GEMA_TRIAL_DAYS: z.coerce.number().int().min(0).max(365).default(0),
	GEMA_TRIAL_DEVICES: z.coerce.number().int().min(1).max(10000).default(1),
	GEMA_TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(8).default(0),
})
export function configuration(env: NodeJS.ProcessEnv) {
	const result = settings.safeParse(env)
	if (!result.success)
		throw new Error(
			'Configuración incompleta: ' +
				result.error.issues.map((i) => i.path.join('.')).join(', '),
		)
	if (
		result.data.GEMA_PROFILE_KEY_BASE64.equals(result.data.GEMA_SYNC_KEY_BASE64)
	)
		throw new Error('Usa claves independientes para perfiles y PowerSync')
	return result.data
}
export type Config = ReturnType<typeof configuration>

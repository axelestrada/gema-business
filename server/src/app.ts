import cors from 'cors'
import express from 'express'
import { rateLimit } from 'express-rate-limit'
import helmet from 'helmet'
import type { Config } from './core/config.js'
import { type Database, HttpError } from './core/database.js'
import { Changes } from './core/events.js'
import { context, failure, staff } from './core/http.js'
import { bearer, resolveAccount, type Verify } from './core/identity.js'
import { administration } from './modules/admin/router.js'
import { tenantRoutes } from './modules/tenancy/router.js'
import { sessionPolicy } from './modules/tenancy/tickets.js'

export function createApp(db: Database, config: Config, verify: Verify) {
	const api = express()
	const events = new Changes()
	const tickets = sessionPolicy(
		config.GEMA_SYNC_KEY_BASE64,
		config.GEMA_SYNC_KID,
		config.GEMA_PROFILE_KEY_BASE64,
	)
	api.disable('x-powered-by')
	api.set('trust proxy', config.GEMA_TRUST_PROXY_HOPS)
	api.use(
		context,
		helmet(),
		cors({
			origin: config.GEMA_ADMIN_ORIGIN,
			methods: ['GET', 'POST', 'DELETE', 'PUT', 'PATCH'],
		}),
	)
	api.use(express.json({ limit: '64kb', strict: true }))
	api.get('/health/live', (_req, res) => {
		res.json({ ok: true })
	})
	api.get('/health/ready', async (_req, res) => {
		await db.query('select 1 from gema.accounts limit 1')
		res.send({ ok: true })
	})
	api.use(
		'/api',
		rateLimit({
			limit: 600,
			windowMs: 60000,
			standardHeaders: 'draft-8',
			legacyHeaders: false,
		}),
	)
	api.post(
		'/api/businesses/:id/profile',
		rateLimit({
			limit: 30,
			windowMs: 60000,
			legacyHeaders: false,
			standardHeaders: true,
		}),
	)
	api.use('/api', tenantRoutes(db, verify, tickets, config, events))
	api.use('/api/admin', administration(db, verify, events))
	// El canal transmite invalidaciones sin datos del negocio. El panel vuelve a autorizar cada lectura.
	api.get('/api/admin/changes', async (req, res) => {
		const actor = await verify(bearer(req.headers.authorization))
		await resolveAccount(db, actor)
		await staff(db, actor)
		res.writeHead(200, {
			'Content-Type': 'text/event-stream',
			'X-Accel-Buffering': 'no',
		})
		res.write(':ready\n\n')
		const stop = events.listen(() => {
			res.write('data: invalidate\n\n')
		})
		const timer = setTimeout(() => res.end(), 60000)
		res.on('close', () => {
			clearTimeout(timer)
			stop()
		})
	})
	api.use(() => {
		throw new HttpError(404, 'not_found')
	})
	api.use(failure)
	return api
}

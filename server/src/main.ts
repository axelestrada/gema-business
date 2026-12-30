import { createApp } from './app.js'
import { configuration } from './core/config.js'
import { database } from './core/database.js'
import { supabaseVerifier } from './core/identity.js'

const config = configuration(process.env)
const { db, close } = database(config.GEMA_POSTGRES_URL)
const app = createApp(db, config, supabaseVerifier(config.SUPABASE_URL))
const server = app.listen(config.PORT, () =>
	console.info(`Gema API · puerto ${config.PORT}`),
)
server.requestTimeout = 30000
server.headersTimeout = 15000
async function stop() {
	server.close()
	await new Promise<void>((resolve) => server.once('close', () => resolve()))
	await close()
}
process.once('SIGTERM', () => void stop())
process.once('SIGINT', () => void stop())

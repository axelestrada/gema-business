import { strict as assert } from 'node:assert'
import { randomBytes, randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import test, { after, before } from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { generateKeyPair, jwtVerify, SignJWT } from 'jose'
import request from 'supertest'
import { detail, overview } from '../../admin/src/contracts.js'
import { createApp } from '../src/app.js'
import { configuration } from '../src/core/config.js'
import { type Database, HttpError, type Value } from '../src/core/database.js'
import { type Identity, supabaseVerifier } from '../src/core/identity.js'

// PGlite ejecuta SQL de PostgreSQL en memoria. Solo se sustituye la frontera de identidad HTTP.
const pg = new PGlite()
const actor = (email: string): Identity => ({
	email,
	id: randomUUID(),
	displayName: email,
	session: randomUUID(),
})
const users = {
	ana: actor('ana@example.org'),
	leo: actor('leo@example.org'),
	sol: actor('sol@example.org'),
	ops: actor('ops@example.org'),
}
const config = configuration({
	SUPABASE_URL: 'https://project.supabase.co',
	GEMA_POSTGRES_URL: 'postgres://localhost/gema_test',
	GEMA_ADMIN_ORIGIN: 'http://localhost:5174',
	GEMA_SYNC_KEY_BASE64: randomBytes(32).toString('base64'),
	GEMA_PROFILE_KEY_BASE64: randomBytes(32).toString('base64'),
	GEMA_TRIAL_DAYS: '5',
	GEMA_TRIAL_DEVICES: '1',
})
function harness(connection: Pick<PGlite, 'query'>): Database {
	return {
		async query<T extends object>(statement: string, args: Value[] = []) {
			return (await connection.query<T>(statement, args)).rows
		},
		async transaction<T>(work: (tx: Database) => Promise<T>): Promise<T> {
			return pg.transaction(async (tx) => work(harness(tx)))
		},
	}
}
const db = harness(pg)
const app = createApp(db, config, async (key) => {
	const identity = Object.values(users).find((u) => u.id === key)
	if (!identity) throw new HttpError(401, 'invalid_identity')
	return identity
})
function asUser(who: Identity) {
	return { Authorization: `Bearer ${who.id}` }
}
const api = request(app)
before(async () => {
	const dir = new URL('../../supabase/migrations/', import.meta.url)
	for (const path of (await readdir(dir)).sort()) {
		if (!path.endsWith('.sql')) continue
		await pg.exec(await readFile(new URL(path, dir), 'utf8'))
	}
	await api.get('/api/session').set(asUser(users.ops)).expect(200)
	await db.query('insert into gema.administrators(account_id) values($1)', [
		users.ops.id,
	])
})
after(async () => {
	await pg.close()
})
type Shop = { businessId: string; membershipId: string; roleKey: string }
async function getShop(user: Identity, id: string): Promise<Shop> {
	const identity = await api.get('/api/session').set(asUser(user)).expect(200)
	const body = identity.body
	assert.ok(Array.isArray(body.invitations))
	assert.equal(body.account.email, user.email)
	const business = body.businesses.find((b: Shop) => b.businessId === id)
	assert.ok(Array.isArray(business.permissions))
	for (const key of [
		'membershipId',
		'businessId',
		'businessName',
		'roleKey',
		'status',
		'license',
		'plan',
	])
		assert.equal(typeof business[key], 'string', key)
	assert.equal(typeof business.version, 'number')
	assert.equal(typeof business.needsPin, 'boolean')
	return business
}
async function createShop(user: Identity, label: string) {
	const created = await api
		.post('/api/businesses')
		.set(asUser(user))
		.send({ name: label })
		.expect(200)
	return getShop(user, created.body.id)
}
async function enroll(user: Identity, b: Shop, device = randomUUID()) {
	const base = `/api/businesses/${b.businessId}`
	const headers = {
		...asUser(user),
		'x-membership-id': b.membershipId,
		'x-installation-id': device,
	}
	await api
		.post(`${base}/installations`)
		.set(headers)
		.send({ installationId: device, label: 'Mostrador', platform: 'windows' })
		.expect(200)
	const login = await api
		.post(`${base}/profile`)
		.set(headers)
		.send({ pin: '6382', setup: true })
		.expect(200)
	return {
		base,
		device,
		headers: { ...headers, 'x-profile-session': login.body.ticket },
	}
}

test('la API solo acepta identidades Google emitidas por el proyecto esperado', async () => {
	await api.get('/api/session').expect(401)
	await api.get('/api/session').set('Authorization', 'Bearer fake').expect(401)
	const keys = await generateKeyPair('ES256')
	const issuer = `${config.SUPABASE_URL}/auth/v1`
	const verify = supabaseVerifier(
		config.SUPABASE_URL,
		async () => keys.publicKey,
	)
	const sign = (email: string, audience: string) =>
		new SignJWT({
			role: 'authenticated',
			session_id: randomUUID(),
			email,
			app_metadata: { provider: 'google' },
		})
			.setProtectedHeader({ alg: 'ES256' })
			.setIssuer(issuer)
			.setSubject(users.ana.id)
			.setAudience(audience)
			.setIssuedAt()
			.setExpirationTime('10m')
			.sign(keys.privateKey)
	assert.equal(
		(await verify(await sign(users.ana.email, 'authenticated'))).id,
		users.ana.id,
	)
	await assert.rejects(verify(await sign(users.ana.email, 'powersync')))
})

test('alta, licencia y dispositivo: cupo, vencimiento y revocación', async () => {
	const shop = await createShop(users.ana, 'Mercado')
	const { headers, base, device } = await enroll(users.ana, shop)
	await api
		.post(`${base}/installations`)
		.set(asUser(users.ana))
		.send({
			installationId: randomUUID(),
			label: 'Móvil',
			platform: 'android',
		})
		.expect(409)
	await api.get('/api/admin/overview').set(asUser(users.ana)).expect(403)
	const summary = await api
		.get('/api/admin/overview')
		.set(asUser(users.ops))
		.expect(200)
	const panel = overview.parse(summary.body)
	assert.equal(panel.operator, users.ops.email)
	assert.ok(panel.businesses.some((b) => b.id === shop.businessId))
	const info = await api
		.get(`/api/admin/businesses/${shop.businessId}`)
		.set(asUser(users.ops))
		.expect(200)
	assert.ok(detail.parse(info.body).devices.some((d) => d.id === device))
	const endpoint = `/api/admin/businesses/${shop.businessId}`
	await api
		.put(`${endpoint}/license`)
		.set(asUser(users.ops))
		.send({ plan: 'pro', state: 'active', deviceLimit: 2, expiresAt: null })
		.expect(200)
	await api.post(`${base}/replication/token`).set(headers).send({}).expect(200)
	await api
		.delete(`${endpoint}/devices/${device}`)
		.set(asUser(users.ops))
		.expect(200)
	await api.post(`${base}/replication/token`).set(headers).send({}).expect(403)
	await api.get(endpoint).set(asUser(users.ops)).expect(200)
})

test('una mutación repetida es idempotente y un negocio nunca escribe en otro', async () => {
	const tea = await createShop(users.ana, 'Té')
	const bread = await createShop(users.ana, 'Pan')
	const a = await enroll(users.ana, tea)
	const b = await enroll(users.ana, bread)
	const id = randomUUID(),
		mutation = randomUUID()
	const now = new Date().toISOString()
	const item = {
		id,
		mutation,
		op: 'PUT',
		data: {
			name: 'Negro',
			is_active: 1,
			deleted: 0,
			created_at: now,
			updated_at: now,
		},
	}
	const send = (ctx: typeof a, body: unknown) =>
		api
			.post(`${ctx.base}/categories/mutations`)
			.set(ctx.headers)
			.send(body as object)
	const create = await send(a, item).expect(200)
	assert.equal(create.body.replayed, false)
	assert.equal((await send(a, item).expect(200)).body.replayed, true)
	await send(a, { ...item, data: { ...item.data, name: 'Otro' } }).expect(409)
	await send(a, {
		...item,
		data: { ...item.data, business_id: bread.businessId },
	}).expect(422)
	const edit = {
		op: 'PATCH',
		mutation: randomUUID(),
		id,
		data: { description: 'Sin azúcar' },
	}
	await send(b, edit).expect(409)
	const chk = await db.query(
		'select 1 from gema.receipts where mutation_id=$1',
		[edit.mutation],
	)
	assert.equal(chk.length, 0)
	await send(a, edit).expect(200)
	await send(a, {
		...edit,
		mutation: randomUUID(),
		data: { is_active: 0 },
	}).expect(200)
	const rows = await db.query(
		'select name,description,is_active,business_id from public.categories where id=$1',
		[id],
	)
	assert.deepEqual(rows, [
		{
			name: 'Negro',
			description: 'Sin azúcar',
			is_active: 0,
			business_id: tea.businessId,
		},
	])
	await send(a, {
		...edit,
		mutation: randomUUID(),
		data: { deleted: 1 },
	}).expect(200)
	await send(a, { ...edit, mutation: randomUUID() }).expect(409)
	const { body } = await api
		.post(`${a.base}/replication/token`)
		.set(a.headers)
		.send({})
		.expect(200)
	const result = await jwtVerify(body.token, config.GEMA_SYNC_KEY_BASE64, {
		audience: 'powersync',
	})
	assert.equal(result.payload.business_id, tea.businessId)
	assert.equal(result.payload.sub, users.ana.id)
	await api
		.post(`${b.base}/replication/token`)
		.set({ ...b.headers, 'x-profile-session': a.headers['x-profile-session'] })
		.send({})
		.expect(403)
	await api
		.post(`${a.base}/replication/token`)
		.set({ ...a.headers, ...asUser(users.leo) })
		.send({})
		.expect(403)
})

test('invitación vinculada al correo verificado, permisos, revocación de sesiones y bloqueo de PIN', async () => {
	const shop = await createShop(users.ana, 'Café')
	const a = await enroll(users.ana, shop)
	const req = await api
		.post(`${a.base}/invitations`)
		.set(a.headers)
		.send({ email: users.sol.email, role: 'readonly' })
		.expect(200)
	const claim = `/api/invitations/${req.body.id}/accept`
	await api.post(claim).set(asUser(users.leo)).send({}).expect(403)
	await api.post(claim).set(asUser(users.sol)).send({}).expect(200)
	const b = await enroll(
		users.sol,
		await getShop(users.sol, shop.businessId),
		a.device,
	)
	await api.get(`${a.base}/members`).set(b.headers).expect(403)
	await api
		.post(`${b.base}/categories/mutations`)
		.set(b.headers)
		.send({})
		.expect(403)
	await api
		.post(`${b.base}/replication/token`)
		.set(b.headers)
		.send({})
		.expect(200)
	await api
		.delete(`${a.base}/members/${req.body.id}`)
		.set(a.headers)
		.expect(200)
	await api
		.post(`${b.base}/replication/token`)
		.set(b.headers)
		.send({})
		.expect(403)
	for (let n = 1; n <= 5; n++)
		await api
			.post(`${a.base}/profile`)
			.set(a.headers)
			.send({ pin: '7352', setup: false })
			.expect(n < 5 ? 403 : 423)
	await api
		.post(`${a.base}/profile`)
		.set(a.headers)
		.send({ pin: '6382', setup: false })
		.expect(423)
})

test('el propietario configura los permisos y la API protege los privilegios reservados', async () => {
	const shop = await createShop(users.ana, 'Permisos')
	const { base, headers } = await enroll(users.ana, shop)
	const role = `${base}/roles/readonly`
	await api
		.put(role)
		.set(headers)
		.send({ name: 'Lectura', permissions: ['categories.read', 'roles.write'] })
		.expect(403)
	await api
		.put(role)
		.set(headers)
		.send({ name: 'Lectura', permissions: ['categories.write'] })
		.expect(422)
	await api
		.put(role)
		.set(headers)
		.send({ name: 'Lectura', permissions: ['categories.read'] })
		.expect(200)
	const catalog = await api.get(`${base}/roles`).set(headers).expect(200)
	assert.ok(
		catalog.body.some(
			(r: { key: string; name: string }) =>
				r.key === 'readonly' && r.name === 'Lectura',
		),
	)
})

test('el perfil pierde vigencia en cuanto cambia la versión de su rol', async () => {
	const shop = await createShop(users.ana, 'Seguridad')
	const a = await enroll(users.ana, shop)
	const invitation = await api
		.post(`${a.base}/invitations`)
		.set(a.headers)
		.send({ email: users.sol.email, role: 'readonly' })
		.expect(200)
	await api
		.post(`/api/invitations/${invitation.body.id}/accept`)
		.set(asUser(users.sol))
		.send({})
		.expect(200)
	const b = await enroll(
		users.sol,
		await getShop(users.sol, shop.businessId),
		a.device,
	)
	const token = () =>
		api.post(`${b.base}/replication/token`).set(b.headers).send({})
	await token().expect(200)
	await api
		.put(`${a.base}/roles/readonly`)
		.set(a.headers)
		.send({
			name: 'Consulta',
			permissions: ['categories.read', 'members.read'],
		})
		.expect(200)
	await token().expect(403)
	await api.get(`${b.base}/members`).set(b.headers).expect(403)
})

test('el panel, la API y la réplica usan permisos de PostgreSQL distintos', async () => {
	await pg.exec(
		'create role anon; create role authenticated; create role gema_api; create role gema_sync;',
	)
	const script = await readFile(
		new URL('../../infra/permissions.sql', import.meta.url),
		'utf8',
	)
	await pg.exec(script)
	const rights = await db.query(`select
  has_table_privilege('anon','public.categories','select') as anonymous,
  has_table_privilege('authenticated','public.categories','insert') as browser,
  has_column_privilege('gema_api','gema.administrators','enabled','update') as elevate,
  has_table_privilege('gema_api','public.categories','update') as write,
  has_table_privilege('gema_sync','public.categories','select') as replicate,
  has_table_privilege('gema_sync','public.categories','update') as alter_replica,
  has_schema_privilege('gema_sync','gema','usage') as private_access`)
	assert.deepEqual(rights, [
		{
			anonymous: false,
			browser: false,
			elevate: false,
			write: true,
			replicate: true,
			alter_replica: false,
			private_access: false,
		},
	])
	await pg.transaction(async (tx) => {
		await tx.exec('set local role gema_api')
		await tx.query('select 1 from public.categories limit 1')
		await tx.query('select 1 from gema.accounts limit 1')
	})

	await pg.exec('set role gema_api')
	try {
		const shop = await createShop(users.ana, 'Tienda sin privilegios elevados')
		const { base, headers } = await enroll(users.ana, shop)
		const endpoint = `/api/admin/businesses/${shop.businessId}`
		await api
			.put(`${endpoint}/license`)
			.set(asUser(users.ops))
			.send({ plan: 'pro', state: 'active', deviceLimit: 2, expiresAt: null })
			.expect(200)
		await api
			.post(`${base}/replication/token`)
			.set(headers)
			.send({})
			.expect(200)
		await api
			.post(`${base}/categories/mutations`)
			.set(headers)
			.send({
				op: 'PUT',
				id: randomUUID(),
				mutation: randomUUID(),
				data: {
					name: 'Persistencia',
					is_active: 1,
					deleted: 0,
					created_at: new Date().toISOString(),
					updated_at: new Date().toISOString(),
				},
			})
			.expect(200)
	} finally {
		await pg.exec('reset role')
	}
})

import { randomUUID } from 'node:crypto'
import type {
	ErrorRequestHandler,
	NextFunction,
	Request,
	Response,
} from 'express'
import { z } from 'zod'
import { type Database, HttpError, required } from './database.js'
import {
	bearer,
	type Identity,
	resolveAccount,
	type Verify,
} from './identity.js'

export type Endpoint = (request: Request, actor: Identity) => Promise<unknown>
export function authenticated(db: Database, verify: Verify) {
	return (operation: Endpoint) => async (request: Request, reply: Response) => {
		const actor = await verify(bearer(request.headers.authorization))
		await resolveAccount(db, actor)
		const result = await operation(request, actor)
		reply.send(result)
	}
}

export const uuid = (value: unknown) => z.uuid().parse(value)
export function context(_request: Request, res: Response, next: NextFunction) {
	res.setHeader('Cache-Control', 'no-store')
	res.locals.trace = randomUUID()
	res.setHeader('X-Request-ID', String(res.locals.trace))
	next()
}
export const failure: ErrorRequestHandler = (
	error: unknown,
	_request,
	reply,
	_next,
) => {
	let status = 500
	let code = 'internal'
	if (error instanceof HttpError) {
		status = error.status
		code = error.code
	} else if (error instanceof z.ZodError) {
		status = 422
		code = 'invalid_input'
	} else if (
		error instanceof Error &&
		'code' in error &&
		error.code === '23505'
	) {
		status = 409
		code = 'duplicate'
	} else if (
		error instanceof Error &&
		'status' in error &&
		[400, 413, 415].includes(Number(error.status))
	) {
		status = Number(error.status)
		code = 'invalid_request'
	}
	if (status >= 500) console.error({ trace: reply.locals.trace, code })
	reply.status(status).json({ code, trace: reply.locals.trace })
}

export async function staff(db: Database, user: Identity, lock = false) {
	const sql = lock
		? 'select 1 from gema.administrators where account_id=$1 and enabled for share'
		: 'select 1 from gema.administrators where account_id=$1 and enabled'
	required((await db.query(sql, [user.id]))[0], 403, 'staff_required')
}

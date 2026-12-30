import { createClient } from '@supabase/supabase-js'

export { type Business, detail, overview } from './contracts'

import type { z } from 'zod'

const env = import.meta.env
export const auth =
	env.VITE_SUPABASE_URL &&
	env.VITE_SUPABASE_PUBLISHABLE_KEY &&
	env.VITE_GEMA_API_URL
		? createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, {
				auth: { flowType: 'pkce', storage: sessionStorage },
			}).auth
		: null

async function request(
	path: string,
	method: string,
	body?: unknown,
	signal?: AbortSignal,
) {
	const token = (await auth?.getSession())?.data.session?.access_token
	if (!token) throw new Error('Vuelve a iniciar sesión.')
	const response = await fetch(`${env.VITE_GEMA_API_URL}/api/admin/${path}`, {
		method,
		signal,
		redirect: 'error',
		cache: 'no-store',
		headers: {
			Authorization: `Bearer ${token}`,
			...(body ? { 'Content-Type': 'application/json' } : {}),
		},
		body: body ? JSON.stringify(body) : undefined,
	})
	if (!response.ok) {
		if (response.status === 403)
			throw new Error('Acceso restringido a administradores habilitados.')
		if (response.status === 409)
			throw new Error(
				'Revisa el límite de dispositivos y los registros activos.',
			)
		throw new Error(
			'Error de administración (' +
				response.status +
				'). Actualiza la vista y revisa los datos.',
		)
	}
	return response
}
export async function read<T>(
	path: string,
	schema: z.ZodType<T>,
	signal: AbortSignal,
) {
	const data = schema.safeParse(
		await (await request(path, 'GET', undefined, signal)).json(),
	)
	if (!data.success)
		throw new Error('La respuesta del servidor no tiene el formato esperado.')
	return data.data
}
export interface Edit {
	method: 'PUT' | 'PATCH' | 'DELETE'
	path: string
	body?: unknown
}
export async function update(edit: Edit) {
	await request(edit.path, edit.method, edit.body)
}

// El stream se renueva al cerrarse. No se pasan credenciales en la URL.
export async function subscribe(signal: AbortSignal, refresh: () => void) {
	while (!signal.aborted) {
		try {
			const res = await request('changes', 'GET', undefined, signal)
			const reader = res.body?.pipeThrough(new TextDecoderStream()).getReader()
			if (!reader) return
			let text = ''
			while (!signal.aborted) {
				const { done, value } = await reader.read()
				if (done) break
				text += value
				if (text.includes('\n\n')) {
					if (text.includes('data:')) refresh()
					text = text.slice(text.lastIndexOf('\n\n') + 2)
				}
			}
		} catch {
			if (signal.aborted) return
			refresh()
		}
		if (!signal.aborted)
			await new Promise((resolve) => setTimeout(resolve, 3000))
	}
}

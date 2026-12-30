import type { Error as Failure } from '@/bindings'
const messages: Record<Failure, string> = {
	Pin: 'El PIN no es válido.',
	Locked: 'Perfil bloqueado. Intenta de nuevo en 15 minutos.',
	Invalid: 'Revisa los datos ingresados.',
	Forbidden: 'Sin permiso para acceder al negocio.',
	Expired: 'Sesión vencida. Inicia sesión de nuevo.',
	Storage: 'No se pudo acceder al almacenamiento local.',
	Network: 'No se pudo conectar al servidor.',
	Configuration: 'Falta la configuración de acceso.',
}
export function message(cause: unknown) {
	return cause instanceof Error &&
		Object.values(messages).includes(cause.message)
		? cause.message
		: 'No se pudo completar la operación.'
}
export async function result<T>(
	request: Promise<
		{ status: 'ok'; data: T } | { status: 'error'; error: Failure }
	>,
) {
	const response = await request
	if (response.status === 'error') throw new Error(messages[response.error])
	return response.data
}

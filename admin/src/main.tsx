import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { auth } from './api'
import { Dashboard } from './Dashboard'
import './style.css'

const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
function App() {
	const [account, setAccount] = useState<string | null>()
	const [error, setError] = useState('')
	useEffect(() => {
		const listener = auth?.onAuthStateChange((_, session) => {
			if (!session) cache.clear()
			setAccount(session?.user.id ?? null)
		})
		return () => listener?.data.subscription.unsubscribe()
	}, [])
	const client = auth
	if (!client)
		return (
			<main>
				Configura las variables públicas del panel y vuelve a compilar.
			</main>
		)
	if (account === undefined) return <main>Verificando acceso…</main>
	if (!account)
		return (
			<main className="login">
				<section>
					<small>GEMA BUSINESS</small>
					<h1>Administración</h1>
					<button
						type="button"
						onClick={async () => {
							const result = await client.signInWithOAuth({
								provider: 'google',
								options: { redirectTo: `${location.origin}/` },
							})
							if (result.error)
								setError('No se pudo iniciar sesión con Google.')
						}}
					>
						Continuar con Google
					</button>
					<p role="alert">{error}</p>
				</section>
			</main>
		)
	return <Dashboard key={account} />
}
const root = document.getElementById('root')
if (root)
	createRoot(root).render(
		<QueryClientProvider client={cache}>
			<App />
		</QueryClientProvider>,
	)

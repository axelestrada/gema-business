import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ThemeProvider } from 'next-themes'
import { App } from './app/App'
import './index.css'
import './login-page.css'

const client = new QueryClient({
	defaultOptions: {
		queries: {
			retry: false,
			networkMode: 'always',
			refetchOnWindowFocus: false,
		},
		mutations: { retry: false, networkMode: 'always' },
	},
})
const root = document.getElementById('root')
if (root)
	createRoot(root).render(
		<ThemeProvider attribute="class" defaultTheme="system">
			<QueryClientProvider client={client}>
				<App />
			</QueryClientProvider>
		</ThemeProvider>,
	)

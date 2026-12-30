import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
	commands,
	events,
	type Changed,
	type BusinessAction,
	type Profile,
} from '@/bindings'
import { message, result } from '@/lib/ipc'
import { CategoriesPage } from '@/features/categories/page'
import { LoginPage } from '@/features/auth/login'
import { Workspace } from '@/layouts/workspace'

export function App() {
	const cache = useQueryClient()
	const [sync, setSync] = useState<Changed | null>(null)
	const session = useQuery({
		queryKey: ['profile'],
		queryFn: () => result(commands.resume()),
		staleTime: Infinity,
		refetchOnReconnect: false,
	})
	const change = useMutation({
		mutationFn: async (operation: () => Promise<Profile | null>) => {
			await cache.cancelQueries({ queryKey: ['roles'] })
			cache.removeQueries({ queryKey: ['roles'] })
			await cache.cancelQueries({ queryKey: ['members'] })
			cache.removeQueries({ queryKey: ['members'] })
			await cache.cancelQueries({ queryKey: ['categories'] })
			cache.removeQueries({ queryKey: ['categories'] })
			setSync(null)
			return operation()
		},
		onSuccess: (value) => cache.setQueryData(['profile'], value),
		onError: () => cache.invalidateQueries({ queryKey: ['profile'] }),
	})
	const active = session.data?.active
	const scope = session.data?.operator
	const [pending, setPending] = useState<string | null>(null)
	useEffect(() => {
		if (!active || !scope) return
		let disposed = false
		let received = false
		const stop = events.changed.listen(({ payload }) => {
			if (disposed) return
			received = true
			if (payload.business !== active) return
			setSync(payload)
			if (!payload.expired)
				void cache.invalidateQueries({ queryKey: ['categories', scope] })
			if (payload.expired) {
				setPending(null)
				cache.removeQueries({ queryKey: ['categories'] })
				cache.setQueryData(['profile'], null)
				void cache.invalidateQueries({ queryKey: ['profile'] })
			}
		})
		void stop
			.then(async () => {
				if (disposed) return
				const snapshot = await result(commands.syncStatus(scope))
				if (!disposed && !received) setSync(snapshot)
				if (!disposed)
					void cache.invalidateQueries({ queryKey: ['categories', scope] })
			})
			.catch(() => {
				if (!disposed) void cache.invalidateQueries({ queryKey: ['profile'] })
			})
		return () => {
			disposed = true
			void stop.then((unlisten) => unlisten()).catch(() => undefined)
		}
	}, [cache, active, scope])
	const busy = change.isPending || session.isPending
	const error = change.error || session.error
	const logout = () =>
		change.mutate(async () => {
			setPending(null)
			await result(commands.logout())
			return null
		})
	const manage = (action: BusinessAction) =>
		change.mutate(() => result(commands.businessAction(action)))
	const select = (id: string) => {
		setPending(id)
		if (active) manage('Switch')
	}
	const unlock = (pin: string, setup: boolean) => {
		if (pending)
			change.mutate(() =>
				result(commands.activate(pending, pin, setup)).then((profile) => {
					setPending(null)
					return profile
				}),
			)
	}
	if (session.data && active && scope && !busy && !session.error) {
		return (
			<Workspace
				manage={manage}
				goBack={() => manage('Switch')}
				profile={session.data}
				select={select}
				logout={logout}
				sync={sync}
			>
				<CategoriesPage
					canWrite={session.data.businesses.some(
						(b) =>
							b.membershipId === scope &&
							b.permissions.includes('categories.write'),
					)}
					key={scope}
					scope={scope}
				/>
			</Workspace>
		)
	}
	return (
		<LoginPage
			key={session.data?.email}
			profile={session.data}
			manage={manage}
			pending={pending}
			unlock={unlock}
			cancel={() => {
				setPending(null)
				change.reset()
			}}
			select={select}
			busy={busy}
			logout={logout}
			login={() => change.mutate(() => result(commands.login()))}
			error={error ? message(error) : ''}
		/>
	)
}

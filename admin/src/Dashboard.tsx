import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import {
	auth,
	type Business,
	detail,
	type Edit,
	overview,
	read,
	subscribe,
	update,
} from './api'

const labels: Record<string, string> = {
	active: 'Activa',
	trial: 'Prueba',
	suspended: 'Suspendida',
}
type Save = (edit: Edit) => void
function License({ shop, save }: { shop: Business; save: Save }) {
	const path = `businesses/${shop.id}`
	const team = useQuery({
		queryKey: ['team', shop.id],
		queryFn: ({ signal }) => read(path, detail, signal),
	})
	return (
		<section className="detail">
			<h2>{shop.name}</h2>
			<p>
				{shop.owner} · {shop.users} usuarios · {shop.categories} categorías
			</p>
			<form
				onSubmit={(event) => {
					event.preventDefault()
					const form = new FormData(event.currentTarget)
					const date = form.get('expiresAt')
					save({
						method: 'PUT',
						path: `${path}/license`,
						body: {
							state: form.get('state'),
							plan: form.get('plan'),
							deviceLimit: Number(form.get('deviceLimit')),
							expiresAt: date
								? new Date(`${date}T23:59:59Z`).toISOString()
								: null,
						},
					})
				}}
			>
				<label>
					Plan
					<select name="plan" defaultValue={shop.plan}>
						<option value="free">Gratis</option>
						<option value="pro">Pro</option>
					</select>
				</label>
				<label>
					Licencia
					<select name="state" defaultValue={shop.state}>
						{Object.entries(labels).map(([key, label]) => (
							<option key={key} value={key}>
								{label}
							</option>
						))}
					</select>
				</label>
				<label>
					Cupo de dispositivos
					<input
						name="deviceLimit"
						type="number"
						required
						min={1}
						max={10000}
						defaultValue={shop.deviceLimit}
					/>
				</label>
				<label>
					Vence al final del día (UTC)
					<input
						name="expiresAt"
						type="date"
						defaultValue={shop.expiresAt?.slice(0, 10)}
					/>
				</label>
				<button type="submit">Guardar licencia</button>
			</form>
			<button
				type="button"
				className="secondary"
				onClick={() => {
					if (confirm(`¿Cambiar el acceso a ${shop.name}?`))
						save({
							path,
							method: 'PATCH',
							body: {
								status: shop.status === 'active' ? 'suspended' : 'active',
							},
						})
				}}
			>
				{shop.status === 'active' ? 'Suspender' : 'Reactivar'} negocio
			</button>
			{team.error && <p role="alert">{team.error.message}</p>}
			<h3>Dispositivos</h3>
			{team.data?.devices.map((d) => (
				<div className="row" key={d.id}>
					<span>
						{d.label} · {d.platform}
						<small>{d.id}</small>
					</span>
					{d.revokedAt ? (
						'Revocado'
					) : (
						<button
							type="button"
							className="secondary"
							onClick={() => {
								if (confirm('¿Revocar permanentemente esta instalación?'))
									save({ method: 'DELETE', path: `${path}/devices/${d.id}` })
							}}
						>
							Revocar
						</button>
					)}
				</div>
			))}
			<h3>Equipo</h3>
			{team.data?.team.map((m) => (
				<p key={m.membershipId}>
					{m.email} · {m.roleKey} · {m.status}
				</p>
			))}
		</section>
	)
}

export function Dashboard() {
	const cache = useQueryClient()
	const [search, setSearch] = useState('')
	const [page, setPage] = useState(1)
	const [id, select] = useState('')
	const [tab, setTab] = useState('Negocios')
	const summary = useQuery({
		queryKey: ['overview', search, page],
		queryFn: ({ signal }) =>
			read(
				`overview?search=${encodeURIComponent(search)}&page=${page}`,
				overview,
				signal,
			),
	})
	const mutation = useMutation({
		mutationFn: update,
		onSuccess: () => cache.invalidateQueries(),
	})
	const data = summary.data
	const connected = Boolean(data) && !summary.error
	const shop = data?.businesses.find((b) => b.id === id)
	useEffect(() => {
		if (!connected) return
		const controller = new AbortController()
		void subscribe(controller.signal, () => void cache.invalidateQueries())
		return () => controller.abort()
	}, [cache, connected])
	const save: Save = (edit) => mutation.mutate(edit)
	return (
		<main>
			<header>
				<strong>Gema Business · Administración</strong>
				<span>{data?.operator}</span>
				<button
					type="button"
					className="secondary"
					onClick={() => auth?.signOut()}
				>
					Salir
				</button>
			</header>
			{summary.error ? (
				<section role="alert">
					{summary.error.message}{' '}
					<button type="button" onClick={() => summary.refetch()}>
						Reintentar
					</button>
				</section>
			) : !data ? (
				<p>Cargando…</p>
			) : (
				<>
					<div className="metrics">
						{Object.entries({
							Negocios: data.totals.businesses,
							Cuentas: data.totals.accounts,
							'Licencias activas': data.totals.licensed,
						}).map(([name, value]) => (
							<section key={name}>
								<small>{name}</small>
								<strong>{value}</strong>
							</section>
						))}
					</div>
					<nav>
						{['Negocios', 'Cuentas', 'Auditoría'].map((item) => (
							<button
								type="button"
								key={item}
								aria-pressed={tab === item}
								onClick={() => {
									setTab(item)
									setPage(1)
									select('')
								}}
							>
								{item}
							</button>
						))}
						<button
							type="button"
							className="secondary"
							onClick={() => cache.invalidateQueries()}
						>
							Actualizar
						</button>
					</nav>
					{mutation.error && <p role="alert">{mutation.error.message}</p>}
					{mutation.isSuccess && <p role="status">Cambio guardado.</p>}
					<fieldset disabled={mutation.isPending}>
						{tab === 'Auditoría' ? (
							<section>
								<h2>Últimas acciones</h2>
								{data.audit.map((log) => (
									<div className="row" key={log.id}>
										<span>
											{log.action}
											<small>
												{log.business} · {log.email}
											</small>
										</span>
										<time>{new Date(log.createdAt).toLocaleString('es')}</time>
									</div>
								))}
							</section>
						) : (
							<>
								<form
									onSubmit={(e) => {
										e.preventDefault()
										setPage(1)
										select('')
										setSearch(
											String(new FormData(e.currentTarget).get('search') ?? ''),
										)
									}}
								>
									<input
										name="search"
										maxLength={120}
										aria-label="Buscar"
										placeholder="Nombre o correo"
										defaultValue={search}
									/>
									<button type="submit">Buscar</button>
								</form>
								{tab === 'Negocios' ? (
									<div className="split">
										<section>
											{!data.businesses.length && <p>Sin resultados</p>}
											{data.businesses.map((b) => (
												<button
													type="button"
													key={b.id}
													className="row"
													aria-pressed={shop?.id === b.id}
													onClick={() => select(b.id)}
												>
													<span>
														{b.name}
														<small>{b.owner}</small>
													</span>
													<span>
														{b.status === 'active'
															? labels[b.state]
															: 'Negocio suspendido'}
														<small>
															{b.devices} / {b.deviceLimit} dispositivos
														</small>
													</span>
												</button>
											))}
										</section>
										{shop && (
											<License
												key={JSON.stringify(shop)}
												shop={shop}
												save={save}
											/>
										)}
									</div>
								) : (
									<section>
										{!data.accounts.length && <p>Sin resultados</p>}
										{data.accounts.map((a) => (
											<div className="row" key={a.id}>
												<span>
													{a.displayName}
													<small>{a.email}</small>
												</span>
												<button
													type="button"
													className="secondary"
													onClick={() => {
														if (confirm(`¿Cambiar el acceso de ${a.email}?`))
															save({
																path: `accounts/${a.id}`,
																method: 'PATCH',
																body: { suspended: !a.suspended },
															})
													}}
												>
													{a.suspended ? 'Habilitar' : 'Suspender'}
												</button>
											</div>
										))}
									</section>
								)}
								<footer>
									<button
										type="button"
										disabled={page === 1}
										onClick={() => setPage(page - 1)}
									>
										Anterior
									</button>
									Página {page}
									<button
										type="button"
										disabled={
											(tab === 'Negocios' ? data.businesses : data.accounts)
												.length < 25
										}
										onClick={() => setPage(page + 1)}
									>
										Siguiente
									</button>
								</footer>
							</>
						)}
					</fieldset>
				</>
			)}
		</main>
	)
}

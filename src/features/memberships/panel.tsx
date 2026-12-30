import { Button, Input, Label, TextField } from '@heroui/react'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import {
	type BusinessAction,
	commands,
	type Profile,
	type Role,
	type RoleInfo,
} from '@/bindings'
import { message, result } from '@/lib/ipc'

interface Props {
	profile: Profile
	manage: (action: BusinessAction) => void
	busy: boolean
}

const roles: Record<Role, string> = {
	admin: 'Administrador',
	inventory: 'Inventario',
	cashier: 'Cajero',
	readonly: 'Solo lectura',
}

export function Memberships({ profile, manage, busy }: Props) {
	const [creating, setCreating] = useState(false)
	const [name, setName] = useState('')
	return (
		<>
			{profile.invitations.map((i) => (
				<Button
					isDisabled={busy}
					key={i.membershipId}
					onPress={() => manage({ Claim: { membership: i.membershipId } })}
				>
					Aceptar invitación de {i.businessName}
				</Button>
			))}
			<Button
				variant="ghost"
				isDisabled={busy}
				onPress={() => setCreating(!creating)}
			>
				Crear negocio
			</Button>
			{creating && (
				<form
					className="space-y-3"
					onSubmit={(e) => {
						e.preventDefault()
						manage({ Create: { name } })
					}}
				>
					<TextField isRequired value={name} onChange={setName}>
						<Label>Nombre del negocio</Label>
						<Input variant="secondary" maxLength={120} />
					</TextField>
					<Button type="submit" isDisabled={busy}>
						Guardar
					</Button>
				</form>
			)}
		</>
	)
}

export function Team({ profile, manage, busy }: Props) {
	const business = profile.active
	const person = profile.businesses.find(
		(b) => b.membershipId === profile.operator,
	)
	const [name, setName] = useState('')
	const catalog = useQuery({
		queryKey: ['roles', profile.email, profile.operator],
		enabled: !!business && person?.roleKey === 'owner',
		queryFn: () => result(commands.businessRoles(business ?? '')),
	})
	const team = useQuery({
		queryKey: ['members', profile.email, profile.operator],
		enabled:
			!!business && person?.permissions.includes('members.read') === true,
		queryFn: () => result(commands.members(business ?? '')),
	})
	if (!business || !person?.permissions.includes('members.read')) return null
	const owner = person.roleKey === 'owner'
	const canManage = person.permissions.includes('members.write')
	return (
		<details className="w-full min-w-0 px-2 py-1 text-sm group-data-[collapsible=icon]:hidden">
			<summary className="cursor-pointer">Usuarios y permisos</summary>
			{person.permissions.includes('business.write') && (
				<form
					className="grid gap-2 py-2"
					onSubmit={(e) => {
						e.preventDefault()
						manage({ Rename: { business, name } })
					}}
				>
					<TextField isRequired value={name} onChange={setName}>
						<Label>Nuevo nombre</Label>
						<Input maxLength={120} />
					</TextField>
					<Button type="submit" isDisabled={busy}>
						Renombrar negocio
					</Button>
				</form>
			)}
			{catalog.error && <p role="alert">{message(catalog.error)}</p>}
			{catalog.data && (
				<Permissions
					business={business}
					busy={busy}
					manage={manage}
					catalog={catalog.data}
				/>
			)}
			{team.error && <p role="alert">{message(team.error)}</p>}
			{team.data?.map((person) => (
				<div
					key={person.membershipId}
					className="py-2 border-b border-separator"
				>
					<p>
						{person.email} · {person.roleKey} · {person.status}
					</p>
					<p className="text-xs text-muted">{person.permissions.join(', ')}</p>
					{person.roleKey !== 'owner' &&
						person.status !== 'revoked' &&
						owner && (
							<select
								aria-label={`Cambiar rol de ${person.email}`}
								disabled={busy}
								value={person.roleKey}
								onChange={(e) => {
									const role = e.target.value
									if (
										role === 'admin' ||
										role === 'cashier' ||
										role === 'inventory' ||
										role === 'readonly'
									)
										manage({
											UpdateRole: {
												business,
												membership: person.membershipId,
												role,
											},
										})
								}}
							>
								{Object.entries(roles).map(([id, label]) => (
									<option key={id} value={id}>
										{label}
									</option>
								))}
							</select>
						)}
					{canManage && person.roleKey !== 'owner' && (
						<Button
							variant="danger"
							size="sm"
							isDisabled={busy}
							onPress={() =>
								manage({
									Revoke: { business, membership: person.membershipId },
								})
							}
						>
							Revocar acceso
						</Button>
					)}
				</div>
			))}
			{business && canManage && (
				<Assign
					key={business}
					business={business}
					busy={busy}
					manage={manage}
				/>
			)}
		</details>
	)
}

function Assign({
	business,
	manage,
	busy,
}: { business: string } & Pick<Props, 'manage' | 'busy'>) {
	const [email, setEmail] = useState('')
	const [role, setRole] = useState<Role>('readonly')
	return (
		<form
			className="grid gap-2 py-3"
			onSubmit={(e) => {
				e.preventDefault()
				manage({ Assign: { business, email, role } })
			}}
		>
			<TextField isRequired type="email" value={email} onChange={setEmail}>
				<Label>Correo de Google</Label>
				<Input variant="secondary" />
			</TextField>
			<select
				aria-label="Rol"
				value={role}
				onChange={(event) => {
					const key = event.target.value
					if (
						key === 'readonly' ||
						key === 'admin' ||
						key === 'inventory' ||
						key === 'cashier'
					)
						setRole(key)
				}}
			>
				{Object.entries(roles).map(([key, label]) => (
					<option key={key} value={key}>
						{label}
					</option>
				))}
			</select>
			<Button isDisabled={busy} type="submit">
				Asignar membresía
			</Button>
		</form>
	)
}

const permissions = {
	'categories.read': 'Consultar categorías',
	'categories.write': 'Modificar categorías',
	'members.read': 'Consultar usuarios',
	'members.write': 'Invitar y revocar usuarios',
	'devices.write': 'Revocar dispositivos',
	'business.write': 'Renombrar negocio',
}

function Permissions({
	business,
	busy,
	manage,
	catalog,
}: { business: string; catalog: RoleInfo[] } & Pick<Props, 'manage' | 'busy'>) {
	const [role, setRole] = useState<Role>('readonly')
	const current = catalog.find((r) => r.key === role)
	if (!current) return null
	return (
		<details>
			<summary>Editar permisos por rol</summary>
			<select
				aria-label="Rol que se va a editar"
				value={role}
				onChange={(event) => {
					const key = event.target.value
					if (
						key === 'readonly' ||
						key === 'inventory' ||
						key === 'cashier' ||
						key === 'admin'
					)
						setRole(key)
				}}
			>
				{Object.entries(roles).map(([key, label]) => (
					<option key={key} value={key}>
						{label}
					</option>
				))}
			</select>
			<form
				key={role}
				className="grid gap-2 py-2"
				onSubmit={(event) => {
					event.preventDefault()
					const form = new FormData(event.currentTarget)
					const values = form.getAll('permission').map(String)

					manage({
						SetPermissions: {
							business,
							role,
							name: current.name,
							permissions: values,
						},
					})
				}}
			>
				{Object.entries(permissions).map(([key, label]) => (
					<label className="flex items-center gap-2" key={key}>
						<input
							type="checkbox"
							required={key === 'categories.read'}
							name="permission"
							value={key}
							defaultChecked={current.permissions.includes(key)}
							disabled={busy}
						/>
						{label}
					</label>
				))}
				<Button isDisabled={busy} type="submit">
					Guardar permisos
				</Button>
			</form>
		</details>
	)
}

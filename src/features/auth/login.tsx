import { useState } from 'react'
import { Button, Input, TextField, Label } from '@heroui/react'
import { Memberships } from '@/features/memberships/panel'
import type { BusinessAction, Profile } from '@/bindings'
interface Props {
	pending: string | null
	unlock: (pin: string, setup: boolean) => void
	cancel: () => void
	manage: (action: BusinessAction) => void
	profile?: Profile | null
	select: (id: string) => void
	busy: boolean
	logout: () => void
	login: () => void
	error: string
}

export function LoginPage({
	unlock,
	pending,
	cancel,
	manage,
	profile,
	select,
	busy,
	logout,
	login,
	error,
}: Props) {
	return (
		<div className="grid place-items-center min-h-screen w-full p-4 sm:p-8 mesh-gradient">
			<div className="bg-background rounded-4xl shadow-2xl grid w-full max-w-6xl lg:grid-cols-2 overflow-hidden">
				<section className="flex items-center justify-center size-full bg-accent">
					<img
						src="/3d-woman-sitting-chair-desk.webp"
						alt="Mujer sentada en un escritorio"
						className="h-auto w-full max-w-xl"
					/>
				</section>
				<section className="flex flex-col items-center gap-5 size-full min-w-0 p-4 sm:p-6 justify-center">
					<img
						src="/icon.png"
						alt="Gema Business"
						className="size-16 rounded-full shadow-sm"
					/>
					<h1 className="text-center text-3xl font-normal">
						{profile
							? pending
								? 'Ingresa tu PIN'
								: 'Selecciona un negocio'
							: 'Te damos la bienvenida'}
					</h1>
					{profile ? (
						<>
							<p className="text-muted">{profile.email}</p>
							{pending ? (
								<PinForm
									manage={manage}
									key={pending}
									busy={busy}
									unlock={unlock}
									cancel={cancel}
									business={profile.businesses.find(
										(b) => b.membershipId === pending,
									)}
								/>
							) : (
								profile.businesses.map((b) => (
									<Button
										key={b.membershipId}
										variant="secondary"
										isDisabled={busy}
										onPress={() => select(b.membershipId)}
									>
										{b.businessName} · {b.roleKey} · {b.plan} ({b.license})
									</Button>
								))
							)}
							{!pending && (
								<Memberships profile={profile} manage={manage} busy={busy} />
							)}
							{!profile.businesses.length && <p>Sin negocios activos</p>}
							<Button variant="ghost" isDisabled={busy} onPress={logout}>
								Cerrar sesión
							</Button>
						</>
					) : (
						<Button variant="secondary" isPending={busy} onPress={login}>
							Iniciar sesión con Google
						</Button>
					)}
					{error && (
						<p role="alert" className="text-danger">
							{error}
						</p>
					)}
				</section>
			</div>
		</div>
	)
}

function PinForm({
	manage,
	business,
	busy,
	unlock,
	cancel,
}: Pick<Props, 'manage' | 'busy' | 'unlock' | 'cancel'> & {
	business?: Profile['businesses'][number]
}) {
	const setup = business?.needsPin ?? false
	const [pin, setPin] = useState('')
	const [confirmation, setConfirmation] = useState('')
	return (
		<form
			className="flex flex-col items-center gap-4"
			onSubmit={(event) => {
				event.preventDefault()
				if (pin.length !== 4 || busy || (setup && confirmation !== pin)) return
				unlock(pin, setup)
				setPin('')
				setConfirmation('')
			}}
		>
			<p>{business?.businessName}</p>
			{business && (
				<details className="text-sm">
					<summary className="cursor-pointer">Registrar dispositivo</summary>
					<p className="max-w-xs py-2">
						Usa un cupo de la licencia de este negocio. Solo es necesario la
						primera vez.
					</p>
					<Button
						type="button"
						variant="secondary"
						isDisabled={busy}
						onPress={() =>
							manage({ Register: { membership: business.membershipId } })
						}
					>
						Registrar este dispositivo
					</Button>
				</details>
			)}
			<TextField isRequired value={pin} onChange={setPin}>
				<Label>{setup ? 'Nuevo PIN' : 'PIN de cuatro dígitos'}</Label>
				<Input
					variant="secondary"
					type="password"
					inputMode="numeric"
					autoComplete="off"
					maxLength={4}
					pattern="[0-9]{4}"
					className="text-center tracking-[1em]"
				/>
			</TextField>
			{setup && (
				<TextField isRequired value={confirmation} onChange={setConfirmation}>
					<Label>Confirma el PIN</Label>
					<Input
						variant="secondary"
						type="password"
						inputMode="numeric"
						autoComplete="off"
						maxLength={4}
						pattern="[0-9]{4}"
						className="text-center tracking-[1em]"
					/>
				</TextField>
			)}
			<Button
				type="submit"
				isPending={busy}
				isDisabled={pin.length !== 4 || (setup && confirmation !== pin)}
			>
				{setup ? 'Guardar PIN' : 'Ingresar'}
			</Button>

			<Button type="button" variant="ghost" onPress={cancel} isDisabled={busy}>
				Volver
			</Button>
		</form>
	)
}

import { Team } from '@/features/memberships/panel'
import type { BusinessAction } from '@/bindings'
import type { ReactNode } from 'react'
import { Button } from '@heroui/react'
import { useTheme } from 'next-themes'
import type { Profile, Changed } from '@/bindings'
import { Solar } from '@/components/solar'
import {
	Sidebar,
	SidebarProvider,
	SidebarHeader,
	SidebarContent,
	SidebarFooter,
	SidebarInset,
	SidebarTrigger,
	SidebarMenu,
	SidebarMenuItem,
	SidebarMenuButton,
} from '@/components/ui/sidebar'

type Props = {
	manage: (action: BusinessAction) => void
	children: ReactNode
	profile: Profile
	goBack: () => void
	logout: () => void
	select: (business: string) => void
	sync: Changed | null
}
export function Workspace({
	manage,
	goBack,
	children,
	profile,
	logout,
	select,
	sync,
}: Props) {
	const { resolvedTheme, setTheme } = useTheme()
	const active = profile.businesses.find(
		(b) => b.membershipId === profile.operator,
	)
	return (
		<SidebarProvider>
			<Sidebar collapsible="icon">
				<SidebarHeader>
					<div className="flex items-center gap-2 p-2">
						<img src="/icon.png" alt="Gema Business" className="size-7" />
						<div className="group-data-[collapsible=icon]:hidden truncate">
							<p className="font-medium">{active?.businessName}</p>
							<p className="text-sm text-muted">{profile.email}</p>
						</div>
					</div>
				</SidebarHeader>
				<SidebarContent>
					<SidebarMenu>
						<SidebarMenuItem>
							<SidebarMenuButton isActive>
								<Solar name="widget-2-outline" className="size-5" />
								<span>Categorías</span>
							</SidebarMenuButton>
						</SidebarMenuItem>
					</SidebarMenu>
				</SidebarContent>
				<SidebarFooter>
					<Team profile={profile} busy={false} manage={manage} />
					<Button
						variant="ghost"
						size="sm"
						className="justify-start"
						onPress={goBack}
						aria-label="Mis negocios"
					>
						<Solar name="widget-2-outline" className="size-4" />
						<span className="group-data-[collapsible=icon]:hidden">
							Mis negocios
						</span>
					</Button>
					<Button
						variant="ghost"
						size="sm"
						className="justify-start"
						onPress={logout}
						aria-label="Cerrar sesión"
					>
						<Solar name="logout-2-outline" className="size-4 rotate-180" />
						<span className="group-data-[collapsible=icon]:hidden">
							Cerrar sesión
						</span>
					</Button>
				</SidebarFooter>
			</Sidebar>
			<SidebarInset>
				<header className="sticky top-0 z-50 flex min-h-16 flex-wrap items-center justify-between gap-x-2 gap-y-1 bg-background py-1">
					<div className="flex min-w-0 items-center gap-3 px-4">
						<SidebarTrigger className="-ml-1" />
						<h1 className="text-xl font-semibold">Categorías</h1>
					</div>
					<div className="flex items-center gap-3 px-4">
						<span role="status" className="text-sm text-muted">
							{sync?.blocked
								? 'Cambios pendientes de revisión'
								: !sync
									? 'Conectando…'
									: sync.connected
										? 'En línea'
										: 'Sin conexión'}
						</span>
						<select
							aria-label="Negocio"
							value={profile.operator ?? ''}
							onChange={(e) => select(e.target.value)}
						>
							{profile.businesses.map((b) => (
								<option key={b.membershipId} value={b.membershipId}>
									{b.businessName}
								</option>
							))}
						</select>
						<Button
							isIconOnly
							variant="ghost"
							aria-label="Cambiar tema"
							onPress={() =>
								setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')
							}
						>
							<Solar
								name={resolvedTheme === 'dark' ? 'sun-outline' : 'moon-outline'}
								className="size-6"
							/>
						</Button>
					</div>
				</header>
				<div className="min-w-0 max-w-full py-4 px-5">{children}</div>
			</SidebarInset>
		</SidebarProvider>
	)
}

import type { IconifyIcon } from '@iconify/react'
import glyphs from './solar.json'
const icons: Record<string, IconifyIcon> = glyphs
import { Icon } from '@iconify/react'
export function Solar({
	name,
	className,
}: {
	name: string
	className?: string
}) {
	const icon = icons[name]
	return icon ? <Icon icon={icon} className={className} /> : null
}

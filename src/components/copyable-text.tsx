import { useState } from 'react'
import { Button } from '@heroui/react'
import { Solar } from './solar'
import { cn } from '@/lib/utils'
import type { ReactNode } from 'react'

type Props = {
	textToCopy: string
	label?: ReactNode
	className?: string
}

export const CopyableText = ({
	textToCopy,
	label,
	className = 'text-muted',
}: Props) => {
	const [copied, setCopied] = useState(false)

	const handleCopy = () => {
		if (!textToCopy) return

		navigator.clipboard.writeText(String(textToCopy))
		setCopied(true)

		setTimeout(() => {
			setCopied(false)
		}, 3000)
	}

	return (
		<div className={cn('flex items-center gap-0.5 text-muted', className)}>
			<span>{label ?? textToCopy}</span>
			<Button
				size="sm"
				variant="ghost"
				isIconOnly
				aria-label={copied ? 'Copiado' : `Copiar ${textToCopy}`}
				className="text-muted p-1 size-6 shrink-0"
				onPress={handleCopy}
			>
				{copied ? (
					<Solar name="check-circle-linear" className="size-3" />
				) : (
					<Solar name="copy-linear" className="size-3" />
				)}
			</Button>
		</div>
	)
}

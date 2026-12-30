import { Skeleton } from '@heroui/react'
import type { ReactNode } from 'react'

type LoadingSkeletonProps = {
	label: string
	children: ReactNode
	className?: string
}

export const LoadingSkeleton = ({
	label,
	children,
	className,
}: LoadingSkeletonProps) => (
	<>
		<span className="sr-only" role="status">
			{label}
		</span>
		<div className={className} aria-hidden="true">
			{children}
		</div>
	</>
)

export const SkeletonValue = ({ label }: { label: string }) => (
	<span
		role="status"
		className="inline-flex max-w-full items-center align-middle"
	>
		<span className="sr-only">{label}</span>
		<Skeleton<'span'>
			render={(props) => <span {...props} />}
			aria-hidden="true"
			className="inline-block h-[0.8em] w-20 max-w-full rounded-md"
		/>
	</span>
)

// Las filas de carga son posiciones fijas sin datos de entidades.
function makeKey(axis: string, position: number) {
	return `${axis}-${position}`
}
type SkeletonRowsProps = {
	label: string
	widths: readonly number[]
	rows?: number
}

export const SkeletonRows = ({
	label,
	widths,
	rows = 4,
}: SkeletonRowsProps) => (
	<LoadingSkeleton label={label} className="w-full divide-y divide-separator">
		{Array.from({ length: rows }, (_, row) => (
			<div
				key={makeKey('row', row)}
				className="grid min-h-11 items-center gap-3 px-3 py-2"
				style={{
					gridTemplateColumns: `repeat(${widths.length}, minmax(0, 1fr))`,
				}}
			>
				{widths.map((width, column) => (
					<Skeleton
						key={makeKey('column', column)}
						className="h-3 rounded-md"
						style={{ width: `${width}%` }}
					/>
				))}
			</div>
		))}
	</LoadingSkeleton>
)

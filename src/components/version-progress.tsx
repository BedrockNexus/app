import { cn } from '@/lib/utils'
import type { VersionProgress } from '@/lib/versions'

export function ProgressBar({
	progress,
	className,
}: {
	progress: VersionProgress
	className?: string
}) {
	const percent =
		progress.stage === 'downloading' && progress.total
			? Math.round((progress.received / progress.total) * 100)
			: null
	return (
		<span
			className={cn(
				'block h-1.5 overflow-hidden rounded-full bg-border',
				className,
			)}
		>
			<span
				className={cn(
					'block h-full bg-primary',
					percent === null && 'w-1/3 animate-pulse',
				)}
				style={percent === null ? undefined : { width: `${percent}%` }}
			/>
		</span>
	)
}

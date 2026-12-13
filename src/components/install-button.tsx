import {
	Download04Icon,
	RefreshIcon,
	Tick02Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useInstall, useInstallProgress } from '@/hooks/use-install'
import type { ContentRelease, ContentSection } from '@/lib/api/client'
import { formatBytes } from '@/lib/format'

type InstallableRelease = Pick<
	ContentRelease,
	'version' | 'downloadUrl' | 'sha256'
>

export function progressLabel(
	stage: string,
	received: number,
	total: number | null,
) {
	if (stage === 'downloading') {
		return total
			? `Downloading ${Math.round((received / total) * 100)}%`
			: `Downloading ${formatBytes(received) ?? ''}`
	}
	return stage === 'verifying' ? 'Verifying…' : 'Installing…'
}

export function InstallButton({
	section,
	id,
	name,
	release,
	installedVersion,
	size = 'xl',
	variant = 'default',
	className,
	versionId,
}: {
	section: ContentSection
	id: string
	name: string
	release: InstallableRelease | null | undefined
	/** The version this app installed, if any. */
	installedVersion?: string | null
	size?: 'default' | 'lg' | 'xl'
	/** The main call to action is `default`; lists use `outline`. */
	variant?: 'default' | 'outline'
	className?: string
	/** The game version to install into; the one picked next to Play by default. */
	versionId?: string | null
}) {
	const install = useInstall(versionId)
	const progress = useInstallProgress(id)
	const busy = install.isPending || progress !== null

	if (!release?.downloadUrl) {
		return (
			<Button
				className={className}
				disabled
				size={size}
				variant="secondary"
			>
				No file to install
			</Button>
		)
	}

	const isCurrent = installedVersion === release.version
	const isUpdate = Boolean(installedVersion) && !isCurrent

	let label = `Install ${release.version}`
	let icon = Download04Icon
	if (isCurrent) {
		label = 'Installed'
		icon = Tick02Icon
	} else if (isUpdate) {
		label = `Update to ${release.version}`
		icon = RefreshIcon
	}

	return (
		<Button
			className={className}
			disabled={busy || isCurrent}
			onClick={() =>
				install.mutate({
					section,
					id,
					name,
					version: release.version,
					downloadUrl: release.downloadUrl as string,
					sha256: release.sha256,
				})
			}
			size={size}
			variant={isCurrent ? 'secondary' : variant}
		>
			{busy ? <Spinner /> : <HugeiconsIcon icon={icon} />}
			{busy && progress
				? progressLabel(
						progress.stage,
						progress.received,
						progress.total,
					)
				: busy
					? 'Starting…'
					: label}
		</Button>
	)
}

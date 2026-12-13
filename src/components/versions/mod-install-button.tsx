import {
	Download04Icon,
	RefreshIcon,
	Tick02Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useState } from 'react'
import { progressLabel } from '@/components/install-button'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { CreateModdedDialog } from '@/components/versions/modded-dialogs'
import { useInstallProgress } from '@/hooks/use-install'
import {
	useInstalledMods,
	useInstallMod,
	useModdedInProgress,
} from '@/hooks/use-modded'
import {
	clientFile,
	type ModdedVersionInfo,
	type ModRelease,
	newerThan,
} from '@/lib/modded'
import { isTauri } from '@/lib/native'
import { supports } from '@/lib/versions'

/**
 * Installs a mod into a modded version. Mods never go into normal versions,
 * so without a modded one it offers to make one.
 */
export function ModInstallButton({
	id,
	name,
	release,
	target,
	size = 'xl',
	variant = 'default',
	className,
}: {
	id: string
	name: string
	/** The release to install; null when none runs on the target. */
	release: ModRelease | null
	target: ModdedVersionInfo | null
	size?: 'default' | 'lg' | 'xl'
	variant?: 'default' | 'outline'
	className?: string
}) {
	const install = useInstallMod()
	const progress = useInstallProgress(id)
	const mods = useInstalledMods(target?.id ?? null)
	const making = useModdedInProgress()
	const [creating, setCreating] = useState(false)
	const installed = mods.data?.find((mod) => mod.source?.id === id)

	if (!target) {
		return (
			<>
				<Button
					className={className}
					disabled={!isTauri() || making.length > 0}
					onClick={() => setCreating(true)}
					size={size}
					variant={variant}
				>
					{making.length
						? 'Creating a modded version…'
						: 'Create a modded version'}
				</Button>
				{creating ? (
					<CreateModdedDialog
						gameVersion={release?.gameVersions[0]}
						onOpenChange={setCreating}
					/>
				) : null}
			</>
		)
	}

	const file = release ? clientFile(release) : null
	if (!release || !file || !supports(release.gameVersions, target)) {
		return (
			<Button
				className={className}
				disabled
				size={size}
				variant="secondary"
			>
				{release && !file
					? 'Server build only'
					: `Not for ${target.version}`}
			</Button>
		)
	}

	const busy = install.isPending || progress !== null
	const current = installed?.source?.version === release.version
	let icon = Download04Icon
	let label = `Install ${release.version}`
	if (current) {
		icon = Tick02Icon
		label = 'Installed'
	} else if (installed) {
		icon = RefreshIcon
		const newer = newerThan(
			release.version,
			installed.source?.version ?? installed.version,
		)
		label = `${newer ? 'Update' : 'Switch'} to ${release.version}`
	}
	if (busy) {
		label = progress
			? progressLabel(progress.stage, progress.received, progress.total)
			: 'Starting…'
	}
	return (
		<Button
			className={className}
			disabled={busy || current}
			onClick={() => install.mutate({ target, id, name, release })}
			size={size}
			variant={current ? 'secondary' : variant}
		>
			{busy ? <Spinner /> : <HugeiconsIcon icon={icon} />}
			{label}
		</Button>
	)
}

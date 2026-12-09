import {
	ArrowDown01Icon,
	Download04Icon,
	PlayIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
	showVersionError,
	useAvailableVersions,
	useInstallVersion,
	useSelectedVersion,
	useVersionProgress,
	useVersions,
	versionsQueryKey,
} from '@/hooks/use-versions'
import {
	gameMatches,
	gameVersionFor,
	joinLocalServer,
	type LocalServer,
	type ServerStatus,
	setupsFor,
} from '@/lib/servers'
import { cn } from '@/lib/utils'
import { EDITION_LABELS, type VersionInfo, versionLabel } from '@/lib/versions'

const STATUS: Record<ServerStatus, { label: string; dot: string }> = {
	stopped: { label: 'Stopped', dot: 'bg-muted-foreground' },
	starting: { label: 'Starting', dot: 'bg-amber-300 animate-pulse' },
	running: { label: 'Running', dot: 'bg-online' },
	stopping: { label: 'Stopping', dot: 'bg-amber-300 animate-pulse' },
}

export function StatusBadge({
	status,
	className,
}: {
	status: ServerStatus
	className?: string
}) {
	const { label, dot } = STATUS[status]
	return (
		<span
			className={cn(
				'inline-flex items-center gap-1.5 rounded-sm bg-secondary px-1.5 py-0.5 font-semibold text-[11px]',
				status === 'running' ? 'text-online' : 'text-muted-foreground',
				className,
			)}
		>
			<span className={cn('size-1.5 rounded-full', dot)} />
			{label}
		</span>
	)
}

export const SOFTWARE_LABELS = { bds: 'Bedrock Dedicated Server' } as const

/** "Release 1.26.70" — the game version a server needs. */
export const neededGame = (server: Pick<LocalServer, 'edition' | 'version'>) =>
	`${EDITION_LABELS[server.edition]} ${gameVersionFor(server)}`

/**
 * Opens a setup of the server's game version and joins it. Offers to
 * install that version when none is here.
 */
export function PlayOnServer({
	server,
	size = 'default',
}: {
	server: LocalServer
	size?: 'default' | 'lg' | 'sm'
}) {
	const versions = useVersions()
	const selected = useSelectedVersion()
	const queryClient = useQueryClient()
	const setups = setupsFor(server, versions.data?.versions ?? [], selected)
	const available = useAvailableVersions(setups.length === 0)
	const install = useInstallVersion()
	const progress = useVersionProgress()
	const join = useMutation({
		mutationFn: (setup: VersionInfo) =>
			joinLocalServer(setup.id, server.port),
		onSuccess: (_, setup) =>
			toast.success(`Opening ${versionLabel(setup)}`, {
				description: `It joins ${server.name} when the game has started.`,
			}),
		onError: (error, setup) =>
			showVersionError(error, `Couldn’t start ${versionLabel(setup)}`),
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: versionsQueryKey }),
	})
	const disabled = server.status !== 'running' || join.isPending

	if (setups.length === 0) {
		const entry = available.data?.find((item) => gameMatches(server, item))
		const busy = entry && progress.some((item) => item.id === entry.id)
		return (
			<Button
				disabled={!entry || install.isPending || Boolean(busy)}
				onClick={() =>
					entry &&
					install.mutate({ id: entry.id, label: versionLabel(entry) })
				}
				size={size}
				title={
					entry
						? undefined
						: `${neededGame(server)} isn’t in the version list yet`
				}
				variant="secondary"
			>
				<HugeiconsIcon icon={Download04Icon} />
				{busy ? 'Installing…' : `Install ${neededGame(server)} to play`}
			</Button>
		)
	}
	const [first, ...rest] = setups
	return (
		<div className="flex">
			<Button
				className={cn(rest.length > 0 && 'rounded-r-none')}
				disabled={disabled}
				onClick={() => first && join.mutate(first)}
				size={size}
				title={
					server.status === 'running'
						? `Opens ${first ? versionLabel(first) : ''}`
						: 'Start the server first'
				}
			>
				<HugeiconsIcon icon={PlayIcon} />
				Play on this server
			</Button>
			{rest.length > 0 ? (
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button
								aria-label="Play in another setup"
								className="rounded-l-none border-l border-l-primary-foreground/20"
								disabled={disabled}
								size={size === 'lg' ? 'icon-lg' : 'icon'}
							/>
						}
					>
						<HugeiconsIcon icon={ArrowDown01Icon} />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="w-64">
						<DropdownMenuLabel>Play in</DropdownMenuLabel>
						{setups.map((setup) => (
							<DropdownMenuItem
								key={setup.id}
								onClick={() => join.mutate(setup)}
							>
								{versionLabel(setup)}
							</DropdownMenuItem>
						))}
					</DropdownMenuContent>
				</DropdownMenu>
			) : null}
		</div>
	)
}

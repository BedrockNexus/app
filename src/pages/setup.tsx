import {
	ArrowRight01Icon,
	Copy01Icon,
	Delete02Icon,
	FileExportIcon,
	Folder01Icon,
	MoreHorizontalIcon,
	PlayIcon,
	RefreshIcon,
	Search01Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
	openAddFromFile,
	openShare,
	openWorldPacks,
} from '@/components/content/content-dialogs'
import { ContentTab } from '@/components/content/content-tab'
import { Button } from '@/components/ui/button'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { ModdedMenuItems } from '@/components/versions/modded-card'
import {
	DeleteModdedDialog,
	RenameModdedDialog,
} from '@/components/versions/modded-dialogs'
import {
	LoaderNotice,
	ModsTab,
	RepairNotice,
} from '@/components/versions/mods-tab'
import {
	AddSetupDialog,
	DeleteSetupDialog,
	RenameSetupDialog,
} from '@/components/versions/setup-dialogs'
import {
	setSelectedVersion,
	showVersionError,
	usePlay,
	useSelectedVersion,
	useVersionAction,
	useVersions,
	versionsQueryKey,
} from '@/hooks/use-versions'
import { formatBytes, formatRelative } from '@/lib/format'
import { isModded, type ModdedVersionInfo } from '@/lib/modded'
import { isTauri, revealPath } from '@/lib/native'
import { cn } from '@/lib/utils'
import {
	backupWorlds,
	copyWorld,
	deleteWorld,
	EDITION_LABELS,
	exportWorld,
	isMainSetup,
	type LogFileInfo,
	listLogs,
	listScreenshots,
	listWorlds,
	openVersionData,
	readLog,
	readScreenshot,
	type ScreenshotInfo,
	type VersionInfo,
	versionLabel,
	type WorldInfo,
} from '@/lib/versions'
import { type SetupTab, setupRoute } from '@/router'

const plural = (count: number, word: string) =>
	`${count} ${word}${count === 1 ? '' : 's'}`

// --- Worlds ------------------------------------------------------------------

function useWorldAction(setupId: string) {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: ({
			run,
		}: {
			run: () => Promise<unknown>
			done: (result: unknown) => string
			failed: string
		}) => run(),
		onSuccess: (result, { done }) => toast.success(done(result)),
		onError: (error, { failed }) => showVersionError(error, failed),
		onSettled: () => {
			queryClient.invalidateQueries({ queryKey: ['worlds', setupId] })
			queryClient.invalidateQueries({ queryKey: versionsQueryKey })
		},
	})
}

function WorldIcon({ world }: { world: WorldInfo }) {
	return world.icon ? (
		<img
			alt=""
			className="size-14 shrink-0 rounded-md object-cover"
			draggable={false}
			src={world.icon}
		/>
	) : (
		<span className="grid size-14 shrink-0 place-items-center rounded-md bg-secondary font-display font-semibold text-lg text-muted-foreground">
			{world.name.slice(0, 1).toUpperCase()}
		</span>
	)
}

function DeleteWorldDialog({
	setup,
	world,
	onOpenChange,
}: {
	setup: VersionInfo
	world: WorldInfo
	onOpenChange: (open: boolean) => void
}) {
	const action = useWorldAction(setup.id)
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Delete {world.name}?</DialogTitle>
					<DialogDescription>
						The world is deleted from {versionLabel(setup)} for
						good. Export it first if you might want it back.
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button
						onClick={() => onOpenChange(false)}
						variant="outline"
					>
						Cancel
					</Button>
					<Button
						disabled={action.isPending}
						onClick={() =>
							action.mutate(
								{
									run: () =>
										deleteWorld(setup.id, world.folder),
									done: () => `Deleted ${world.name}`,
									failed: 'Couldn’t delete the world',
								},
								{ onSuccess: () => onOpenChange(false) },
							)
						}
						variant="destructive"
					>
						Delete world
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

function WorldRow({
	setup,
	world,
	others,
	first,
}: {
	setup: VersionInfo
	world: WorldInfo
	/** Setups of the same edition it can be copied into. */
	others: VersionInfo[]
	first: boolean
}) {
	const action = useWorldAction(setup.id)
	const [deleting, setDeleting] = useState(false)
	return (
		<div
			className={cn(
				'flex flex-wrap items-center gap-3.5 px-4 py-3',
				!first && 'border-t',
			)}
		>
			<WorldIcon world={world} />
			<span className="flex min-w-48 flex-1 flex-col gap-0.5">
				<span className="font-semibold">{world.name}</span>
				<span className="text-muted-foreground text-xs">
					{[
						formatBytes(world.size),
						world.modified
							? `played ${formatRelative(world.modified)}`
							: null,
						world.packs > 0
							? `${plural(world.packs, 'pack')} on`
							: 'no packs',
					]
						.filter(Boolean)
						.join(' · ')}
				</span>
			</span>
			<Button
				disabled={action.isPending}
				onClick={() =>
					action.mutate({
						run: () => exportWorld(setup.id, world.folder),
						done: (path) => `Exported to ${path}`,
						failed: 'Couldn’t export the world',
					})
				}
				size="sm"
				variant="outline"
			>
				<HugeiconsIcon icon={FileExportIcon} />
				Export
			</Button>
			<DropdownMenu>
				<DropdownMenuTrigger
					render={
						<Button
							aria-label={`More for ${world.name}`}
							size="icon-sm"
							variant="ghost"
						/>
					}
				>
					<HugeiconsIcon icon={MoreHorizontalIcon} />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-64">
					<DropdownMenuItem
						onClick={() => openWorldPacks(setup.id, world.folder)}
					>
						Packs…
					</DropdownMenuItem>
					<DropdownMenuItem onClick={() => revealPath(world.path)}>
						<HugeiconsIcon icon={Folder01Icon} />
						Show in folder
					</DropdownMenuItem>
					{others.length > 0 ? (
						<DropdownMenuGroup>
							<DropdownMenuSeparator />
							<DropdownMenuLabel>Copy into</DropdownMenuLabel>
							{others.map((other) => (
								<DropdownMenuItem
									key={other.id}
									onClick={() =>
										action.mutate({
											run: () =>
												copyWorld(
													setup.id,
													world.folder,
													other.id,
												),
											done: (result) => {
												const packs = result as number
												return `Copied ${world.name} into ${versionLabel(other)}${packs ? ` with ${packs} pack${packs === 1 ? '' : 's'} it uses` : ''}`
											},
											failed: 'Couldn’t copy the world',
										})
									}
								>
									<HugeiconsIcon icon={Copy01Icon} />
									{versionLabel(other)}
								</DropdownMenuItem>
							))}
						</DropdownMenuGroup>
					) : null}
					<DropdownMenuSeparator />
					<DropdownMenuItem
						onClick={() => setDeleting(true)}
						variant="destructive"
					>
						<HugeiconsIcon icon={Delete02Icon} />
						Delete…
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			{deleting ? (
				<DeleteWorldDialog
					onOpenChange={setDeleting}
					setup={setup}
					world={world}
				/>
			) : null}
		</div>
	)
}

function WorldsTab({
	setup,
	rows,
}: {
	setup: VersionInfo
	rows: VersionInfo[]
}) {
	const worlds = useQuery({
		queryKey: ['worlds', setup.id],
		queryFn: () => listWorlds(setup.id),
		enabled: isTauri(),
	})
	const action = useVersionAction()
	// Setups that share this one's folder would only copy onto themselves.
	const others = rows.filter(
		(row) =>
			row.id !== setup.id &&
			row.edition === setup.edition &&
			(row.ownData || setup.ownData),
	)
	if (worlds.isPending) return <Skeleton className="h-60" />
	if (worlds.isError) {
		return (
			<Empty className="border">
				<EmptyHeader>
					<EmptyTitle>Couldn’t read the worlds</EmptyTitle>
					<EmptyDescription>{String(worlds.error)}</EmptyDescription>
				</EmptyHeader>
			</Empty>
		)
	}
	const list = worlds.data ?? []
	const total = list.reduce((sum, world) => sum + world.size, 0)
	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center gap-2">
				<span className="text-muted-foreground text-sm">
					{plural(list.length, 'world')}
					{total ? ` · ${formatBytes(total)}` : ''}
				</span>
				<span className="flex-1" />
				<Button
					disabled={list.length === 0 || action.isPending}
					onClick={() =>
						action.mutate({
							run: () => backupWorlds(setup.id),
							done: (path) => `Worlds backed up to ${path}`,
							failed: 'Couldn’t back up worlds',
						})
					}
					size="sm"
					variant="outline"
				>
					Back up all worlds
				</Button>
				<Button
					onClick={() => openVersionData(setup.id)}
					size="sm"
					variant="ghost"
				>
					<HugeiconsIcon icon={Folder01Icon} />
					Open folder
				</Button>
			</div>
			{list.length === 0 ? (
				<Empty className="border">
					<EmptyHeader>
						<EmptyTitle>No worlds yet</EmptyTitle>
						<EmptyDescription>
							Play {versionLabel(setup)} and create one, or copy a
							world in from another setup’s Worlds tab.
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			) : (
				<div className="overflow-hidden rounded-lg border bg-card">
					{list.map((world, index) => (
						<WorldRow
							first={index === 0}
							key={world.folder}
							others={others}
							setup={setup}
							world={world}
						/>
					))}
				</div>
			)}
		</div>
	)
}

// --- Screenshots -------------------------------------------------------------

function useScreenshot(setupId: string, shot: string) {
	return useQuery({
		queryKey: ['screenshot', setupId, shot],
		queryFn: () => readScreenshot(setupId, shot),
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: 60_000,
	})
}

/** Loads a screenshot once it scrolls into view. */
function ScreenshotThumb({
	setupId,
	shot,
	onOpen,
}: {
	setupId: string
	shot: ScreenshotInfo
	onOpen: () => void
}) {
	const ref = useRef<HTMLButtonElement>(null)
	const [visible, setVisible] = useState(false)
	useEffect(() => {
		const node = ref.current
		if (!node) return
		const observer = new IntersectionObserver(
			([entry]) => {
				if (entry?.isIntersecting) {
					setVisible(true)
					observer.disconnect()
				}
			},
			{ rootMargin: '200px' },
		)
		observer.observe(node)
		return () => observer.disconnect()
	}, [])
	const image = useQuery({
		queryKey: ['screenshot', setupId, shot.id],
		queryFn: () => readScreenshot(setupId, shot.id),
		enabled: visible,
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: 60_000,
	})
	return (
		<button
			className="group relative aspect-video overflow-hidden rounded-md border bg-secondary"
			onClick={onOpen}
			ref={ref}
			type="button"
		>
			{image.data ? (
				<img
					alt={`Screenshot ${shot.taken ? formatRelative(shot.taken) : ''}`}
					className="size-full object-cover transition-transform group-hover:scale-[1.03]"
					draggable={false}
					src={image.data}
				/>
			) : (
				<Skeleton className="size-full rounded-none" />
			)}
			{shot.taken ? (
				<span className="absolute right-1.5 bottom-1.5 rounded-sm bg-black/60 px-1.5 text-[11px] text-white">
					{formatRelative(shot.taken)}
				</span>
			) : null}
		</button>
	)
}

function ScreenshotViewer({
	setupId,
	shot,
	onOpenChange,
}: {
	setupId: string
	shot: ScreenshotInfo
	onOpenChange: (open: boolean) => void
}) {
	const image = useScreenshot(setupId, shot.id)
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent className="sm:max-w-[min(1100px,92vw)]">
				<DialogHeader>
					<DialogTitle>
						Screenshot
						{shot.taken ? ` · ${formatRelative(shot.taken)}` : ''}
					</DialogTitle>
				</DialogHeader>
				{image.data ? (
					<img
						alt=""
						className="max-h-[70vh] w-full rounded-md object-contain"
						src={image.data}
					/>
				) : (
					<Skeleton className="aspect-video w-full" />
				)}
				<DialogFooter>
					<span className="mr-auto self-center text-muted-foreground text-xs">
						{formatBytes(shot.size)}
					</span>
					<Button
						onClick={() => revealPath(shot.path)}
						variant="outline"
					>
						<HugeiconsIcon icon={Folder01Icon} />
						Show in folder
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

const SHOTS_PAGE = 36

function ScreenshotsTab({ setup }: { setup: VersionInfo }) {
	const shots = useQuery({
		queryKey: ['screenshots', setup.id],
		queryFn: () => listScreenshots(setup.id),
		enabled: isTauri(),
	})
	const [open, setOpen] = useState<ScreenshotInfo | null>(null)
	const [limit, setLimit] = useState(SHOTS_PAGE)
	if (shots.isPending) return <Skeleton className="h-60" />
	const list = shots.data ?? []
	if (list.length === 0) {
		return (
			<Empty className="border">
				<EmptyHeader>
					<EmptyTitle>No screenshots yet</EmptyTitle>
					<EmptyDescription>
						Screenshots you take in {versionLabel(setup)} show up
						here.
					</EmptyDescription>
				</EmptyHeader>
			</Empty>
		)
	}
	return (
		<div className="flex flex-col gap-3">
			<span className="text-muted-foreground text-sm">
				{plural(list.length, 'screenshot')}
			</span>
			<div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
				{list.slice(0, limit).map((shot) => (
					<ScreenshotThumb
						key={shot.id}
						onOpen={() => setOpen(shot)}
						setupId={setup.id}
						shot={shot}
					/>
				))}
			</div>
			{list.length > limit ? (
				<Button
					className="self-center"
					onClick={() => setLimit(limit + SHOTS_PAGE)}
					variant="outline"
				>
					Show more
				</Button>
			) : null}
			{open ? (
				<ScreenshotViewer
					onOpenChange={() => setOpen(null)}
					setupId={setup.id}
					shot={open}
				/>
			) : null}
		</div>
	)
}

// --- Content logs ------------------------------------------------------------

type Level = 'error' | 'warning' | 'info'

function levelOf(line: string): Level {
	const tag = line.slice(0, 80).toLowerCase()
	if (tag.includes('[error]') || tag.includes('error]-')) return 'error'
	if (tag.includes('[warning]') || tag.includes('warning]-')) return 'warning'
	// LeviLamina: "[2026-12-12 20:06:46.402 WRN][Mod]".
	if (/^\[[^\]]* (err|fat)\]/.test(tag)) return 'error'
	if (/^\[[^\]]* wrn\]/.test(tag)) return 'warning'
	return 'info'
}

function LogViewer({
	setup,
	log,
	live,
}: {
	setup: VersionInfo
	log: LogFileInfo
	/** The newest log while the game runs: keep reading it. */
	live: boolean
}) {
	const text = useQuery({
		queryKey: ['log', setup.id, log.name],
		queryFn: () => readLog(setup.id, log.name),
		refetchInterval: live ? 3000 : false,
	})
	const [query, setQuery] = useState('')
	const [problemsOnly, setProblemsOnly] = useState(false)
	const lines = useMemo(() => {
		const all = (text.data?.text ?? '')
			.split(/\r?\n/)
			.filter((line) => line.trim())
			.map((line) => ({ line, level: levelOf(line) }))
		const needle = query.trim().toLowerCase()
		return all.filter(
			(item) =>
				(!problemsOnly || item.level !== 'info') &&
				(!needle || item.line.toLowerCase().includes(needle)),
		)
	}, [text.data, query, problemsOnly])
	const errors = lines.filter((item) => item.level === 'error').length
	return (
		<div className="flex min-w-0 flex-1 flex-col gap-2.5">
			<div className="flex flex-wrap items-center gap-3">
				<div className="relative max-w-72 flex-1">
					<HugeiconsIcon
						className="-translate-y-1/2 absolute top-1/2 left-2.5 size-4 text-muted-foreground"
						icon={Search01Icon}
					/>
					<Input
						aria-label="Filter lines"
						className="pl-8"
						onChange={(event) => setQuery(event.target.value)}
						placeholder="Filter lines"
						value={query}
					/>
				</div>
				<label
					className="flex items-center gap-2 text-sm"
					htmlFor="problems-only"
				>
					<Switch
						checked={problemsOnly}
						id="problems-only"
						onCheckedChange={setProblemsOnly}
					/>
					Errors and warnings only
				</label>
				<span className="flex-1" />
				{live ? (
					<span className="flex items-center gap-1.5 text-online text-xs">
						<span className="size-1.5 rounded-full bg-online" />
						Live
					</span>
				) : null}
				<Button
					onClick={() => text.refetch()}
					size="icon-sm"
					variant="ghost"
				>
					<HugeiconsIcon icon={RefreshIcon} />
					<span className="sr-only">Reload</span>
				</Button>
				<Button
					onClick={() => revealPath(log.path)}
					size="sm"
					variant="ghost"
				>
					<HugeiconsIcon icon={Folder01Icon} />
					Show file
				</Button>
			</div>
			<div className="h-[520px] overflow-auto rounded-lg border bg-sidebar p-3 font-mono text-[12px] leading-relaxed">
				{text.isPending ? (
					<Skeleton className="h-full" />
				) : lines.length === 0 ? (
					<p className="text-muted-foreground">
						{query || problemsOnly
							? 'No lines match.'
							: 'This log is empty.'}
					</p>
				) : (
					<>
						{text.data?.truncated ? (
							<p className="pb-2 text-muted-foreground">
								Showing the end of a long log.
							</p>
						) : null}
						{lines.map((item, index) => (
							<div
								className={cn(
									'whitespace-pre-wrap break-all',
									item.level === 'error' &&
										'text-destructive',
									item.level === 'warning' &&
										'text-amber-300',
									item.level === 'info' &&
										'text-secondary-foreground',
								)}
								// Lines repeat, so the position is the key.
								// biome-ignore lint/suspicious/noArrayIndexKey: see above
								key={index}
							>
								{item.line}
							</div>
						))}
					</>
				)}
			</div>
			<span className="text-muted-foreground text-xs">
				{plural(lines.length, 'line')}
				{errors ? ` · ${plural(errors, 'error')}` : ''}
			</span>
		</div>
	)
}

/** The mod loader's logs are listed as `mods/…`, next to content logs. */
const isModLog = (name: string) => name.startsWith('mods/')

function LogsTab({ setup, running }: { setup: VersionInfo; running: boolean }) {
	const logs = useQuery({
		queryKey: ['logs', setup.id],
		queryFn: () => listLogs(setup.id),
		enabled: isTauri(),
		refetchInterval: running ? 10_000 : false,
	})
	const [picked, setPicked] = useState<string | null>(null)
	if (logs.isPending) return <Skeleton className="h-60" />
	const list = logs.data ?? []
	if (list.length === 0) {
		return (
			<Empty className="border">
				<EmptyHeader>
					<EmptyTitle>No logs yet</EmptyTitle>
					<EmptyDescription>
						Content logs list add-on script and JSON errors. Turn
						them on in Minecraft under Settings › Creator › Content
						Log File, then play {versionLabel(setup)}.
					</EmptyDescription>
				</EmptyHeader>
			</Empty>
		)
	}
	const current = list.find((log) => log.name === picked) ?? list[0]
	return (
		<div className="flex flex-wrap items-start gap-4">
			<nav
				aria-label="Logs"
				className="flex max-h-[600px] w-60 shrink-0 flex-col gap-0.5 overflow-y-auto"
			>
				{list.map((log) => (
					<button
						className={cn(
							'flex flex-col rounded-md px-3 py-2 text-left transition-colors hover:bg-secondary',
							log.name === current?.name && 'bg-secondary',
						)}
						key={log.name}
						onClick={() => setPicked(log.name)}
						type="button"
					>
						<span className="font-medium text-sm">
							{log.modified
								? new Date(log.modified).toLocaleString(
										undefined,
										{
											dateStyle: 'medium',
											timeStyle: 'short',
										},
									)
								: log.name}
						</span>
						<span className="text-muted-foreground text-xs">
							{[
								setup.modded
									? isModLog(log.name)
										? log.name === 'mods/latest.log'
											? 'LeviLamina'
											: log.name.slice('mods/'.length)
										: 'Content log'
									: null,
								formatBytes(log.size) ?? 'Empty',
							]
								.filter(Boolean)
								.join(' · ')}
						</span>
					</button>
				))}
			</nav>
			{current ? (
				<LogViewer
					key={current.name}
					live={
						running &&
						current.name ===
							list.find(
								(log) =>
									isModLog(log.name) ===
									isModLog(current.name),
							)?.name
					}
					log={current}
					setup={setup}
				/>
			) : null}
		</div>
	)
}

// --- The page ----------------------------------------------------------------

const TABS: { id: SetupTab; label: string }[] = [
	{ id: 'content', label: 'Content' },
	{ id: 'mods', label: 'Mods' },
	{ id: 'worlds', label: 'Worlds' },
	{ id: 'screenshots', label: 'Screenshots' },
	{ id: 'logs', label: 'Logs' },
]

function SetupHeader({
	setup,
	main,
	rows,
}: {
	setup: VersionInfo
	main: VersionInfo
	rows: VersionInfo[]
}) {
	const navigate = useNavigate()
	const { tab } = setupRoute.useSearch()
	const play = usePlay()
	const action = useVersionAction()
	const selected = useSelectedVersion()
	const versions = useVersions()
	const running = Boolean(versions.data?.running)
	const [renaming, setRenaming] = useState(false)
	const [deleting, setDeleting] = useState(false)
	const [adding, setAdding] = useState(false)
	const isMain = isMainSetup(setup)
	const siblings = rows.filter((row) => row.baseId === setup.baseId)
	return (
		<header className="flex flex-col gap-4">
			<nav
				aria-label="Breadcrumb"
				className="flex items-center gap-1.5 text-muted-foreground text-sm"
			>
				<Link
					className="hover:text-foreground"
					search={{ tab: 'installed' }}
					to="/versions"
				>
					Versions
				</Link>
				<HugeiconsIcon className="size-3.5" icon={ArrowRight01Icon} />
				<span>{versionLabel(main)}</span>
			</nav>
			<div className="flex flex-wrap items-end gap-4">
				<div className="flex min-w-80 flex-1 flex-col gap-1.5">
					<span className="font-mono text-[12px] text-highlight tracking-[0.06em]">
						{EDITION_LABELS[setup.edition].toUpperCase()}{' '}
						{setup.version}
					</span>
					<h1 className="font-bold font-display text-[34px] leading-none">
						{setup.setupName ?? 'Main'}
					</h1>
					<p className="text-muted-foreground">
						{[
							plural(setup.worlds, 'world'),
							plural(setup.packs, 'pack'),
							setup.lastPlayedAt
								? `played ${formatRelative(setup.lastPlayedAt)}`
								: 'not played yet',
							isMain
								? setup.ownData
									? 'its own worlds'
									: 'your main worlds'
								: null,
						]
							.filter(Boolean)
							.join(' · ')}
					</p>
				</div>
				{siblings.length > 1 ? (
					<nav
						aria-label="Setups"
						className="flex gap-1 rounded-lg border bg-sidebar p-1"
					>
						{siblings.map((sibling) => (
							<Link
								className={cn(
									'flex h-9 items-center rounded-md px-3 font-semibold transition-colors',
									sibling.id === setup.id
										? 'bg-secondary text-foreground'
										: 'text-muted-foreground hover:text-foreground',
								)}
								key={sibling.id}
								params={{ id: sibling.id }}
								search={{ tab }}
								to="/versions/$id"
							>
								{sibling.setupName ?? 'Main'}
							</Link>
						))}
					</nav>
				) : null}
				<div className="flex items-center gap-2">
					<Button
						disabled={play.isPending || running}
						onClick={() => play.mutate(setup)}
						size="lg"
					>
						<HugeiconsIcon icon={PlayIcon} />
						{running ? 'Playing' : 'Play'}
					</Button>
					<DropdownMenu>
						<DropdownMenuTrigger
							render={
								<Button
									aria-label={`More for ${versionLabel(setup)}`}
									size="icon-lg"
									variant="outline"
								/>
							}
						>
							<HugeiconsIcon icon={MoreHorizontalIcon} />
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" className="w-64">
							<DropdownMenuItem
								disabled={selected?.id === setup.id}
								onClick={() => {
									setSelectedVersion(setup.id)
									toast.success(
										`${versionLabel(setup)} is picked next to Play`,
										{
											description:
												'Add-ons you install go into it.',
										},
									)
								}}
							>
								{selected?.id === setup.id
									? 'Picked next to Play'
									: 'Pick next to Play'}
							</DropdownMenuItem>
							<DropdownMenuItem onClick={() => openShare(setup)}>
								Share as a file…
							</DropdownMenuItem>
							<DropdownMenuItem
								onClick={() => openVersionData(setup.id)}
							>
								Open its folder
							</DropdownMenuItem>
							<DropdownMenuItem
								onClick={() =>
									action.mutate({
										run: () => backupWorlds(setup.id),
										done: (path) =>
											`Worlds backed up to ${path}`,
										failed: 'Couldn’t back up worlds',
									})
								}
							>
								Back up worlds
							</DropdownMenuItem>
							<DropdownMenuSeparator />
							<DropdownMenuItem onClick={() => setAdding(true)}>
								Add another setup…
							</DropdownMenuItem>
							{!isMain ? (
								<>
									<DropdownMenuItem
										onClick={() => setRenaming(true)}
									>
										Rename…
									</DropdownMenuItem>
									<DropdownMenuItem
										onClick={() => setDeleting(true)}
										variant="destructive"
									>
										Delete…
									</DropdownMenuItem>
								</>
							) : null}
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
			</div>
			{renaming ? (
				<RenameSetupDialog
					onOpenChange={setRenaming}
					open
					setup={setup}
				/>
			) : null}
			{deleting ? (
				<DeleteSetupDialog
					onDeleted={() =>
						navigate({
							to: '/versions/$id',
							params: { id: setup.baseId },
							search: { tab: 'content' },
						})
					}
					onOpenChange={setDeleting}
					open
					setup={setup}
				/>
			) : null}
			{adding ? (
				<AddSetupDialog
					onOpenChange={setAdding}
					open
					version={main}
					versions={rows}
				/>
			) : null}
		</header>
	)
}

/** The header of a modded version: no setups, and its own actions. */
function ModdedHeader({ version }: { version: ModdedVersionInfo }) {
	const navigate = useNavigate()
	const play = usePlay()
	const selected = useSelectedVersion()
	const versions = useVersions()
	const running = Boolean(versions.data?.running)
	const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null)
	const { name, loaderVersion, mods, needsRepair } = version.modded
	return (
		<header className="flex flex-col gap-4">
			<nav
				aria-label="Breadcrumb"
				className="flex items-center gap-1.5 text-muted-foreground text-sm"
			>
				<Link
					className="hover:text-foreground"
					search={{ tab: 'installed' }}
					to="/versions"
				>
					Versions
				</Link>
				<HugeiconsIcon className="size-3.5" icon={ArrowRight01Icon} />
				<span>Modded</span>
			</nav>
			<div className="flex flex-wrap items-end gap-4">
				<div className="flex min-w-80 flex-1 flex-col gap-1.5">
					<span className="font-mono text-[12px] text-violet-300 tracking-[0.06em]">
						MINECRAFT {version.version} · LEVILAMINA {loaderVersion}
					</span>
					<h1 className="font-bold font-display text-[34px] leading-none">
						{name}
					</h1>
					<p className="text-muted-foreground">
						{[
							plural(mods, 'mod'),
							plural(version.worlds, 'world'),
							plural(version.packs, 'pack'),
							version.lastPlayedAt
								? `played ${formatRelative(version.lastPlayedAt)}`
								: 'not played yet',
						].join(' · ')}
					</p>
				</div>
				<div className="flex items-center gap-2">
					<Button
						disabled={play.isPending || running || needsRepair}
						onClick={() => play.mutate(version)}
						size="lg"
					>
						<HugeiconsIcon icon={PlayIcon} />
						{running ? 'Playing' : 'Play'}
					</Button>
					<DropdownMenu>
						<DropdownMenuTrigger
							render={
								<Button
									aria-label={`More for ${name}`}
									size="icon-lg"
									variant="outline"
								/>
							}
						>
							<HugeiconsIcon icon={MoreHorizontalIcon} />
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" className="w-64">
							<DropdownMenuItem
								disabled={selected?.id === version.id}
								onClick={() => {
									setSelectedVersion(version.id)
									toast.success(
										`${name} is picked next to Play`,
									)
								}}
							>
								{selected?.id === version.id
									? 'Picked next to Play'
									: 'Pick next to Play'}
							</DropdownMenuItem>
							<ModdedMenuItems
								onDelete={() => setDialog('delete')}
								onRename={() => setDialog('rename')}
								version={version}
							/>
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
			</div>
			<RepairNotice version={version} />
			<LoaderNotice version={version} />
			{dialog === 'rename' ? (
				<RenameModdedDialog
					onOpenChange={() => setDialog(null)}
					version={version}
				/>
			) : null}
			{dialog === 'delete' ? (
				<DeleteModdedDialog
					onDeleted={() =>
						navigate({
							to: '/versions',
							search: { tab: 'installed' },
						})
					}
					onOpenChange={() => setDialog(null)}
					version={version}
				/>
			) : null}
		</header>
	)
}

export function SetupPage() {
	const { id } = setupRoute.useParams()
	const { tab } = setupRoute.useSearch()
	const navigate = useNavigate({ from: setupRoute.fullPath })
	const versions = useVersions()
	const rows = versions.data?.versions ?? []
	const setup = rows.find((row) => row.id === id)
	const main = rows.find((row) => row.id === setup?.baseId)

	if (!isTauri()) {
		return (
			<div className="px-8 py-10">
				<Empty>
					<EmptyHeader>
						<EmptyTitle>Open the desktop app</EmptyTitle>
						<EmptyDescription>
							Setups live on your PC, so only the BedrockNexus app
							can show them.
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			</div>
		)
	}
	if (versions.isPending) {
		return (
			<div className="px-8 pt-2 pb-10">
				<Skeleton className="h-80" />
			</div>
		)
	}
	if (!setup || !main) {
		return (
			<div className="px-8 py-10">
				<Empty className="border">
					<EmptyHeader>
						<EmptyTitle>This setup isn’t here any more</EmptyTitle>
						<EmptyDescription>
							It may have been deleted, or its version
							uninstalled.
						</EmptyDescription>
					</EmptyHeader>
					<Button
						nativeButton={false}
						render={
							<Link
								search={{ tab: 'installed' }}
								to="/versions"
							/>
						}
						variant="outline"
					>
						Back to Versions
					</Button>
				</Empty>
			</div>
		)
	}

	const counts: Partial<Record<SetupTab, number>> = {
		content: setup.packs,
		mods: setup.modded?.mods,
		worlds: setup.worlds,
	}
	return (
		<div className="flex flex-col gap-5 px-8 pt-2 pb-10">
			{isModded(setup) ? (
				<ModdedHeader version={setup} />
			) : (
				<SetupHeader main={main} rows={rows} setup={setup} />
			)}
			<div
				aria-label={versionLabel(setup)}
				className="flex items-center gap-1 border-b"
				role="tablist"
			>
				{TABS.filter((item) => item.id !== 'mods' || setup.modded).map(
					(item) => (
						<button
							aria-selected={tab === item.id}
							className={cn(
								'-mb-px flex items-center gap-2 border-b-2 px-3.5 py-2.5 font-semibold transition-colors',
								tab === item.id
									? 'border-primary text-foreground'
									: 'border-transparent text-muted-foreground hover:text-foreground',
							)}
							key={item.id}
							onClick={() =>
								navigate({ search: { tab: item.id } })
							}
							role="tab"
							type="button"
						>
							{item.label}
							{counts[item.id] !== undefined ? (
								<span className="rounded-sm bg-secondary px-1.5 font-mono text-[11px] text-muted-foreground">
									{counts[item.id]}
								</span>
							) : null}
						</button>
					),
				)}
			</div>
			{tab === 'mods' && isModded(setup) ? (
				<ModsTab version={setup} />
			) : tab === 'content' || tab === 'mods' ? (
				<div className="flex flex-col gap-3">
					<div className="flex flex-wrap items-center gap-3">
						<p className="flex-1 text-muted-foreground text-sm">
							Turn packs on per world, set the resource packs
							every world uses, and clean up packs nothing uses.
						</p>
						<Button
							onClick={() => openAddFromFile(setup.id)}
							size="sm"
							variant="outline"
						>
							Add from file
						</Button>
						<Button
							onClick={() => {
								setSelectedVersion(setup.id)
								navigate({
									to: '/browse/$section',
									params: { section: 'addons' },
								})
							}}
							size="sm"
						>
							{setup.modded
								? 'Find add-ons'
								: 'Find add-ons for this setup'}
						</Button>
					</div>
					<ContentTab rows={rows} setup={setup} />
				</div>
			) : tab === 'worlds' ? (
				<WorldsTab rows={rows} setup={setup} />
			) : tab === 'screenshots' ? (
				<ScreenshotsTab setup={setup} />
			) : (
				<LogsTab
					running={Boolean(versions.data?.running)}
					setup={setup}
				/>
			)}
		</div>
	)
}

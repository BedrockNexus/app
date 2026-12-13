import {
	Cancel01Icon,
	Download04Icon,
	MoreHorizontalIcon,
	PlayIcon,
	Tick02Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import {
	openImport,
	openShare,
	openSharedSetup,
} from '@/components/content/content-dialogs'
import { Chip } from '@/components/discover/discover-header'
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
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { ProgressBar } from '@/components/version-progress'
import { ModdedSection } from '@/components/versions/modded-card'
import {
	AddSetupDialog,
	DeleteSetupDialog,
	RenameSetupDialog,
} from '@/components/versions/setup-dialogs'
import { GameUpdateNotice } from '@/components/versions/update-dialog'
import { useUpdateFor } from '@/hooks/use-game-updates'
import {
	useAvailableVersions,
	useInstallVersion,
	usePlay,
	useVersionAction,
	useVersionProgress,
	useVersions,
} from '@/hooks/use-versions'
import { formatBytes, formatRelative } from '@/lib/format'
import { isModded } from '@/lib/modded'
import { isTauri } from '@/lib/native'
import { openExternal } from '@/lib/open'
import { cn } from '@/lib/utils'
import {
	type AvailableVersion,
	backupWorlds,
	cancelVersionInstall,
	copyWorlds,
	type Edition,
	isMainSetup,
	openVersionData,
	openVersionsFolder,
	setDefaultVersion,
	setKeepVersion,
	setOwnData,
	uninstallVersion,
	type VersionInfo,
	type VersionProgress,
	type VersionsOverview,
	versionLabel,
} from '@/lib/versions'
import { versionsRoute } from '@/router'

const STORE_LINKS: Record<Edition, string> = {
	release: 'ms-windows-store://pdp/?ProductId=9NBLGGH2JHXJ',
	preview: 'ms-windows-store://pdp/?ProductId=9P5X4QVLC2XR',
}

function Tag({
	tone = 'muted',
	children,
}: {
	tone?: 'gold' | 'blue' | 'muted' | 'green'
	children: string
}) {
	return (
		<span
			className={cn(
				'rounded-sm px-1.5 py-0.5 font-semibold text-[11px]',
				tone === 'gold' && 'bg-primary/15 text-primary',
				tone === 'blue' && 'bg-sky-400/10 text-sky-300',
				tone === 'green' && 'bg-online/10 text-online',
				tone === 'muted' && 'bg-secondary text-muted-foreground',
			)}
		>
			{children}
		</span>
	)
}

function shortLabel(version: VersionInfo) {
	return version.edition === 'preview'
		? 'PRE'
		: version.version.split('.').slice(0, 2).join('.')
}

function meta(version: VersionInfo) {
	return [
		version.size ? formatBytes(version.size) : null,
		`${version.worlds} world${version.worlds === 1 ? '' : 's'}`,
		`${version.packs} pack${version.packs === 1 ? '' : 's'}`,
		version.lastPlayedAt
			? `played ${formatRelative(version.lastPlayedAt)}`
			: null,
	]
		.filter(Boolean)
		.join(' · ')
}

function setupMeta(version: VersionInfo) {
	return [
		`${version.worlds} world${version.worlds === 1 ? '' : 's'}`,
		`${version.packs} pack${version.packs === 1 ? '' : 's'}`,
		version.lastPlayedAt
			? `played ${formatRelative(version.lastPlayedAt)}`
			: 'not played yet',
	].join(' · ')
}

function CopyWorldsDialog({
	target,
	versions,
	open,
	onOpenChange,
}: {
	target: VersionInfo
	versions: VersionInfo[]
	open: boolean
	onOpenChange: (open: boolean) => void
}) {
	const sources = versions.filter(
		(v) =>
			v.id !== target.id && v.edition === target.edition && v.worlds > 0,
	)
	const [from, setFrom] = useState<string | null>(sources[0]?.id ?? null)
	const action = useVersionAction()
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						Copy worlds into {versionLabel(target)}
					</DialogTitle>
					<DialogDescription>
						Worlds are copied, never moved, so the other version
						keeps its own. Worlds with the same folder name are
						skipped.
					</DialogDescription>
				</DialogHeader>
				{sources.length === 0 ? (
					<p className="text-muted-foreground">
						No other {target.edition} version has worlds yet.
					</p>
				) : (
					<Select
						items={sources.map((v) => ({
							value: v.id,
							label: `${versionLabel(v)} · ${v.worlds} worlds`,
						}))}
						onValueChange={(value) => setFrom(value as string)}
						value={from}
					>
						<SelectTrigger
							aria-label="Copy from"
							className="w-full"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{sources.map((v) => (
								<SelectItem key={v.id} value={v.id}>
									{versionLabel(v)} · {v.worlds} worlds
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				)}
				<DialogFooter>
					<Button
						onClick={() => onOpenChange(false)}
						variant="outline"
					>
						Cancel
					</Button>
					<Button
						disabled={!from || action.isPending}
						onClick={() =>
							from &&
							action.mutate(
								{
									run: () => copyWorlds(from, target.id),
									done: (result) => {
										const { worlds, packs } = result as {
											worlds: number
											packs: number
										}
										return `Copied ${worlds} world${worlds === 1 ? '' : 's'}${packs ? ` and ${packs} pack${packs === 1 ? '' : 's'} they use` : ''}`
									},
									failed: 'Couldn’t copy worlds',
								},
								{ onSuccess: () => onOpenChange(false) },
							)
						}
					>
						{action.isPending ? 'Copying…' : 'Copy worlds'}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

function UninstallDialog({
	version,
	setups,
	open,
	onOpenChange,
}: {
	version: VersionInfo
	/** How many extra setups it has. */
	setups: number
	open: boolean
	onOpenChange: (open: boolean) => void
}) {
	const [deleteWorlds, setDeleteWorlds] = useState(false)
	const action = useVersionAction()
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						Uninstall {versionLabel(version)}?
					</DialogTitle>
					<DialogDescription>
						This frees{' '}
						{version.size ? formatBytes(version.size) : 'its space'}
						.{' '}
						{version.ownData || setups > 0
							? 'Its worlds and packs are kept unless you choose otherwise, so reinstalling brings them back.'
							: 'It uses your main worlds, which stay where they are.'}
					</DialogDescription>
				</DialogHeader>
				{version.ownData || setups > 0 ? (
					<label
						className="flex items-center gap-3"
						htmlFor="delete-worlds"
					>
						<Switch
							checked={deleteWorlds}
							id="delete-worlds"
							onCheckedChange={setDeleteWorlds}
						/>
						<span>
							{setups > 0
								? `Also delete the worlds and packs of its ${setups + 1} setups`
								: `Also delete its ${version.worlds} world${version.worlds === 1 ? '' : 's'} and packs`}
						</span>
					</label>
				) : null}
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
										uninstallVersion(
											version.id,
											deleteWorlds,
										),
									done: () =>
										`Uninstalled ${versionLabel(version)}`,
									failed: 'Couldn’t uninstall',
								},
								{ onSuccess: () => onOpenChange(false) },
							)
						}
						variant="destructive"
					>
						Uninstall
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

function SetupRow({ setup, first }: { setup: VersionInfo; first: boolean }) {
	const play = usePlay()
	const [renaming, setRenaming] = useState(false)
	const [deleting, setDeleting] = useState(false)
	const main = isMainSetup(setup)
	return (
		<div
			className={cn(
				'flex flex-wrap items-center gap-3 px-3.5 py-2.5',
				!first && 'border-t',
			)}
		>
			<span className="flex min-w-48 flex-1 flex-col gap-0.5">
				<Link
					className="font-semibold hover:text-primary"
					params={{ id: setup.id }}
					search={{ tab: 'content' }}
					to="/versions/$id"
				>
					{setup.setupName ?? 'Main'}
					{main ? (
						<span className="ml-2 font-normal text-muted-foreground text-xs">
							{setup.ownData
								? 'its own worlds'
								: 'your main worlds'}
						</span>
					) : null}
				</Link>
				<span className="text-muted-foreground text-xs">
					{setupMeta(setup)}
				</span>
			</span>
			<Button
				disabled={play.isPending}
				onClick={() => play.mutate(setup)}
				size="sm"
				variant={main ? 'secondary' : 'outline'}
			>
				<HugeiconsIcon icon={PlayIcon} />
				Play
			</Button>
			<Button
				nativeButton={false}
				render={
					<Link
						params={{ id: setup.id }}
						search={{ tab: 'content' }}
						to="/versions/$id"
					/>
				}
				size="sm"
				variant="ghost"
			>
				Open
			</Button>
			{!main ? (
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button
								aria-label={`More for ${versionLabel(setup)}`}
								size="icon-sm"
								variant="ghost"
							/>
						}
					>
						<HugeiconsIcon icon={MoreHorizontalIcon} />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="w-52">
						<DropdownMenuItem onClick={() => setRenaming(true)}>
							Rename…
						</DropdownMenuItem>
						<DropdownMenuItem
							onClick={() => openVersionData(setup.id)}
						>
							Open its folder
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							onClick={() => setDeleting(true)}
							variant="destructive"
						>
							Delete…
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			) : null}
			{renaming ? (
				<RenameSetupDialog
					onOpenChange={setRenaming}
					open
					setup={setup}
				/>
			) : null}
			{deleting ? (
				<DeleteSetupDialog
					onOpenChange={setDeleting}
					open
					setup={setup}
				/>
			) : null}
		</div>
	)
}

function InstalledCard({
	version,
	setups,
	all,
	latest,
}: {
	version: VersionInfo
	/** Its setups other than Main. */
	setups: VersionInfo[]
	all: VersionInfo[]
	latest: boolean
}) {
	const play = usePlay()
	const action = useVersionAction()
	const [copying, setCopying] = useState(false)
	const [removing, setRemoving] = useState(false)
	const [adding, setAdding] = useState(false)
	const store = version.source === 'store'
	const update = useUpdateFor(version.baseId)
	const tone = version.isDefault
		? 'gold'
		: version.edition === 'preview'
			? 'blue'
			: 'muted'
	return (
		<article
			className={cn(
				'flex flex-wrap items-center gap-4 rounded-lg border bg-card p-4',
				version.isDefault && 'border-primary/30',
			)}
		>
			<div
				className={cn(
					'grid size-[52px] shrink-0 place-items-center rounded-lg font-mono text-[13px]',
					tone === 'gold' && 'bg-primary/15 text-primary',
					tone === 'blue' && 'bg-sky-400/10 text-sky-300',
					tone === 'muted' && 'bg-secondary text-muted-foreground',
				)}
			>
				{shortLabel(version)}
			</div>
			<div className="flex min-w-64 flex-1 flex-col gap-1">
				<span className="flex flex-wrap items-center gap-2">
					<Link
						className="font-bold font-display text-[17px] hover:text-primary"
						params={{ id: version.id }}
						search={{ tab: 'content' }}
						to="/versions/$id"
					>
						{versionLabel(version)}
					</Link>
					{version.isDefault ? <Tag tone="gold">Default</Tag> : null}
					{latest ? <Tag>Latest</Tag> : null}
					{version.edition === 'preview' ? (
						<Tag tone="blue">Preview</Tag>
					) : null}
					{store ? <Tag>Microsoft Store</Tag> : null}
					{version.ownData ? (
						<Tag tone="green">Own worlds</Tag>
					) : null}
					{version.keepVersion ? <Tag>No updates</Tag> : null}
					{setups.length > 0 ? (
						<Tag>{`${setups.length + 1} setups`}</Tag>
					) : null}
				</span>
				<span className="text-[13px] text-muted-foreground">
					{setups.length > 0
						? [
								version.size ? formatBytes(version.size) : null,
								version.lastPlayedAt
									? `played ${formatRelative(version.lastPlayedAt)}`
									: null,
							]
								.filter(Boolean)
								.join(' · ')
						: meta(version)}
				</span>
			</div>
			<div className="flex items-center gap-2">
				{setups.length === 0 ? (
					<Button
						disabled={play.isPending}
						onClick={() => play.mutate(version)}
						size="lg"
					>
						<HugeiconsIcon icon={PlayIcon} />
						Play
					</Button>
				) : null}
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button
								aria-label={`More for ${versionLabel(version)}`}
								size="icon-lg"
								variant="outline"
							/>
						}
					>
						<HugeiconsIcon icon={MoreHorizontalIcon} />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="w-64">
						<DropdownMenuItem onClick={() => setAdding(true)}>
							Add another setup…
						</DropdownMenuItem>
						<DropdownMenuItem
							render={
								<Link
									params={{ id: version.id }}
									search={{ tab: 'worlds' }}
									to="/versions/$id"
								/>
							}
						>
							Worlds, screenshots and logs
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							disabled={version.isDefault}
							onClick={() =>
								action.mutate({
									run: () => setDefaultVersion(version.id),
									done: () =>
										`${versionLabel(version)} is now the default`,
									failed: 'Couldn’t change the default',
								})
							}
						>
							Set as default
						</DropdownMenuItem>
						{!store ? (
							<DropdownMenuItem onClick={() => setCopying(true)}>
								Copy worlds from another version…
							</DropdownMenuItem>
						) : null}
						<DropdownMenuItem
							onClick={() =>
								action.mutate({
									run: () => backupWorlds(version.id),
									done: (path) =>
										`Worlds backed up to ${path}`,
									failed: 'Couldn’t back up worlds',
								})
							}
						>
							Back up worlds
						</DropdownMenuItem>
						<DropdownMenuItem onClick={() => openShare(version)}>
							Share as a file…
						</DropdownMenuItem>
						<DropdownMenuItem
							onClick={() => openVersionData(version.id)}
						>
							Open game data folder
						</DropdownMenuItem>
						{!store ? (
							<DropdownMenuItem
								onClick={() =>
									action.mutate({
										run: () =>
											setOwnData(
												version.id,
												!version.ownData,
											),
										done: () =>
											version.ownData
												? `${versionLabel(version)} now uses your main worlds`
												: `${versionLabel(version)} now keeps its own worlds`,
										failed: 'Couldn’t change that',
									})
								}
							>
								{version.ownData
									? 'Use my main worlds instead'
									: 'Keep its own worlds'}
							</DropdownMenuItem>
						) : null}
						{!store ? (
							<DropdownMenuItem
								onClick={() =>
									action.mutate({
										run: () =>
											setKeepVersion(
												version.id,
												!version.keepVersion,
											),
										done: () =>
											version.keepVersion
												? `${versionLabel(version)} will get updates again`
												: `${versionLabel(version)} stays on this version`,
										failed: 'Couldn’t change that',
									})
								}
							>
								{version.keepVersion
									? 'Get game updates again'
									: 'Stay on this version'}
							</DropdownMenuItem>
						) : null}
						<DropdownMenuSeparator />
						{store ? (
							<DropdownMenuItem
								onClick={() =>
									openExternal(STORE_LINKS[version.edition])
								}
							>
								Manage in Microsoft Store
							</DropdownMenuItem>
						) : (
							<DropdownMenuItem
								onClick={() => setRemoving(true)}
								variant="destructive"
							>
								Uninstall…
							</DropdownMenuItem>
						)}
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
			{update ? (
				<GameUpdateNotice className="basis-full" update={update} />
			) : null}
			{setups.length > 0 ? (
				<div className="basis-full overflow-hidden rounded-md border bg-sidebar">
					{[version, ...setups].map((setup, index) => (
						<SetupRow
							first={index === 0}
							key={setup.id}
							setup={setup}
						/>
					))}
				</div>
			) : null}
			<div className="-mt-1 flex basis-full">
				<button
					className="border-0 bg-transparent p-0 text-[13px] text-highlight hover:underline"
					onClick={() => setAdding(true)}
					type="button"
				>
					+ Add another setup
				</button>
			</div>
			{adding ? (
				<AddSetupDialog
					onOpenChange={setAdding}
					open
					version={version}
					versions={all}
				/>
			) : null}
			{copying ? (
				<CopyWorldsDialog
					onOpenChange={setCopying}
					open
					target={version}
					versions={all}
				/>
			) : null}
			{removing ? (
				<UninstallDialog
					onOpenChange={setRemoving}
					open
					setups={setups.length}
					version={version}
				/>
			) : null}
		</article>
	)
}

function progressText(progress: VersionProgress) {
	if (progress.stage === 'downloading') {
		return progress.total
			? `Downloading · ${formatBytes(progress.received)} of ${formatBytes(progress.total)}`
			: 'Downloading…'
	}
	return progress.detail ?? 'Installing…'
}

function AvailableRow({
	entry,
	installed,
	progress,
	blocked,
	first,
}: {
	entry: AvailableVersion
	installed: boolean
	progress: VersionProgress | undefined
	blocked: boolean
	first: boolean
}) {
	const install = useInstallVersion()
	const percent =
		progress?.stage === 'downloading' && progress.total
			? `${Math.round((progress.received / progress.total) * 100)}%`
			: null
	return (
		<div
			className={cn(
				'flex flex-wrap items-center gap-3.5 px-4 py-3.5',
				!first && 'border-t',
			)}
		>
			<span className="flex min-w-56 flex-1 flex-col gap-0.5">
				<span className="flex items-center gap-2">
					<span className="font-semibold">{versionLabel(entry)}</span>
					<Tag tone={entry.edition === 'preview' ? 'blue' : 'muted'}>
						{entry.edition === 'preview' ? 'Preview' : 'Release'}
					</Tag>
				</span>
				<span className="font-mono text-muted-foreground text-xs">
					Package {entry.packageVersion}
				</span>
			</span>
			{progress ? (
				<>
					<span className="flex w-60 flex-col gap-1.5">
						<span className="flex justify-between gap-2 text-muted-foreground text-xs">
							<span className="truncate">
								{progressText(progress)}
							</span>
							{percent ? (
								<span className="font-mono text-secondary-foreground">
									{percent}
								</span>
							) : null}
						</span>
						<ProgressBar progress={progress} />
					</span>
					{progress.stage === 'downloading' ? (
						<Button
							onClick={() => cancelVersionInstall(entry.id)}
							size="sm"
							variant="outline"
						>
							<HugeiconsIcon icon={Cancel01Icon} />
							Cancel
						</Button>
					) : null}
				</>
			) : installed ? (
				<span className="inline-flex h-9 items-center gap-1.5 rounded-md bg-online/10 px-3 font-semibold text-[13px] text-online">
					<HugeiconsIcon className="size-3.5" icon={Tick02Icon} />
					Installed
				</span>
			) : (
				<Button
					disabled={blocked || install.isPending}
					onClick={() =>
						install.mutate({
							id: entry.id,
							label: versionLabel(entry),
						})
					}
					variant="secondary"
				>
					<HugeiconsIcon icon={Download04Icon} />
					Install
				</Button>
			)}
		</div>
	)
}

function GetMore({ overview }: { overview: VersionsOverview }) {
	const [filter, setFilter] = useState<'release' | 'preview' | 'all'>(
		'release',
	)
	const available = useAvailableVersions()
	const progress = useVersionProgress()
	const installedIds = new Set(
		overview.versions.map((v) =>
			v.source === 'store' ? `${v.edition}-${v.packageVersion}` : v.id,
		),
	)
	const owned = (edition: Edition) =>
		overview.editions.find((e) => e.edition === edition)?.owned ?? false
	const busy = progress.length > 0
	const list = (available.data ?? []).filter(
		(entry) => filter === 'all' || entry.edition === filter,
	)
	return (
		<>
			<div className="flex flex-wrap items-center gap-2">
				<Chip
					onClick={() => setFilter('release')}
					pressed={filter === 'release'}
				>
					Releases
				</Chip>
				<Chip
					onClick={() => setFilter('preview')}
					pressed={filter === 'preview'}
				>
					Previews
				</Chip>
				<Chip
					onClick={() => setFilter('all')}
					pressed={filter === 'all'}
				>
					All
				</Chip>
				<span className="flex-1" />
				<span className="text-muted-foreground text-xs">
					Microsoft’s own packages, unlocked with this PC’s license
				</span>
			</div>
			{available.isPending ? (
				<Skeleton className="h-80" />
			) : available.isError ? (
				<Empty className="border">
					<EmptyHeader>
						<EmptyTitle>Couldn’t load the version list</EmptyTitle>
						<EmptyDescription>
							{String(available.error)}
						</EmptyDescription>
					</EmptyHeader>
					<Button
						onClick={() => available.refetch()}
						variant="outline"
					>
						Try again
					</Button>
				</Empty>
			) : (
				<div className="overflow-hidden rounded-lg border bg-card">
					{list.map((entry, index) => (
						<AvailableRow
							blocked={!owned(entry.edition) || busy}
							entry={entry}
							first={index === 0}
							installed={installedIds.has(entry.id)}
							key={entry.id}
							progress={progress.find((p) => p.id === entry.id)}
						/>
					))}
				</div>
			)}
		</>
	)
}

function SideCard({
	title,
	aside,
	children,
}: {
	title: string
	aside?: React.ReactNode
	children: React.ReactNode
}) {
	return (
		<section className="flex flex-col gap-2.5 rounded-lg border bg-card p-4">
			<div className="flex items-baseline justify-between">
				<h2 className="font-display font-semibold text-base">
					{title}
				</h2>
				{aside}
			</div>
			{children}
		</section>
	)
}

function Check({
	ok,
	children,
	action,
}: {
	ok: boolean
	children: React.ReactNode
	action?: React.ReactNode
}) {
	return (
		<div className="flex items-start gap-2.5">
			<span
				className={cn(
					'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full',
					ok
						? 'bg-online/15 text-online'
						: 'bg-destructive/15 text-destructive',
				)}
			>
				<HugeiconsIcon
					className="size-3"
					icon={ok ? Tick02Icon : Cancel01Icon}
					strokeWidth={3}
				/>
			</span>
			<span className="flex flex-1 flex-col items-start gap-1 text-[13px]">
				{children}
				{ok ? null : action}
			</span>
		</div>
	)
}

function Setup({ overview }: { overview: VersionsOverview }) {
	const release = overview.editions.find((e) => e.edition === 'release')
	const preview = overview.editions.find((e) => e.edition === 'preview')
	const link =
		'border-0 bg-transparent p-0 text-[13px] text-highlight hover:underline'
	return (
		<SideCard title="This PC">
			<Check
				action={
					<button
						className={link}
						onClick={() => openExternal(STORE_LINKS.release)}
						type="button"
					>
						Get it from the Microsoft Store
					</button>
				}
				ok={Boolean(release?.owned)}
			>
				Minecraft license {release?.owned ? 'found' : 'not found'}
			</Check>
			<Check
				action={
					<button
						className={link}
						onClick={() => openExternal(STORE_LINKS.preview)}
						type="button"
					>
						Install Minecraft Preview once
					</button>
				}
				ok={Boolean(preview?.owned)}
			>
				Preview license{' '}
				{preview?.owned ? 'found' : 'not found (only for previews)'}
			</Check>
			<p className="text-muted-foreground text-xs leading-relaxed">
				Versions come from Microsoft and only unlock for an account that
				owns the game. Nothing about your Microsoft account is sent to
				BedrockNexus.
			</p>
		</SideCard>
	)
}

export function VersionsPage() {
	const { tab } = versionsRoute.useSearch()
	const navigate = useNavigate({ from: versionsRoute.fullPath })
	const overview = useVersions()
	const available = useAvailableVersions()
	const data = overview.data
	const rows = data?.versions ?? []
	const installed = rows.filter(isMainSetup)
	const folders = [...installed, ...rows.filter(isModded)]
	const total = folders.reduce((sum, v) => sum + v.size, 0)
	const latestRelease = available.data?.find((v) => v.edition === 'release')

	const tabClass = (on: boolean) =>
		cn(
			'h-9 rounded-md px-3.5 font-semibold transition-colors',
			on
				? 'bg-secondary text-foreground'
				: 'text-muted-foreground hover:text-foreground',
		)

	if (!isTauri()) {
		return (
			<div className="px-8 py-10">
				<Empty>
					<EmptyHeader>
						<EmptyTitle>Open the desktop app</EmptyTitle>
						<EmptyDescription>
							Versions are installed on your PC by the
							BedrockNexus app.
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			</div>
		)
	}

	return (
		<div className="flex flex-wrap content-start gap-6 px-8 pt-2 pb-10">
			<header className="flex basis-full flex-wrap items-end gap-4">
				<div className="flex min-w-80 flex-1 flex-col gap-1.5">
					<h1 className="font-bold font-display text-[34px] leading-none">
						Versions
					</h1>
					<p className="max-w-2xl text-muted-foreground leading-relaxed">
						Play any version of Bedrock. Older versions keep their
						own worlds and packs, so switching never touches what
						you made in another.
					</p>
				</div>
				<div
					aria-label="Versions"
					className="flex gap-1 rounded-lg border bg-sidebar p-1"
					role="tablist"
				>
					<button
						aria-selected={tab === 'installed'}
						className={tabClass(tab === 'installed')}
						onClick={() =>
							navigate({ search: { tab: 'installed' } })
						}
						role="tab"
						type="button"
					>
						Installed · {folders.length}
					</button>
					<button
						aria-selected={tab === 'more'}
						className={tabClass(tab === 'more')}
						onClick={() => navigate({ search: { tab: 'more' } })}
						role="tab"
						type="button"
					>
						Get more versions
					</button>
				</div>
			</header>

			<div className="flex min-w-[520px] flex-[999_1_560px] flex-col gap-3">
				{!data ? (
					<Skeleton className="h-60" />
				) : tab === 'installed' ? (
					installed.length === 0 ? (
						<Empty className="border">
							<EmptyHeader>
								<EmptyTitle>No Minecraft found</EmptyTitle>
								<EmptyDescription>
									Install Minecraft from the Microsoft Store,
									then install other versions here.
								</EmptyDescription>
							</EmptyHeader>
							<Button
								onClick={() =>
									openExternal(STORE_LINKS.release)
								}
							>
								Open Microsoft Store
							</Button>
						</Empty>
					) : (
						installed.map((version) => (
							<InstalledCard
								all={rows}
								setups={rows.filter(
									(row) =>
										row.baseId === version.id &&
										!isMainSetup(row),
								)}
								key={version.id}
								latest={
									latestRelease?.packageVersion ===
									version.packageVersion
								}
								version={version}
							/>
						))
					)
				) : (
					<GetMore overview={data} />
				)}
				{data && tab === 'installed' ? <ModdedSection /> : null}
			</div>

			<aside className="flex max-w-[340px] flex-[1_1_280px] flex-col gap-4">
				{data ? <Setup overview={data} /> : null}
				<SideCard title="Bring things over">
					<p className="text-[13px] text-secondary-foreground leading-snug">
						Copy worlds, packs and mods from another launcher, or
						open a setup a friend shared.
					</p>
					<div className="flex flex-wrap gap-2">
						<Button
							onClick={openImport}
							size="sm"
							variant="outline"
						>
							From another launcher…
						</Button>
						<Button
							onClick={openSharedSetup}
							size="sm"
							variant="outline"
						>
							Open a shared setup…
						</Button>
					</div>
				</SideCard>
				<SideCard title="How versions work">
					<ul className="flex list-disc flex-col gap-2 pl-[18px] text-[13px] text-secondary-foreground leading-snug">
						<li>
							Versions you install keep their own worlds and
							packs.
						</li>
						<li>
							Your Microsoft Store version keeps your main worlds.
						</li>
						<li>
							Playing another version moves your Store version
							into BedrockNexus too, so open Minecraft from here
							after that.
						</li>
						<li>
							Worlds are copied between versions, never moved.
						</li>
						<li>
							Add-ons install into the version picked next to
							Play.
						</li>
						<li>
							Add another setup to keep a second set of worlds,
							packs and options on the same version.
						</li>
						<li>
							Versions installed here don’t get Microsoft Store
							updates. The app offers each new version and moves
							your worlds and setups over.
						</li>
						<li>
							Mods run in a modded version: its own copy of the
							game, with its own worlds.
						</li>
						<li>One version runs at a time.</li>
					</ul>
				</SideCard>
				<SideCard
					aside={
						<span className="font-mono text-secondary-foreground text-xs">
							{formatBytes(total) ?? '0 B'}
						</span>
					}
					title="Storage"
				>
					<span className="flex h-2 overflow-hidden rounded-full bg-border">
						{folders
							.filter((v) => v.size > 0)
							.map((v, index) => (
								<span
									className={cn(
										index % 3 === 0
											? 'bg-primary'
											: index % 3 === 1
												? 'bg-sky-300'
												: 'bg-muted-foreground',
									)}
									key={v.id}
									style={{
										width: `${(v.size / Math.max(total, 1)) * 100}%`,
									}}
									title={`${versionLabel(v)} · ${formatBytes(v.size)}`}
								/>
							))}
					</span>
					<span className="break-all text-muted-foreground text-xs">
						Versions are stored in {data?.versionsDir ?? '…'}
					</span>
					<button
						className="self-start border-0 bg-transparent p-0 text-[13px] text-highlight hover:underline"
						onClick={() => openVersionsFolder()}
						type="button"
					>
						Open folder
					</button>
				</SideCard>
			</aside>
		</div>
	)
}

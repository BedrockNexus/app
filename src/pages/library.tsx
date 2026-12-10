import {
	Bookmark02Icon,
	Delete02Icon,
	FileAddIcon,
	LinkSquare02Icon,
	MoreHorizontalIcon,
	RefreshIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import {
	useInfiniteQuery,
	useMutation,
	useQuery,
	useQueryClient,
} from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { SignInDialog } from '@/components/account/sign-in-dialog'
import {
	openAddFromFile,
	openAddToWorld,
} from '@/components/content/content-dialogs'
import { Chip } from '@/components/discover/discover-header'
import { InstallButton } from '@/components/install-button'
import { ProjectIcon } from '@/components/project-card'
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
	EmptyMedia,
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
import { libraryQueryKey, useViewer } from '@/hooks/use-account'
import { installedQueryKey, useInstall } from '@/hooks/use-install'
import { useInstalledPacks } from '@/hooks/use-installed'
import { useLatestReleases } from '@/hooks/use-updates'
import {
	setSelectedVersion,
	useJoin,
	useSelectedVersion,
	useVersions,
} from '@/hooks/use-versions'
import {
	getLibrary,
	type LibraryItem,
	SignedOutError,
	setSaved,
} from '@/lib/account'
import {
	api,
	type ContentRelease,
	type ContentSection,
	SITE_URL,
	unwrap,
} from '@/lib/api/client'
import {
	type InstalledPack,
	isTauri,
	type PackKind,
	revealPath,
	setPackGlobal,
	uninstallPack,
} from '@/lib/native'
import { openExternal } from '@/lib/open'
import { cn } from '@/lib/utils'
import { type VersionInfo, versionLabel } from '@/lib/versions'
import { libraryRoute } from '@/router'

const KIND_LABELS: Record<PackKind, string> = {
	behavior: 'Add-on',
	resource: 'Resource pack',
	skin: 'Skin pack',
}

type Release = Pick<ContentRelease, 'version' | 'downloadUrl' | 'sha256'>

/** Which listing each pack added by hand came from, via POST /v1/packs/lookup. */
function usePackLookup(packs: InstalledPack[] | undefined) {
	const uuids = (packs ?? [])
		.filter((pack) => !pack.source)
		.map((pack) => pack.uuid)
		.slice(0, 100)
	return useQuery({
		queryKey: ['pack-lookup', uuids],
		enabled: uuids.length > 0,
		staleTime: 10 * 60 * 1000,
		queryFn: async () =>
			unwrap(await api.POST('/v1/packs/lookup', { body: { uuids } }))
				.data,
	})
}

function Row({
	icon,
	name,
	kind,
	detail,
	children,
	first,
}: {
	icon: ReactNode
	name: ReactNode
	kind?: string
	detail: ReactNode
	children?: ReactNode
	first: boolean
}) {
	return (
		<div
			className={cn(
				'flex flex-wrap items-center gap-3.5 px-4 py-3',
				!first && 'border-t',
			)}
		>
			{icon}
			<span className="flex min-w-56 flex-1 flex-col gap-0.5">
				<span className="flex items-center gap-2">
					<span className="truncate font-semibold">{name}</span>
					{kind ? (
						<span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">
							{kind}
						</span>
					) : null}
				</span>
				<span className="truncate text-muted-foreground text-xs">
					{detail}
				</span>
			</span>
			{children}
		</div>
	)
}

function VersionPicker({
	versions,
	value,
	onChange,
}: {
	versions: VersionInfo[]
	value: VersionInfo | null
	onChange: (id: string) => void
}) {
	if (!versions.length || !value) return null
	return (
		<Select
			items={versions.map((v) => ({
				value: v.id,
				label: versionLabel(v),
			}))}
			onValueChange={(id) => onChange(id as string)}
			value={value.id}
		>
			<SelectTrigger
				aria-label="Showing packs in"
				className="h-12 min-w-60 bg-sidebar"
			>
				<span className="flex flex-col items-start leading-tight">
					<span className="text-[11px] text-muted-foreground">
						Showing packs in
					</span>
					<SelectValue />
				</span>
			</SelectTrigger>
			<SelectContent>
				{versions.map((v) => (
					<SelectItem key={v.id} value={v.id}>
						{versionLabel(v)}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	)
}

/** Installs a pack's latest release into another game version. */
function InstallElsewhere({
	pack,
	release,
	current,
	versions,
	onClose,
}: {
	pack: InstalledPack & { source: NonNullable<InstalledPack['source']> }
	release: Release
	current: VersionInfo
	versions: VersionInfo[]
	onClose: () => void
}) {
	const others = versions.filter((v) => v.id !== current.id)
	const [target, setTarget] = useState(others[0]?.id ?? null)
	const install = useInstall(target)
	return (
		<Dialog onOpenChange={(open) => !open && onClose()} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						Install {pack.name} in another version
					</DialogTitle>
					<DialogDescription>
						Each version has its own packs. This installs{' '}
						{release.version} there too.
					</DialogDescription>
				</DialogHeader>
				{others.length === 0 ? (
					<p className="text-muted-foreground">
						Install another version first, from Versions.
					</p>
				) : (
					<Select
						items={others.map((v) => ({
							value: v.id,
							label: versionLabel(v),
						}))}
						onValueChange={(id) => setTarget(id as string)}
						value={target}
					>
						<SelectTrigger aria-label="Version" className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{others.map((v) => (
								<SelectItem key={v.id} value={v.id}>
									{versionLabel(v)}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				)}
				<DialogFooter>
					<Button onClick={onClose} variant="outline">
						Cancel
					</Button>
					<Button
						disabled={
							!target || !release.downloadUrl || install.isPending
						}
						onClick={() =>
							install.mutate(
								{
									section: pack.source.section,
									id: pack.source.id,
									name: pack.name,
									version: release.version,
									downloadUrl: release.downloadUrl as string,
									sha256: release.sha256,
								},
								{ onSuccess: onClose },
							)
						}
					>
						Install
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

function PackMenu({
	pack,
	version,
	link,
	onInstallElsewhere,
}: {
	pack: InstalledPack
	version: VersionInfo | null
	link: { section: ContentSection; id: string } | null
	onInstallElsewhere: (() => void) | null
}) {
	const navigate = useNavigate()
	const queryClient = useQueryClient()
	const [confirm, setConfirm] = useState(false)
	const remove = useMutation({
		mutationFn: () => uninstallPack(pack.path, version?.id ?? null),
		onSuccess: () => {
			toast.success(`Removed ${pack.name}`)
			queryClient.invalidateQueries({ queryKey: installedQueryKey })
		},
		onError: (error) =>
			toast.error(`Could not remove ${pack.name}`, {
				description: String(error),
			}),
	})
	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger
					render={
						<Button
							aria-label={`More for ${pack.name}`}
							size="icon"
							variant="ghost"
						/>
					}
				>
					<HugeiconsIcon icon={MoreHorizontalIcon} />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-60">
					{link ? (
						<DropdownMenuItem
							onClick={() =>
								navigate({
									to: '/browse/$section/$id',
									params: link,
								})
							}
						>
							View page
						</DropdownMenuItem>
					) : null}
					{version && pack.kind !== 'skin' ? (
						<DropdownMenuItem
							onClick={() => openAddToWorld(version.id, [pack])}
						>
							{pack.kind === 'resource'
								? 'Choose worlds…'
								: 'Add to a world…'}
						</DropdownMenuItem>
					) : null}
					{onInstallElsewhere ? (
						<DropdownMenuItem onClick={onInstallElsewhere}>
							Also install in another version…
						</DropdownMenuItem>
					) : null}
					<DropdownMenuItem onClick={() => revealPath(pack.path)}>
						Show in folder
					</DropdownMenuItem>
					<DropdownMenuSeparator />
					<DropdownMenuItem
						onClick={() => setConfirm(true)}
						variant="destructive"
					>
						<HugeiconsIcon icon={Delete02Icon} />
						Uninstall{version ? ` from ${version.version}` : ''}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<Dialog onOpenChange={setConfirm} open={confirm}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Remove {pack.name}?</DialogTitle>
						<DialogDescription>
							This deletes the pack folder from{' '}
							{version ? versionLabel(version) : 'Minecraft'}.
							Worlds that use it will ask for it again when you
							open them.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button
							onClick={() => setConfirm(false)}
							variant="outline"
						>
							Cancel
						</Button>
						<Button
							onClick={() => {
								setConfirm(false)
								remove.mutate()
							}}
							variant="destructive"
						>
							Remove
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</>
	)
}

function GlobalSwitch({
	pack,
	version,
}: {
	pack: InstalledPack
	version: VersionInfo | null
}) {
	const queryClient = useQueryClient()
	const toggle = useMutation({
		mutationFn: (on: boolean) =>
			setPackGlobal(pack.path, on, version?.id ?? null),
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: installedQueryKey }),
		onError: (error) =>
			toast.error(`Couldn’t change ${pack.name}`, {
				description: String(error),
			}),
	})
	if (pack.global === null) return null
	return (
		<label
			className="flex items-center gap-2 text-muted-foreground text-xs"
			htmlFor={`global-${pack.uuid}`}
		>
			{pack.global ? 'On' : 'Off'}
			<Switch
				aria-label={`Use ${pack.name} in every world`}
				checked={pack.global}
				disabled={toggle.isPending}
				id={`global-${pack.uuid}`}
				onCheckedChange={(on) => toggle.mutate(on)}
			/>
		</label>
	)
}

function packDetail(pack: InstalledPack, update: string | null) {
	const parts = [
		update ? `${pack.source?.version ?? pack.version} → ${update}` : null,
		!update ? `v${pack.source?.version ?? pack.version}` : null,
		pack.kind === 'resource' && pack.global !== null
			? pack.global
				? 'on in every world'
				: null
			: null,
		pack.worlds !== null
			? `in ${pack.worlds} world${pack.worlds === 1 ? '' : 's'}`
			: null,
	]
	return parts.filter(Boolean).join(' · ')
}

export function PacksTab({
	version,
	versions,
	onlyUpdates,
}: {
	version: VersionInfo | null
	versions: VersionInfo[]
	onlyUpdates: boolean
}) {
	const packs = useInstalledPacks(version?.id ?? null)
	const lookup = usePackLookup(packs.data)
	const sources = (packs.data ?? [])
		.filter((pack) => pack.source)
		.map((pack) => ({
			section: pack.source?.section as ContentSection,
			id: pack.source?.id as string,
			version: pack.source?.version,
		}))
	const updates = useLatestReleases(sources)
	const [elsewhere, setElsewhere] = useState<string | null>(null)
	const [unusedOnly, setUnusedOnly] = useState(false)
	const [clearing, setClearing] = useState(false)
	const queryClient = useQueryClient()

	const releaseFor = (id: string) =>
		updates.data?.find((item) => item.id === id)?.release ?? null
	const updateFor = (pack: InstalledPack) => {
		const release = pack.source ? releaseFor(pack.source.id) : null
		return release && release.version !== pack.source?.version
			? release
			: null
	}

	if (!isTauri()) {
		return (
			<Empty>
				<EmptyHeader>
					<EmptyTitle>Open the desktop app</EmptyTitle>
					<EmptyDescription>
						Installed packs are read from your Minecraft folder,
						which only the desktop app can see.
					</EmptyDescription>
				</EmptyHeader>
			</Empty>
		)
	}
	if (packs.isPending) return <Skeleton className="h-72" />
	if (packs.isError) {
		return (
			<Empty>
				<EmptyHeader>
					<EmptyTitle>Couldn't read your packs</EmptyTitle>
					<EmptyDescription>{String(packs.error)}</EmptyDescription>
				</EmptyHeader>
			</Empty>
		)
	}
	// Not on in any world and not global: nothing in this version uses it.
	const unused = packs.data.filter(
		(pack) =>
			pack.kind !== 'skin' && pack.worlds === 0 && pack.global !== true,
	)
	const showUnused = unusedOnly && unused.length > 0 && !onlyUpdates
	const list = onlyUpdates
		? packs.data.filter((pack) => updateFor(pack))
		: showUnused
			? unused
			: packs.data
	const removeUnused = async () => {
		for (const pack of unused) {
			try {
				await uninstallPack(pack.path, version?.id ?? null)
			} catch (error) {
				toast.error(`Could not remove ${pack.name}`, {
					description: String(error),
				})
			}
		}
		setClearing(false)
		setUnusedOnly(false)
		queryClient.invalidateQueries({ queryKey: installedQueryKey })
		toast.success(
			`Removed ${unused.length === 1 ? unused[0].name : `${unused.length} unused packs`}`,
		)
	}
	if (list.length === 0) {
		return (
			<Empty className="border">
				<EmptyHeader>
					<EmptyTitle>
						{onlyUpdates
							? 'Everything is up to date'
							: 'No packs yet'}
					</EmptyTitle>
					<EmptyDescription>
						{onlyUpdates
							? 'Updates for packs installed from BedrockNexus show up here.'
							: 'Packs you install from Discover, or add to this version yourself, show up here.'}
					</EmptyDescription>
				</EmptyHeader>
				{onlyUpdates ? null : (
					<Button
						nativeButton={false}
						render={
							<Link
								params={{ section: 'addons' }}
								to="/browse/$section"
							/>
						}
					>
						Discover add-ons
					</Button>
				)}
			</Empty>
		)
	}
	const elsewherePack = list.find((pack) => pack.path === elsewhere)
	const elsewhereRelease = elsewherePack?.source
		? releaseFor(elsewherePack.source.id)
		: null

	return (
		<div className="flex flex-col gap-2.5">
			{!onlyUpdates && unused.length > 0 ? (
				<div className="flex flex-wrap items-center gap-2">
					<Chip
						pressed={!showUnused}
						onClick={() => setUnusedOnly(false)}
					>
						{`All · ${packs.data.length}`}
					</Chip>
					<Chip
						pressed={showUnused}
						onClick={() => setUnusedOnly(true)}
					>
						{`Not used by any world · ${unused.length}`}
					</Chip>
					<span className="flex-1" />
					{showUnused ? (
						<Button
							onClick={() => setClearing(true)}
							size="sm"
							variant="outline"
						>
							<HugeiconsIcon icon={Delete02Icon} />
							Remove all unused
						</Button>
					) : null}
				</div>
			) : null}
			<div className="overflow-hidden rounded-lg border bg-card">
				{list.map((pack, index) => {
					const update = updateFor(pack)
					const listing = lookup.data?.find(
						(item) => item.uuid === pack.uuid && item.found,
					)
					const link = pack.source
						? { section: pack.source.section, id: pack.source.id }
						: listing?.id && listing.section
							? {
									section: listing.section as ContentSection,
									id: listing.id,
								}
							: null
					const release = pack.source
						? releaseFor(pack.source.id)
						: null
					return (
						<Row
							detail={packDetail(pack, update?.version ?? null)}
							first={index === 0}
							icon={
								<ProjectIcon
									className="size-10 text-base"
									name={pack.name}
									src={pack.icon}
								/>
							}
							key={pack.path}
							kind={KIND_LABELS[pack.kind]}
							name={
								link ? (
									<Link
										className="hover:text-primary"
										params={link}
										to="/browse/$section/$id"
									>
										{pack.name}
									</Link>
								) : (
									pack.name
								)
							}
						>
							{update && pack.source ? (
								<InstallButton
									id={pack.source.id}
									installedVersion={pack.source.version}
									name={pack.name}
									release={update}
									section={pack.source.section}
									size="default"
									variant="outline"
									versionId={version?.id ?? null}
								/>
							) : null}
							{!onlyUpdates ? (
								<GlobalSwitch pack={pack} version={version} />
							) : null}
							<PackMenu
								link={link}
								onInstallElsewhere={
									pack.source &&
									release &&
									version &&
									versions.length > 1
										? () => setElsewhere(pack.path)
										: null
								}
								pack={pack}
								version={version}
							/>
						</Row>
					)
				})}
				{elsewherePack?.source && elsewhereRelease && version ? (
					<InstallElsewhere
						current={version}
						onClose={() => setElsewhere(null)}
						pack={{
							...elsewherePack,
							source: elsewherePack.source,
						}}
						release={elsewhereRelease}
						versions={versions}
					/>
				) : null}
			</div>
			<Dialog onOpenChange={setClearing} open={clearing}>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>
							Remove {unused.length} unused pack
							{unused.length === 1 ? '' : 's'}?
						</DialogTitle>
						<DialogDescription>
							No world in{' '}
							{version ? versionLabel(version) : 'this version'}{' '}
							turns {unused.length === 1 ? 'it' : 'these'} on, and{' '}
							{unused.length === 1
								? 'it isn’t a global resource pack'
								: 'they aren’t global resource packs'}
							. Packs from BedrockNexus can be installed again any
							time.
						</DialogDescription>
					</DialogHeader>
					<ul className="flex max-h-48 flex-col gap-1 overflow-y-auto text-sm">
						{unused.map((pack) => (
							<li className="truncate" key={pack.path}>
								{pack.name}
							</li>
						))}
					</ul>
					<DialogFooter>
						<Button
							onClick={() => setClearing(false)}
							variant="outline"
						>
							Cancel
						</Button>
						<Button onClick={removeUnused} variant="destructive">
							Remove
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	)
}

function SavedTab({ version }: { version: VersionInfo | null }) {
	const viewer = useViewer()
	const [signingIn, setSigningIn] = useState(false)
	const queryClient = useQueryClient()
	const signedIn = Boolean(viewer.data)
	const library = useInfiniteQuery({
		queryKey: libraryQueryKey,
		enabled: signedIn,
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => getLibrary(pageParam),
		getNextPageParam: (last) =>
			last.pagination.hasMore
				? (last.pagination.nextCursor ?? undefined)
				: undefined,
	})
	const items = library.data?.pages.flatMap((page) => page.data) ?? []
	const content = items.filter(
		(item): item is LibraryItem & { section: ContentSection } =>
			item.section === 'addons' || item.section === 'resource-packs',
	)
	const releases = useLatestReleases(
		content.map(({ section, id }) => ({ section, id })),
	)
	const installed = useInstalledPacks(version?.id ?? null)
	const { join } = useJoin()
	const unsave = useMutation({
		mutationFn: (item: LibraryItem) =>
			setSaved(
				item.section as 'addons' | 'resource-packs' | 'servers',
				item.id,
				false,
			),
		onSuccess: (_, item) => {
			queryClient.invalidateQueries({ queryKey: libraryQueryKey })
			toast.success(`Removed ${item.name} from your library`)
		},
		onError: (error) => toast.error(error.message),
	})

	if (viewer.isPending) return <Skeleton className="h-40" />
	if (!signedIn) {
		return (
			<Empty className="border">
				<EmptyHeader>
					<EmptyMedia variant="icon">
						<HugeiconsIcon icon={Bookmark02Icon} />
					</EmptyMedia>
					<EmptyTitle>Sign in to see what you saved</EmptyTitle>
					<EmptyDescription>
						Save add-ons, resource packs and servers on BedrockNexus
						or here, then install them in one click.
					</EmptyDescription>
				</EmptyHeader>
				<Button onClick={() => setSigningIn(true)}>Sign in</Button>
				<SignInDialog onOpenChange={setSigningIn} open={signingIn} />
			</Empty>
		)
	}
	if (library.isPending) return <Skeleton className="h-60" />
	if (library.isError) {
		return (
			<Empty className="border">
				<EmptyHeader>
					<EmptyTitle>Couldn't load your library</EmptyTitle>
					<EmptyDescription>
						{library.error instanceof SignedOutError
							? 'Sign in again to continue.'
							: library.error.message}
					</EmptyDescription>
				</EmptyHeader>
				<Button onClick={() => library.refetch()} variant="outline">
					Try again
				</Button>
			</Empty>
		)
	}
	if (items.length === 0) {
		return (
			<Empty className="border">
				<EmptyHeader>
					<EmptyMedia variant="icon">
						<HugeiconsIcon icon={Bookmark02Icon} />
					</EmptyMedia>
					<EmptyTitle>Nothing saved yet</EmptyTitle>
					<EmptyDescription>
						Use the bookmark on any add-on, resource pack or server
						to save it here.
					</EmptyDescription>
				</EmptyHeader>
			</Empty>
		)
	}
	return (
		<div className="flex flex-col gap-4">
			<div className="overflow-hidden rounded-lg border bg-card">
				{items.map((item, index) => {
					const installedVersion =
						installed.data?.find(
							(pack) => pack.source?.id === item.id,
						)?.source?.version ?? null
					const release =
						releases.data?.find((update) => update.id === item.id)
							?.release ?? null
					return (
						<Row
							detail={[
								item.ownerName ? `by ${item.ownerName}` : null,
								installedVersion
									? `installed in ${version?.version ?? 'Minecraft'}`
									: 'saved on the website',
							]
								.filter(Boolean)
								.join(' · ')}
							first={index === 0}
							icon={
								<ProjectIcon
									className="size-10 text-base"
									name={item.name}
									src={item.iconUrl}
								/>
							}
							key={`${item.section}:${item.id}`}
							kind={
								item.section === 'addons'
									? 'Add-on'
									: item.section === 'resource-packs'
										? 'Resource pack'
										: item.section === 'servers'
											? 'Server'
											: 'Plugin'
							}
							name={item.name}
						>
							{item.section === 'addons' ||
							item.section === 'resource-packs' ? (
								<InstallButton
									id={item.id}
									installedVersion={installedVersion}
									name={item.name}
									release={release}
									section={item.section}
									size="default"
									variant="outline"
								/>
							) : item.section === 'servers' ? (
								<SavedServerJoin
									id={item.id}
									onJoin={(server) => join.mutate({ server })}
								/>
							) : (
								<Button
									onClick={() =>
										openExternal(
											`${SITE_URL}/plugins/${encodeURIComponent(item.id)}`,
										)
									}
									variant="outline"
								>
									<HugeiconsIcon icon={LinkSquare02Icon} />
									View plugin
								</Button>
							)}
							{item.section !== 'plugins' ? (
								<Button
									aria-label={`Remove ${item.name} from your library`}
									disabled={unsave.isPending}
									onClick={() => unsave.mutate(item)}
									size="icon"
									variant="ghost"
								>
									<HugeiconsIcon icon={Delete02Icon} />
								</Button>
							) : null}
						</Row>
					)
				})}
			</div>
			{library.hasNextPage ? (
				<Button
					className="self-center"
					disabled={library.isFetchingNextPage}
					onClick={() => library.fetchNextPage()}
					variant="outline"
				>
					{library.isFetchingNextPage ? 'Loading…' : 'Load more'}
				</Button>
			) : null}
		</div>
	)
}

/** Saved servers carry their address in the catalog, so look it up for Join. */
function SavedServerJoin({
	id,
	onJoin,
}: {
	id: string
	onJoin: (server: {
		id: string
		name: string
		address: { host: string; port: number }
	}) => void
}) {
	const server = useQuery({
		queryKey: ['server', id],
		staleTime: 5 * 60 * 1000,
		queryFn: async () =>
			unwrap(
				await api.GET('/v1/servers/{reference}', {
					params: { path: { reference: id } },
				}),
			).data,
	})
	return (
		<Button
			disabled={!server.data}
			onClick={() => server.data && onJoin(server.data)}
		>
			Join
		</Button>
	)
}

export function LibraryPage() {
	const { tab } = libraryRoute.useSearch()
	const navigate = useNavigate({ from: libraryRoute.fullPath })
	const versions = useVersions()
	const version = useSelectedVersion()
	const list = versions.data?.versions ?? []
	const packs = useInstalledPacks(version?.id ?? null)
	const sources = (packs.data ?? [])
		.filter((pack) => pack.source)
		.map((pack) => ({
			section: pack.source?.section as ContentSection,
			id: pack.source?.id as string,
			version: pack.source?.version,
		}))
	const updates = useLatestReleases(sources)
	const pending = (packs.data ?? []).flatMap((pack) => {
		const release = pack.source
			? updates.data?.find((item) => item.id === pack.source?.id)?.release
			: null
		return pack.source &&
			release?.downloadUrl &&
			release.version !== pack.source.version
			? [{ pack, release }]
			: []
	})
	const install = useInstall(version?.id ?? null)
	const [updating, setUpdating] = useState(false)
	const updateAll = async () => {
		setUpdating(true)
		for (const { pack, release } of pending) {
			if (!pack.source) continue
			try {
				await install.mutateAsync({
					section: pack.source.section,
					id: pack.source.id,
					name: pack.name,
					version: release.version,
					downloadUrl: release.downloadUrl as string,
					sha256: release.sha256,
				})
			} catch {
				// useInstall already said why; carry on with the rest.
			}
		}
		setUpdating(false)
	}

	const tabs = [
		{ id: 'installed', label: 'Installed', count: packs.data?.length ?? 0 },
		{ id: 'updates', label: 'Updates', count: pending.length },
		{ id: 'saved', label: 'Saved', count: null },
	] as const
	// Versions that share the main worlds share their packs too.
	const others = list.filter(
		(v) =>
			v.id !== version?.id &&
			v.packs > 0 &&
			(v.ownData || version?.ownData),
	)

	return (
		<div className="flex flex-col gap-5 px-8 pt-2 pb-10">
			<header className="flex flex-wrap items-end gap-4">
				<div className="flex min-w-80 flex-1 flex-col gap-1.5">
					<h1 className="font-bold font-display text-[34px] leading-none">
						Library
					</h1>
					<p className="text-muted-foreground">
						What’s installed in each version, what needs updating,
						and what you saved on the website.
					</p>
				</div>
				<VersionPicker
					onChange={setSelectedVersion}
					value={version}
					versions={list}
				/>
				{isTauri() ? (
					<Button
						className="h-12"
						onClick={() => openAddFromFile(version?.id ?? null)}
						variant="outline"
					>
						<HugeiconsIcon icon={FileAddIcon} />
						Add from file
					</Button>
				) : null}
			</header>
			<div
				aria-label="Library"
				className="flex items-center gap-1 border-b"
				role="tablist"
			>
				{tabs.map((item) => (
					<button
						aria-selected={tab === item.id}
						className={cn(
							'-mb-px flex items-center gap-2 border-b-2 px-3.5 py-2.5 font-semibold transition-colors',
							tab === item.id
								? 'border-primary text-foreground'
								: 'border-transparent text-muted-foreground hover:text-foreground',
						)}
						key={item.id}
						onClick={() => navigate({ search: { tab: item.id } })}
						role="tab"
						type="button"
					>
						{item.label}
						{item.count !== null ? (
							<span
								className={cn(
									'rounded-sm px-1.5 font-mono text-[11px]',
									item.id === 'updates' && item.count > 0
										? 'bg-primary text-primary-foreground'
										: 'bg-secondary text-muted-foreground',
								)}
							>
								{item.count}
							</span>
						) : null}
					</button>
				))}
				<span className="flex-1" />
				{tab !== 'saved' && pending.length > 0 ? (
					<Button disabled={updating} onClick={updateAll} size="sm">
						<HugeiconsIcon icon={RefreshIcon} />
						{updating
							? 'Updating…'
							: `Update all (${pending.length})`}
					</Button>
				) : null}
			</div>
			{tab === 'saved' ? (
				<SavedTab version={version} />
			) : (
				<PacksTab
					onlyUpdates={tab === 'updates'}
					version={version}
					versions={list}
				/>
			)}
			{tab === 'installed' && others.length > 0 ? (
				<p className="text-muted-foreground text-xs">
					Other versions have their own packs. Switch above to see{' '}
					{others
						.map(
							(v) =>
								`${versionLabel(v)} (${v.packs} pack${v.packs === 1 ? '' : 's'})`,
						)
						.join(' or ')}
					.
				</p>
			) : null}
		</div>
	)
}

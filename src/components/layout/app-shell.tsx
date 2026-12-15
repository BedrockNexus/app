import {
	Compass01Icon,
	Home01Icon,
	Layers01Icon,
	Package01Icon,
	UserGroupIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'
import {
	Link,
	Outlet,
	useNavigate,
	useRouterState,
} from '@tanstack/react-router'
import { AccountButton } from '@/components/account/account-button'
import { ContentDialogsHost } from '@/components/content/content-dialogs'
import {
	FriendsPanelProvider,
	useFriendRequests,
	useFriends,
	useFriendsPanel,
} from '@/components/friends/friends-panel'
import { AppLinksHost } from '@/components/layout/app-links-host'
import { ProjectIcon } from '@/components/project-card'
import { SearchInput } from '@/components/search-input'
import { ProgressBar } from '@/components/version-progress'
import { CrashDialogHost } from '@/components/versions/crash-dialog'
import { useViewer } from '@/hooks/use-account'
import { useAppUpdate } from '@/hooks/use-app-update'
import { useAutoDownloadUpdates } from '@/hooks/use-game-updates'
import { usePackUpdates } from '@/hooks/use-updates'
import {
	useAvailableVersions,
	useVersionProgress,
	useVersions,
} from '@/hooks/use-versions'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'
import { versionLabel } from '@/lib/versions'

const NAV_CLASS =
	'flex items-center gap-3 rounded-md px-3 py-2.5 font-display font-semibold text-[15px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground data-[status=active]:bg-sidebar-accent data-[status=active]:text-foreground'

function NavItem({ icon, label }: { icon: IconSvgElement; label: string }) {
	return (
		<>
			<HugeiconsIcon className="size-5" icon={icon} strokeWidth={2} />
			{label}
		</>
	)
}

function Badge({ count, label }: { count: number; label: string }) {
	if (count <= 0) return null
	return (
		<span className="ml-auto rounded-sm bg-primary px-1.5 font-mono text-[11px] text-primary-foreground">
			<span aria-hidden>{count}</span>
			<span className="sr-only">{label}</span>
		</span>
	)
}

/** How many packs have an update, in every version and setup. */
function useUpdateCount() {
	return usePackUpdates().updates.length
}

/** A version download running, shown under the menu wherever you are. */
function DownloadBox() {
	const progress = useVersionProgress()
	const available = useAvailableVersions(progress.length > 0)
	const versions = useVersions()
	const current = progress[0]
	if (!current) return null
	const modded = current.id.startsWith('modded-')
	const entry =
		available.data?.find((item) => item.id === current.id) ??
		versions.data?.versions.find((item) => item.id === current.id)
	const percent =
		current.stage === 'downloading' && current.total
			? `${Math.round((current.received / current.total) * 100)}%`
			: null
	return (
		<Link
			className="flex flex-col gap-1.5 rounded-lg border p-3 text-muted-foreground text-xs hover:border-input"
			search={{ tab: modded ? 'installed' : 'more' }}
			to="/versions"
		>
			<span className="flex justify-between">
				<span>
					{current.stage === 'downloading'
						? 'Downloading'
						: 'Installing'}
				</span>
				<span className="font-mono text-secondary-foreground">
					{percent ??
						(current.stage === 'downloading'
							? formatBytes(current.received)
							: '')}
				</span>
			</span>
			<span className="font-medium text-foreground">
				{entry
					? versionLabel(entry)
					: modded
						? 'A modded version'
						: 'A new version'}
			</span>
			<ProgressBar className="h-1" progress={current} />
		</Link>
	)
}

/** A newer BedrockNexus, downloaded and waiting for a restart. */
function AppUpdateBox() {
	const { update, install, busy } = useAppUpdate()
	if (!update) return null
	return (
		<button
			className="flex flex-col gap-0.5 rounded-lg border border-primary/40 bg-primary/10 p-3 text-left hover:border-primary disabled:opacity-60"
			disabled={busy || install.isPending}
			onClick={() => install.mutate(update)}
			type="button"
		>
			<span className="font-semibold text-sm">
				{install.isPending
					? 'Restarting…'
					: `BedrockNexus ${update.version} is ready`}
			</span>
			<span className="text-muted-foreground text-xs">
				{busy
					? 'Update once the current install is done'
					: 'Restart to update'}
			</span>
		</button>
	)
}

function Sidebar() {
	const updates = useUpdateCount()
	const path = useRouterState({ select: (state) => state.location.pathname })
	const discover = ['/browse', '/servers', '/mods'].some((start) =>
		path.startsWith(start),
	)
	return (
		<aside className="flex w-[232px] shrink-0 flex-col gap-0.5 border-r bg-sidebar px-3 py-5">
			<div className="px-2.5 pb-5">
				<img
					alt="BedrockNexus"
					className="w-36"
					draggable={false}
					src="/bedrocknexus-logo.png"
				/>
			</div>
			<nav aria-label="Main" className="flex flex-col gap-0.5">
				<Link
					activeOptions={{ exact: true }}
					className={NAV_CLASS}
					to="/"
				>
					<NavItem icon={Home01Icon} label="Home" />
				</Link>
				<Link
					className={cn(
						NAV_CLASS,
						discover && 'bg-sidebar-accent text-foreground',
					)}
					params={{ section: 'addons' }}
					to="/browse/$section"
				>
					<NavItem icon={Compass01Icon} label="Discover" />
				</Link>
				<Link
					className={NAV_CLASS}
					search={{ tab: 'installed' }}
					to="/library"
				>
					<NavItem icon={Package01Icon} label="Library" />
					<Badge count={updates} label={`${updates} updates`} />
				</Link>
				<Link
					className={NAV_CLASS}
					search={{ tab: 'installed' }}
					to="/versions"
				>
					<NavItem icon={Layers01Icon} label="Versions" />
				</Link>
			</nav>
			<div className="mt-auto flex flex-col gap-2.5 pt-4">
				<AppUpdateBox />
				<DownloadBox />
				<AccountButton />
			</div>
		</aside>
	)
}

/** Searches the list you're on, or add-ons from anywhere else. */
function TopSearch() {
	const navigate = useNavigate()
	const location = useRouterState({ select: (state) => state.location })
	const onList =
		/^\/browse\/(addons|resource-packs)$/.test(location.pathname) ||
		location.pathname === '/servers' ||
		location.pathname === '/mods'
	const q =
		onList && typeof (location.search as { q?: unknown }).q === 'string'
			? ((location.search as { q: string }).q ?? '')
			: ''
	const label =
		location.pathname === '/servers'
			? 'Search servers'
			: location.pathname === '/mods'
				? 'Search mods'
				: location.pathname === '/browse/resource-packs'
					? 'Search resource packs'
					: 'Search add-ons, packs and servers'
	return (
		<div className="max-w-[520px] flex-[1_1_320px]">
			<SearchInput
				onChange={(value) => {
					if (onList) {
						navigate({
							to: location.pathname,
							search: (prev: Record<string, unknown>) => ({
								...prev,
								q: value,
							}),
						} as never)
					} else if (value) {
						navigate({
							to: '/browse/$section',
							params: { section: 'addons' },
							search: { q: value },
						})
					}
				}}
				placeholder={label}
				value={q}
			/>
		</div>
	)
}

function FriendsButton() {
	const viewer = useViewer()
	const signedIn = Boolean(viewer.data)
	const friends = useFriends(signedIn)
	const requests = useFriendRequests(signedIn)
	const { open, setOpen } = useFriendsPanel()
	const online = (friends.data ?? []).filter((friend) => friend.status.online)
	const waiting = signedIn ? (requests.data?.incoming.length ?? 0) : 0
	return (
		<button
			aria-expanded={open}
			className="inline-flex h-11 items-center gap-2 rounded-lg border border-input bg-card px-3 font-semibold transition-colors hover:border-muted-foreground"
			onClick={() => setOpen(true)}
			type="button"
		>
			<HugeiconsIcon
				aria-hidden
				className="size-5 text-muted-foreground"
				icon={UserGroupIcon}
			/>
			Friends
			{online.length > 0 ? (
				<span className="flex items-center gap-1.5 font-medium text-online text-xs">
					<span aria-hidden className="flex">
						{online.slice(0, 3).map((friend, index) => (
							<ProjectIcon
								className={cn(
									'size-6 rounded-full border-2 border-card text-[10px]',
									index > 0 && '-ml-2',
								)}
								key={friend.user.id}
								name={friend.user.displayName}
								src={friend.user.imageUrl}
							/>
						))}
					</span>
					{online.length} online
				</span>
			) : null}
			<Badge
				count={waiting}
				label={`${waiting} friend request${waiting === 1 ? '' : 's'}`}
			/>
		</button>
	)
}

export function AppShell() {
	useAutoDownloadUpdates()
	return (
		<FriendsPanelProvider>
			<div className="flex h-full">
				<Sidebar />
				<main
					className="isolate min-w-0 flex-1 overflow-y-auto"
					id="main-scroll"
				>
					<div className="flex flex-wrap items-center gap-3 px-8 pt-5 pb-4">
						<TopSearch />
						<span className="flex-1" />
						<FriendsButton />
					</div>
					<Outlet />
				</main>
			</div>
			<ContentDialogsHost />
			<CrashDialogHost />
			<AppLinksHost />
		</FriendsPanelProvider>
	)
}

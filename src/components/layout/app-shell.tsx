import {
	Compass01Icon,
	Home01Icon,
	Layers01Icon,
	Package01Icon,
	ServerStack01Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'
import {
	Link,
	Outlet,
	useNavigate,
	useRouterState,
} from '@tanstack/react-router'
import { AccountButton } from '@/components/account/account-button'
import {
	FriendsPanelProvider,
	useFriendRequests,
	useFriends,
	useFriendsPanel,
} from '@/components/friends/friends-panel'
import { ProjectIcon } from '@/components/project-card'
import { SearchInput } from '@/components/search-input'
import { ProgressBar } from '@/components/version-progress'
import { useViewer } from '@/hooks/use-account'
import { useInstalledPacks } from '@/hooks/use-installed'
import { useLocalServers } from '@/hooks/use-local-servers'
import { useLatestReleases } from '@/hooks/use-updates'
import { useAvailableVersions, useVersionProgress } from '@/hooks/use-versions'
import type { ContentSection } from '@/lib/api/client'
import { formatBytes } from '@/lib/format'
import { cn } from '@/lib/utils'
import { versionLabel } from '@/lib/versions'

const NAV_CLASS =
	'flex items-center gap-3 rounded-md px-3 py-2.5 font-display font-semibold text-[15px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground'
const ACTIVE_CLASS =
	'bg-sidebar-accent text-foreground shadow-[inset_2px_0_0_var(--primary)]'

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

/** How many packs in the picked version have an update. */
function useUpdateCount() {
	const packs = useInstalledPacks()
	const sources = (packs.data ?? [])
		.filter((pack) => pack.source)
		.map((pack) => ({
			section: pack.source?.section as ContentSection,
			id: pack.source?.id as string,
			version: pack.source?.version,
		}))
	const updates = useLatestReleases(sources)
	return (packs.data ?? []).filter((pack) => {
		const release = updates.data?.find(
			(item) => item.id === pack.source?.id,
		)?.release
		return release && release.version !== pack.source?.version
	}).length
}

/** A version download running, shown under the menu wherever you are. */
function DownloadBox() {
	const progress = useVersionProgress()
	const available = useAvailableVersions(progress.length > 0)
	const current = progress[0]
	if (!current) return null
	const entry = available.data?.find((item) => item.id === current.id)
	const percent =
		current.stage === 'downloading' && current.total
			? `${Math.round((current.received / current.total) * 100)}%`
			: null
	return (
		<Link
			className="flex flex-col gap-1.5 rounded-lg border p-3 text-muted-foreground text-xs hover:border-input"
			search={{ tab: 'more' }}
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
				{entry ? versionLabel(entry) : 'A new version'}
			</span>
			<ProgressBar className="h-1" progress={current} />
		</Link>
	)
}

/** A dot and count when servers on this PC are running. */
function RunningServers() {
	const servers = useLocalServers()
	const running = (servers.data ?? []).filter(
		(server) => server.status !== 'stopped',
	).length
	if (running === 0) return null
	return (
		<span className="ml-auto flex items-center gap-1.5 font-mono text-[11px] text-online">
			<span aria-hidden className="size-1.5 rounded-full bg-online" />
			<span aria-hidden>{running}</span>
			<span className="sr-only">{running} running</span>
		</span>
	)
}

function Sidebar() {
	const updates = useUpdateCount()
	const path = useRouterState({ select: (state) => state.location.pathname })
	const discover = path.startsWith('/browse') || path.startsWith('/servers')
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
					activeProps={{ className: ACTIVE_CLASS }}
					className={NAV_CLASS}
					to="/"
				>
					<NavItem icon={Home01Icon} label="Home" />
				</Link>
				<Link
					className={cn(NAV_CLASS, discover && ACTIVE_CLASS)}
					params={{ section: 'addons' }}
					to="/browse/$section"
				>
					<NavItem icon={Compass01Icon} label="Discover" />
				</Link>
				<Link
					activeProps={{ className: ACTIVE_CLASS }}
					className={NAV_CLASS}
					search={{ tab: 'installed' }}
					to="/library"
				>
					<NavItem icon={Package01Icon} label="Library" />
					<Badge count={updates} label={`${updates} updates`} />
				</Link>
				<Link
					activeProps={{ className: ACTIVE_CLASS }}
					className={NAV_CLASS}
					search={{ tab: 'installed' }}
					to="/versions"
				>
					<NavItem icon={Layers01Icon} label="Versions" />
				</Link>
				<Link
					activeProps={{ className: ACTIVE_CLASS }}
					className={NAV_CLASS}
					to="/my-servers"
				>
					<NavItem icon={ServerStack01Icon} label="My servers" />
					<RunningServers />
				</Link>
			</nav>
			<div className="mt-auto flex flex-col gap-2.5 pt-4">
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
		location.pathname === '/servers'
	const q =
		onList && typeof (location.search as { q?: unknown }).q === 'string'
			? ((location.search as { q: string }).q ?? '')
			: ''
	const label =
		location.pathname === '/servers'
			? 'Search servers'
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
			className="inline-flex h-11 items-center gap-2.5 rounded-lg border border-input bg-card pr-3 pl-2 font-semibold transition-colors hover:border-muted-foreground"
			onClick={() => setOpen(true)}
			type="button"
		>
			{online.length > 0 ? (
				<span aria-hidden className="flex">
					{online.slice(0, 3).map((friend, index) => (
						<ProjectIcon
							className={cn(
								'size-[26px] rounded-full border-2 border-card text-[11px]',
								index > 0 && '-ml-2',
							)}
							key={friend.user.id}
							name={friend.user.displayName}
							src={friend.user.imageUrl}
						/>
					))}
				</span>
			) : null}
			Friends
			{online.length > 0 ? (
				<span className="font-medium text-online text-xs">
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
	return (
		<FriendsPanelProvider>
			<div className="flex h-full">
				<Sidebar />
				<main
					className="min-w-0 flex-1 overflow-y-auto"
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
		</FriendsPanelProvider>
	)
}

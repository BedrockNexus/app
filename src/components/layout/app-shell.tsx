import {
	Bookmark02Icon,
	Package01Icon,
	PaintBoardIcon,
	PuzzleIcon,
	ServerStack01Icon,
	Settings02Icon,
	UserMultiple02Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'
import { Link, Outlet } from '@tanstack/react-router'
import { AccountButton } from '@/components/account/account-button'
import { useViewer } from '@/hooks/use-account'
import { cn } from '@/lib/utils'
import { useFriendRequests } from '@/pages/friends'

const NAV_CLASS =
	'flex items-center gap-3 rounded-md px-3 py-2 font-display font-semibold text-[15px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground'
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

function NavLabel({ children }: { children: string }) {
	return (
		<p className="px-3 pt-4 pb-1.5 font-medium text-[11px] text-muted-foreground/70 uppercase tracking-wider">
			{children}
		</p>
	)
}

/** The Friends link, with the number of requests waiting for an answer. */
function FriendsLink() {
	const viewer = useViewer()
	const requests = useFriendRequests(Boolean(viewer.data))
	const waiting = viewer.data ? (requests.data?.incoming.length ?? 0) : 0
	return (
		<Link
			activeProps={{ className: ACTIVE_CLASS }}
			className={NAV_CLASS}
			to="/friends"
		>
			<NavItem icon={UserMultiple02Icon} label="Friends" />
			{waiting > 0 ? (
				<span
					className="ml-auto rounded-sm bg-primary px-1.5 font-mono text-primary-foreground text-xs"
					title={`${waiting} friend request${waiting === 1 ? '' : 's'}`}
				>
					{waiting}
				</span>
			) : null}
		</Link>
	)
}

export function AppShell() {
	return (
		<div className="flex h-full">
			<aside className="flex w-60 shrink-0 flex-col border-r bg-sidebar">
				<div className="flex h-16 items-center px-5">
					<img
						alt="BedrockNexus"
						className="w-36"
						draggable={false}
						src="/bedrocknexus-logo.png"
					/>
				</div>
				<nav
					aria-label="Main"
					className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 pb-4"
				>
					<NavLabel>Discover</NavLabel>
					<Link
						activeProps={{ className: ACTIVE_CLASS }}
						className={NAV_CLASS}
						params={{ section: 'addons' }}
						to="/browse/$section"
					>
						<NavItem icon={PuzzleIcon} label="Add-ons" />
					</Link>
					<Link
						activeProps={{ className: ACTIVE_CLASS }}
						className={NAV_CLASS}
						params={{ section: 'resource-packs' }}
						to="/browse/$section"
					>
						<NavItem icon={PaintBoardIcon} label="Resource Packs" />
					</Link>
					<Link
						activeProps={{ className: ACTIVE_CLASS }}
						className={NAV_CLASS}
						to="/servers"
					>
						<NavItem icon={ServerStack01Icon} label="Servers" />
					</Link>

					<NavLabel>Yours</NavLabel>
					<Link
						activeProps={{ className: ACTIVE_CLASS }}
						className={NAV_CLASS}
						to="/installed"
					>
						<NavItem icon={Package01Icon} label="Installed" />
					</Link>
					<Link
						activeProps={{ className: ACTIVE_CLASS }}
						className={NAV_CLASS}
						to="/library"
					>
						<NavItem icon={Bookmark02Icon} label="Library" />
					</Link>
					<FriendsLink />

					<div className="mt-auto flex flex-col gap-0.5 pt-4">
						<AccountButton />
						<Link
							activeProps={{ className: ACTIVE_CLASS }}
							className={NAV_CLASS}
							to="/settings"
						>
							<NavItem icon={Settings02Icon} label="Settings" />
						</Link>
					</div>
				</nav>
			</aside>
			<main
				className={cn('min-w-0 flex-1 overflow-y-auto')}
				id="main-scroll"
			>
				<Outlet />
			</main>
		</div>
	)
}

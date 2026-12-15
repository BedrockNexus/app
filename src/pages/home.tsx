import { useInfiniteQuery, useQueries, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
	FriendAvatar,
	FriendJoinButton,
	friendStatusText,
	useFriends,
	useFriendsPanel,
} from '@/components/friends/friends-panel'
import { PlayHero } from '@/components/home/play-hero'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import { RepairNotice } from '@/components/versions/mods-tab'
import { GameUpdateNotice } from '@/components/versions/update-dialog'
import { useViewer } from '@/hooks/use-account'
import { useVersionUpdates } from '@/hooks/use-game-updates'
import { usePackUpdates } from '@/hooks/use-updates'
import { useJoin, useSelectedVersion } from '@/hooks/use-versions'
import { api, type ServerSummary, unwrap } from '@/lib/api/client'
import { serverListQuery } from '@/lib/api/queries'
import { formatCount, formatRelative } from '@/lib/format'
import { isModded } from '@/lib/modded'
import { isTauri } from '@/lib/native'
import { getRecentServers } from '@/lib/recent'
import { cn } from '@/lib/utils'
import { listWorlds, type VersionInfo, type WorldInfo } from '@/lib/versions'

const LINK = 'text-[13px] text-highlight hover:underline'

function SectionTitle({
	children,
	action,
}: {
	children: string
	action?: React.ReactNode
}) {
	return (
		<div className="flex items-baseline justify-between gap-4">
			<h2 className="font-display font-semibold text-lg">{children}</h2>
			{action}
		</div>
	)
}

/** Game updates, a missing mod loader and pack updates, in one place. */
function Notices() {
	const selected = useSelectedVersion()
	const games = useVersionUpdates()
	const { updates } = usePackUpdates()
	const names = updates.map(({ pack }) => pack.name)
	const items = [
		...(games.data ?? []).map((update) => (
			<GameUpdateNotice key={update.fromId} update={update} />
		)),
		isModded(selected) && selected.modded.needsRepair ? (
			<RepairNotice key="repair" version={selected} />
		) : null,
		updates.length > 0 ? (
			<div
				className="flex flex-wrap items-center gap-3 rounded-md border bg-card px-3 py-2.5"
				key="packs"
			>
				<span aria-hidden className="flex">
					{updates.slice(0, 3).map(({ pack }, index) => (
						<ProjectIcon
							className={cn(
								'size-8 border-2 border-card text-xs',
								index > 0 && '-ml-2.5',
							)}
							key={pack.path}
							name={pack.name}
							src={pack.icon}
						/>
					))}
				</span>
				<span className="flex min-w-48 flex-1 flex-col gap-0.5">
					<span className="font-semibold text-sm">
						{updates.length === 1
							? 'A pack update is ready'
							: `${updates.length} pack updates are ready`}
					</span>
					<span className="truncate text-muted-foreground text-xs">
						{names.length > 3
							? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
							: names.join(', ')}
					</span>
				</span>
				<Button
					nativeButton={false}
					render={<Link search={{ tab: 'updates' }} to="/library" />}
					size="sm"
					variant="outline"
				>
					See updates
				</Button>
			</div>
		) : null,
	].filter(Boolean)
	if (!items.length) return null
	return <div className="flex flex-col gap-2">{items}</div>
}

function WorldCard({
	version,
	world,
}: {
	version: VersionInfo
	world: WorldInfo
}) {
	return (
		<Link
			className="group flex flex-col gap-2 rounded-lg outline-none"
			params={{ id: version.id }}
			search={{ tab: 'worlds' }}
			to="/versions/$id"
		>
			<span className="relative aspect-video overflow-hidden rounded-md border bg-stone group-hover:border-input group-focus-visible:ring-2 group-focus-visible:ring-ring">
				{world.icon ? (
					<img
						alt=""
						className="size-full object-cover"
						draggable={false}
						src={world.icon}
					/>
				) : (
					<span className="world-placeholder absolute inset-0" />
				)}
			</span>
			<span className="flex flex-col">
				<span className="truncate font-semibold text-sm group-hover:text-primary">
					{world.name}
				</span>
				<span className="text-muted-foreground text-xs">
					{world.modified
						? `Played ${formatRelative(world.modified)}`
						: 'Not played yet'}
				</span>
			</span>
		</Link>
	)
}

/** The selected version's worlds, last played first. */
function RecentWorlds() {
	const selected = useSelectedVersion()
	const worlds = useQuery({
		queryKey: ['worlds', selected?.id],
		queryFn: () => listWorlds(selected?.id ?? ''),
		enabled: isTauri() && Boolean(selected),
	})
	if (!selected || worlds.isPending || worlds.isError) return null
	const list = [...(worlds.data ?? [])]
		.sort((a, b) => (b.modified ?? '').localeCompare(a.modified ?? ''))
		.slice(0, 4)
	return (
		<section className="flex flex-col gap-3">
			<SectionTitle
				action={
					list.length ? (
						<Link
							className={LINK}
							params={{ id: selected.id }}
							search={{ tab: 'worlds' }}
							to="/versions/$id"
						>
							{selected.worlds > 4
								? `All ${selected.worlds} worlds`
								: 'Manage worlds'}
						</Link>
					) : undefined
				}
			>
				Worlds
			</SectionTitle>
			{list.length ? (
				<div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-4">
					{list.map((world) => (
						<WorldCard
							key={world.folder}
							version={selected}
							world={world}
						/>
					))}
				</div>
			) : (
				<p className="text-muted-foreground text-sm">
					No worlds in this version yet. Press Play and create one, or
					copy one in from{' '}
					<Link
						className="text-highlight hover:underline"
						params={{ id: selected.id }}
						search={{ tab: 'worlds' }}
						to="/versions/$id"
					>
						its worlds page
					</Link>
					.
				</p>
			)}
		</section>
	)
}

function ServerRow({
	server,
	joinedAt,
}: {
	server: ServerSummary | { id: string; name: string }
	joinedAt?: string
}) {
	const { join } = useJoin()
	const full = 'status' in server ? server : null
	const online = full?.status.online
	return (
		<div className="flex items-center gap-3 py-2.5">
			<ProjectIcon
				className="size-10"
				name={server.name}
				src={full?.logoUrl ?? null}
			/>
			<span className="flex min-w-0 flex-1 flex-col">
				<Link
					className="truncate font-semibold hover:text-primary"
					params={{ id: server.id }}
					to="/servers/$id"
				>
					{server.name}
				</Link>
				<span className="truncate text-muted-foreground text-xs">
					{online ? (
						<>
							<span className="text-online">●</span>{' '}
							{formatCount(full.status.players)} playing
						</>
					) : full && online === false ? (
						'Offline'
					) : null}
					{joinedAt
						? `${online !== undefined ? ' · ' : ''}Joined ${formatRelative(joinedAt)}`
						: null}
				</span>
			</span>
			{joinedAt && full ? (
				<Button
					disabled={join.isPending}
					onClick={() => join.mutate({ server: full })}
					size="sm"
				>
					Join
				</Button>
			) : (
				<Button
					nativeButton={false}
					render={
						<Link params={{ id: server.id }} to="/servers/$id" />
					}
					size="sm"
					variant="outline"
				>
					View
				</Button>
			)}
		</div>
	)
}

/** Servers you joined, then the busiest ones to fill the list. */
function Servers() {
	const recent = getRecentServers().slice(0, 4)
	const details = useQueries({
		queries: recent.map((item) => ({
			queryKey: ['server', item.id],
			staleTime: 60_000,
			queryFn: async () =>
				unwrap(
					await api.GET('/v1/servers/{reference}', {
						params: { path: { reference: item.id } },
					}),
				).data,
		})),
	})
	const busiest = useInfiniteQuery(
		serverListQuery({
			q: '',
			sort: 'players',
			category: [],
			gameVersion: [],
		}),
	)
	const known = new Set(recent.map((item) => item.id))
	const more = (busiest.data?.pages[0]?.data ?? [])
		.filter((server) => server.status.online && !known.has(server.id))
		.slice(0, Math.max(0, 4 - recent.length))
	if (!recent.length && !more.length) return null
	return (
		<section className="flex min-w-0 flex-[1_1_380px] flex-col gap-1">
			<SectionTitle
				action={
					<Link className={LINK} to="/servers">
						Find servers
					</Link>
				}
			>
				{recent.length ? 'Servers' : 'Busy servers right now'}
			</SectionTitle>
			<div className="flex flex-col divide-y">
				{recent.map((item, index) => (
					<ServerRow
						joinedAt={item.joinedAt}
						key={item.id}
						server={details[index]?.data ?? item}
					/>
				))}
				{more.map((server) => (
					<ServerRow key={server.id} server={server} />
				))}
			</div>
		</section>
	)
}

function FriendsPlaying() {
	const viewer = useViewer()
	const friends = useFriends(Boolean(viewer.data))
	const { setOpen } = useFriendsPanel()
	const playing = (friends.data ?? []).filter(
		(friend) => friend.status.playing,
	)
	if (!viewer.data || !playing.length) return null
	return (
		<section className="flex min-w-0 flex-[1_1_380px] flex-col gap-1">
			<SectionTitle
				action={
					<button
						className={LINK}
						onClick={() => setOpen(true)}
						type="button"
					>
						All friends
					</button>
				}
			>
				Friends playing
			</SectionTitle>
			<div className="flex flex-col divide-y">
				{playing.map((friend) => (
					<div
						className="flex items-center gap-3 py-2.5"
						key={friend.user.id}
					>
						<FriendAvatar online user={friend.user} />
						<span className="flex min-w-0 flex-1 flex-col">
							<span className="font-semibold">
								{friend.user.displayName}
							</span>
							<span className="truncate text-muted-foreground text-xs">
								{friendStatusText(friend)}
							</span>
						</span>
						<FriendJoinButton friend={friend} size="sm" />
					</div>
				))}
			</div>
		</section>
	)
}

export function HomePage() {
	return (
		<div className="-mt-px">
			<PlayHero />
			<div className="flex flex-col gap-8 px-8 pb-10">
				<Notices />
				<RecentWorlds />
				<div className="flex flex-wrap gap-x-10 gap-y-8">
					<FriendsPlaying />
					<Servers />
				</div>
			</div>
		</div>
	)
}

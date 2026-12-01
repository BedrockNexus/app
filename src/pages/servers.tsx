import { Copy01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { DiscoverHeader } from '@/components/discover/discover-header'
import { FriendAvatar, useFriends } from '@/components/friends/friends-panel'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useViewer } from '@/hooks/use-account'
import { useJoin, useSelectedVersion, useVersions } from '@/hooks/use-versions'
import type { Friend } from '@/lib/account'
import type { ServerSummary } from '@/lib/api/client'
import {
	type ServerSort,
	serverCategoriesQuery,
	serverListQuery,
} from '@/lib/api/queries'
import { formatCount } from '@/lib/format'
import { cn } from '@/lib/utils'
import {
	type Edition,
	supports,
	type VersionInfo,
	versionFamily,
} from '@/lib/versions'
import { serversRoute } from '@/router'

const SORTS: { value: ServerSort; label: string }[] = [
	{ value: 'players', label: 'Most players' },
	{ value: 'trending', label: 'Trending' },
	{ value: 'rating', label: 'Top rated' },
	{ value: 'newest', label: 'Newest' },
]

export function addressLabel(server: {
	address: { host: string; port: number }
}) {
	return server.address.port === 19132
		? server.address.host
		: `${server.address.host}:${server.address.port}`
}

/**
 * The version to join a server with: a friend's there; else, when the
 * picked version isn't on the server's list, an installed release that is.
 * Null means join with the picked version.
 */
export function serverGame(
	server: { gameVersions: string[] },
	selected: VersionInfo | null,
	installed: VersionInfo[],
	friends: Friend[],
): { edition: Edition; version: string } | null {
	const friendGame = friends.find((friend) => friend.status.game)?.status.game
	if (friendGame) return friendGame
	if (!server.gameVersions.length || !selected) return null
	if (supports(server.gameVersions, selected)) return null
	return (
		installed.find(
			(version) =>
				version.edition === 'release' &&
				supports(server.gameVersions, version),
		) ?? null
	)
}

/** "1.26.60" from what an owner wrote, such as "26.60 (1.26.60)". */
const serverVersionLabel = (value: string) => versionFamily(value) ?? value

function ServerCard({
	server,
	friends,
}: {
	server: ServerSummary
	friends: Friend[]
}) {
	const { join, labelFor } = useJoin()
	const selected = useSelectedVersion()
	const versions = useVersions()
	const game = serverGame(
		server,
		selected,
		versions.data?.versions ?? [],
		friends,
	)
	const label = labelFor(game)
	const online = server.status.online
	return (
		<article className="flex flex-wrap items-center gap-4 rounded-xl border bg-card p-4">
			<Link params={{ id: server.id }} to="/servers/$id">
				<ProjectIcon
					className="size-14 text-xl"
					name={server.name}
					src={server.logoUrl}
				/>
			</Link>
			<div className="flex min-w-60 flex-1 flex-col gap-1">
				<div className="flex flex-wrap items-center gap-2">
					<Link
						className="truncate font-semibold text-base hover:text-primary"
						params={{ id: server.id }}
						to="/servers/$id"
					>
						{server.name}
					</Link>
					{server.categories.slice(0, 2).map((category) => (
						<span
							className="rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground"
							key={category.slug}
						>
							{category.name}
						</span>
					))}
				</div>
				<p className="line-clamp-1 text-muted-foreground text-sm">
					{server.summary}
				</p>
				{friends.length > 0 ? (
					<span className="flex items-center gap-2 text-online text-xs">
						<FriendAvatar
							className="size-5 text-[10px]"
							user={friends[0].user}
						/>
						{friends.length === 1
							? `${friends[0].user.displayName} is playing here`
							: `${friends[0].user.displayName} and ${friends.length - 1} more are playing here`}
					</span>
				) : (
					<button
						className="inline-flex w-fit items-center gap-1.5 font-mono text-muted-foreground text-xs hover:text-foreground"
						onClick={async () => {
							await navigator.clipboard.writeText(
								addressLabel(server),
							)
							toast.success('Address copied')
						}}
						type="button"
					>
						{addressLabel(server)}
						<HugeiconsIcon className="size-3.5" icon={Copy01Icon} />
					</button>
				)}
			</div>
			<div className="flex flex-col items-end gap-1 text-xs">
				<span
					className={cn(
						'inline-flex items-center gap-1.5',
						online ? 'text-foreground' : 'text-muted-foreground',
					)}
				>
					<span
						className={cn(
							'size-2 rounded-full',
							online ? 'bg-online' : 'bg-offline',
						)}
					/>
					{online === null
						? 'Not checked yet'
						: online
							? `${formatCount(server.status.players)}${server.status.maxPlayers ? ` / ${formatCount(server.status.maxPlayers)}` : ''}`
							: 'Offline'}
				</span>
				{server.gameVersions[0] ? (
					<span
						className={cn(
							label === 'Join'
								? 'text-muted-foreground'
								: 'text-sky-300',
						)}
					>
						{game
							? `Needs ${game.version}`
							: `For ${serverVersionLabel(server.gameVersions[0])}`}
					</span>
				) : null}
			</div>
			<Button
				disabled={join.isPending}
				onClick={() => join.mutate({ server, game })}
				variant={label === 'Join' ? 'default' : 'secondary'}
			>
				{label}
			</Button>
		</article>
	)
}

export function ServersPage() {
	const search = serversRoute.useSearch()
	const navigate = useNavigate({ from: serversRoute.fullPath })
	const list = useInfiniteQuery(serverListQuery(search))
	const categories = useQuery(serverCategoriesQuery)
	const viewer = useViewer()
	const friends = useFriends(Boolean(viewer.data))

	const servers = list.data?.pages.flatMap((page) => page.data) ?? []
	const friendsOn = (id: string) =>
		(friends.data ?? []).filter((friend) => friend.status.server?.id === id)

	return (
		<div>
			<DiscoverHeader
				categories={categories.data ?? []}
				category={search.category[0] ?? null}
				gameVersion={search.gameVersion[0] ?? null}
				onCategory={(category) =>
					navigate({
						search: (prev) => ({
							...prev,
							category: category ? [category] : [],
						}),
					})
				}
				onGameVersion={(gameVersion) =>
					navigate({
						search: (prev) => ({
							...prev,
							gameVersion: gameVersion ? [gameVersion] : [],
						}),
					})
				}
				onSort={(sort) =>
					navigate({ search: (prev) => ({ ...prev, sort }) })
				}
				sort={search.sort}
				sorts={SORTS}
				tab="servers"
			/>

			<div className="flex flex-col gap-3 px-8 pb-10">
				{list.isPending ? (
					Array.from({ length: 6 }, (_, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
						<Skeleton className="h-24" key={index} />
					))
				) : list.isError ? (
					<Empty>
						<EmptyHeader>
							<EmptyTitle>Couldn't load servers</EmptyTitle>
							<EmptyDescription>
								{list.error.message}
							</EmptyDescription>
						</EmptyHeader>
					</Empty>
				) : servers.length === 0 ? (
					<Empty>
						<EmptyHeader>
							<EmptyTitle>No servers found</EmptyTitle>
						</EmptyHeader>
					</Empty>
				) : (
					<>
						{[...servers]
							// Servers friends are on come first.
							.sort(
								(a, b) =>
									friendsOn(b.id).length -
									friendsOn(a.id).length,
							)
							.map((server) => (
								<ServerCard
									friends={friendsOn(server.id)}
									key={server.id}
									server={server}
								/>
							))}
						{list.hasNextPage ? (
							<Button
								className="self-center"
								disabled={list.isFetchingNextPage}
								onClick={() => list.fetchNextPage()}
								variant="outline"
							>
								{list.isFetchingNextPage
									? 'Loading…'
									: 'Load more'}
							</Button>
						) : null}
					</>
				)}
			</div>
		</div>
	)
}

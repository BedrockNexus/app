import {
	Copy01Icon,
	LinkSquare02Icon,
	PlayIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { toast } from 'sonner'
import { FilterSelect } from '@/components/filter-select'
import { PageHeader } from '@/components/page-header'
import { ProjectIcon } from '@/components/project-card'
import { SearchInput } from '@/components/search-input'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from '@/components/ui/tooltip'
import type { ServerSummary } from '@/lib/api/client'
import {
	type ServerSort,
	serverCategoriesQuery,
	serverListQuery,
} from '@/lib/api/queries'
import { formatCount } from '@/lib/format'
import { openExternal } from '@/lib/open'
import { cn } from '@/lib/utils'
import { serversRoute } from '@/router'

const SORTS: { value: ServerSort; label: string }[] = [
	{ value: 'players', label: 'Most players' },
	{ value: 'trending', label: 'Trending' },
	{ value: 'rating', label: 'Top rated' },
	{ value: 'newest', label: 'Newest' },
]

function addressLabel(server: ServerSummary) {
	return server.address.port === 19132
		? server.address.host
		: `${server.address.host}:${server.address.port}`
}

/** Bedrock's deep link that adds the server to the player's server list. */
function addServerLink(server: ServerSummary) {
	return `minecraft://?addExternalServer=${encodeURIComponent(server.name)}|${server.address.host}:${server.address.port}`
}

function ServerRow({ server }: { server: ServerSummary }) {
	const online = server.status.online
	return (
		<div className="flex items-center gap-4 rounded-lg border bg-card p-4">
			<Link params={{ id: server.id }} to="/servers/$id">
				<ProjectIcon
					className="size-14 text-xl"
					name={server.name}
					src={server.logoUrl}
				/>
			</Link>
			<div className="flex min-w-0 flex-1 flex-col gap-1">
				<div className="flex items-center gap-2">
					<Link
						className="truncate font-semibold hover:text-primary"
						params={{ id: server.id }}
						to="/servers/$id"
					>
						<h3 className="truncate">{server.name}</h3>
					</Link>
					<span
						className={cn(
							'inline-flex items-center gap-1.5 text-xs',
							online ? 'text-online' : 'text-muted-foreground',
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
								? `${formatCount(server.status.players)}${server.status.maxPlayers ? ` / ${formatCount(server.status.maxPlayers)}` : ''} online`
								: 'Offline'}
					</span>
				</div>
				<p className="line-clamp-1 text-muted-foreground text-sm">
					{server.summary}
				</p>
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
			</div>
			<div className="flex items-center gap-2">
				<Button onClick={() => openExternal(addServerLink(server))}>
					<HugeiconsIcon icon={PlayIcon} />
					Add to Minecraft
				</Button>
				<Tooltip>
					<TooltipTrigger
						render={
							<Button
								aria-label="Open on BedrockNexus"
								onClick={() => openExternal(server.url)}
								size="icon"
								variant="outline"
							/>
						}
					>
						<HugeiconsIcon icon={LinkSquare02Icon} />
					</TooltipTrigger>
					<TooltipContent>Open on BedrockNexus</TooltipContent>
				</Tooltip>
			</div>
		</div>
	)
}

export function ServersPage() {
	const search = serversRoute.useSearch()
	const navigate = useNavigate({ from: serversRoute.fullPath })
	const list = useInfiniteQuery(serverListQuery(search))
	const categories = useQuery(serverCategoriesQuery)

	const setQuery = useCallback(
		(q: string) => navigate({ search: (prev) => ({ ...prev, q }) }),
		[navigate],
	)

	const servers = list.data?.pages.flatMap((page) => page.data) ?? []

	return (
		<div>
			<PageHeader
				description="Live status from BedrockNexus. Add any server to your list in one click."
				title="Servers"
			>
				<div className="flex flex-wrap items-center gap-2">
					<SearchInput
						onChange={setQuery}
						placeholder="Search servers…"
						value={search.q}
					/>
					<FilterSelect
						className="h-10 w-40"
						label="Sort"
						onChange={(sort) =>
							navigate({
								search: (prev) => ({
									...prev,
									sort: sort ?? 'players',
								}),
							})
						}
						options={SORTS}
						value={search.sort}
					/>
					<FilterSelect
						anyLabel="All gamemodes"
						className="h-10 w-44"
						label="Gamemode"
						onChange={(category) =>
							navigate({
								search: (prev) => ({
									...prev,
									category: category ? [category] : [],
								}),
							})
						}
						options={(categories.data ?? []).map((category) => ({
							value: category.slug,
							label: category.name,
						}))}
						value={search.category[0] ?? null}
					/>
				</div>
			</PageHeader>

			<div className="flex flex-col gap-3 px-8 py-6">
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
						{servers.map((server) => (
							<ServerRow key={server.id} server={server} />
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

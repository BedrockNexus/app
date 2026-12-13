import {
	AddSquareIcon,
	ArrowLeft02Icon,
	BookOpen01Icon,
	CheckmarkBadge01Icon,
	Copy01Icon,
	CubeIcon,
	DiscordIcon,
	GlobeIcon,
	LinkSquare02Icon,
	PlayIcon,
	ShoppingCart01Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { SaveButton } from '@/components/account/save-button'
import { GalleryGrid } from '@/components/detail/gallery-grid'
import {
	DetailMissing,
	DetailTabs,
	ExternalLinks,
	KeyValue,
	OwnerCard,
	PlayerCount,
	RatingLabel,
	ServerStatusLabel,
	SideCard,
	TagChip,
} from '@/components/detail/parts'
import { Reviews } from '@/components/detail/reviews'
import { useFriends } from '@/components/friends/friends-panel'
import { Markdown } from '@/components/markdown'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from '@/components/ui/tooltip'
import { useViewer } from '@/hooks/use-account'
import { useJoin, useSelectedVersion, useVersions } from '@/hooks/use-versions'
import {
	isMissing,
	type ServerDetail,
	type ServerStatus,
} from '@/lib/api/client'
import {
	serverDetailQuery,
	serverGalleryQuery,
	serverReviewsQuery,
	serverStatusQuery,
} from '@/lib/api/queries'
import { formatRelative } from '@/lib/format'
import { openExternal } from '@/lib/open'
import { serverGame } from '@/pages/servers'
import { type ServerTab, serverRoute } from '@/router'

const DEFAULT_PORT = 19132

function addressLabel(server: ServerDetail) {
	return server.address.port === DEFAULT_PORT
		? server.address.host
		: `${server.address.host}:${server.address.port}`
}

/** Bedrock's deep link that adds the server to the player's server list. */
function addServerLink(server: ServerDetail) {
	return `minecraft://?addExternalServer=${encodeURIComponent(server.name)}|${server.address.host}:${server.address.port}`
}

function BackLink() {
	return (
		<Link
			className="inline-flex w-fit items-center gap-1.5 text-muted-foreground text-sm hover:text-foreground"
			to="/servers"
		>
			<HugeiconsIcon className="size-4" icon={ArrowLeft02Icon} />
			Servers
		</Link>
	)
}

function DetailSkeleton() {
	return (
		<div>
			<Skeleton className="h-56 w-full rounded-none" />
			<div className="flex flex-col gap-5 px-8 pb-12">
				<Skeleton className="-mt-14 size-28" />
				<Skeleton className="h-10 w-72 max-w-full" />
				<Skeleton className="h-12 w-full max-w-xl" />
				<div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_18rem]">
					<Skeleton className="h-96" />
					<Skeleton className="h-96" />
				</div>
			</div>
		</div>
	)
}

/** The address in a large copyable field, like the website's. */
function AddressField({ server }: { server: ServerDetail }) {
	const label = addressLabel(server)
	return (
		<button
			className="flex h-12 min-w-0 flex-[1_1_20rem] items-center gap-3 rounded-md border bg-background px-4 text-left transition-colors hover:border-ember"
			onClick={async () => {
				await navigator.clipboard.writeText(label)
				toast.success('Address copied')
			}}
			type="button"
		>
			<span className="min-w-0 flex-1 truncate font-mono text-[15px]">
				{label}
			</span>
			<span className="inline-flex items-center gap-1.5 text-muted-foreground text-sm">
				<HugeiconsIcon className="size-4" icon={Copy01Icon} />
				Copy
			</span>
		</button>
	)
}

/** Joins in the right version: a friend's there, or one the server lists. */
function JoinButton({ server }: { server: ServerDetail }) {
	const { join, labelFor } = useJoin()
	const selected = useSelectedVersion()
	const versions = useVersions()
	const viewer = useViewer()
	const friends = useFriends(Boolean(viewer.data))
	const here = (friends.data ?? []).filter(
		(friend) => friend.status.server?.id === server.id,
	)
	const game = serverGame(
		server,
		selected,
		versions.data?.versions ?? [],
		here,
	)
	const label = labelFor(game)
	return (
		<Button
			disabled={join.isPending}
			onClick={() => join.mutate({ server, game })}
			size="xl"
			variant={label === 'Join' ? 'default' : 'secondary'}
		>
			<HugeiconsIcon icon={PlayIcon} />
			{label === 'Join' ? 'Join server' : label}
		</Button>
	)
}

function Hero({
	server,
	status,
	online,
}: {
	server: ServerDetail
	status: ServerStatus | undefined
	online: boolean | null
}) {
	return (
		<section className="border-b">
			<div className="relative h-56 border-ember border-b-[3px]">
				{server.bannerUrl ? (
					<img
						alt=""
						className="size-full object-cover"
						draggable={false}
						src={server.bannerUrl}
					/>
				) : (
					<div aria-hidden className="strata absolute inset-0" />
				)}
				<div className="absolute top-4 left-8 rounded-md bg-background/80 px-2.5 py-1 backdrop-blur">
					<BackLink />
				</div>
			</div>
			<div className="relative flex flex-col gap-5 px-8 pb-7">
				<div className="flex flex-wrap items-start gap-x-5 gap-y-3">
					<ProjectIcon
						className="-mt-14 size-28 text-5xl text-white"
						name={server.name}
						src={server.logoUrl}
					/>
					<div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-2.5 pt-4">
						<div className="flex flex-wrap items-center gap-x-3 gap-y-2">
							<h1 className="font-bold text-[clamp(2rem,4vw,3rem)] leading-none">
								{server.name}
							</h1>
							{server.verified ? (
								<span
									className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium text-online text-xs"
									title="The owner proved they control this address with a DNS record or a code in the server MOTD."
								>
									<HugeiconsIcon
										aria-hidden
										className="size-3.5"
										icon={CheckmarkBadge01Icon}
									/>
									Owner verified
								</span>
							) : null}
						</div>
						{server.summary ? (
							<p
								className="text-[17px] text-muted-foreground"
								data-selectable
							>
								{server.summary}
							</p>
						) : null}
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2.5">
					<AddressField server={server} />
					<JoinButton server={server} />
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									aria-label="Add to your server list in Minecraft"
									onClick={() =>
										openExternal(addServerLink(server))
									}
									size="icon-xl"
									variant="outline"
								/>
							}
						>
							<HugeiconsIcon icon={AddSquareIcon} />
						</TooltipTrigger>
						<TooltipContent>
							Add to your server list in Minecraft
						</TooltipContent>
					</Tooltip>
					<SaveButton
						id={server.id}
						name={server.name}
						section="servers"
					/>
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									aria-label="Open on BedrockNexus"
									onClick={() => openExternal(server.url)}
									size="icon-xl"
									variant="outline"
								/>
							}
						>
							<HugeiconsIcon icon={LinkSquare02Icon} />
						</TooltipTrigger>
						<TooltipContent>Open on BedrockNexus</TooltipContent>
					</Tooltip>
				</div>

				<div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-muted-foreground text-sm">
					<ServerStatusLabel className="text-sm" online={online} />
					<PlayerCount
						className="text-sm"
						maxPlayers={
							status?.maxPlayers ?? server.status.maxPlayers
						}
						online={online}
						players={status?.players ?? server.status.players}
					/>
					<RatingLabel
						averageRating={server.stats.averageRating}
						className="text-sm"
						reviewCount={server.stats.reviews}
					/>
					{status?.version ? (
						<span className="inline-flex items-center gap-1.5">
							<HugeiconsIcon
								aria-hidden
								className="size-4"
								icon={CubeIcon}
							/>
							Bedrock
							<span className="font-mono text-foreground">
								{status.version}
							</span>
						</span>
					) : null}
					{server.categories.length > 0 ? (
						<span className="flex flex-wrap gap-1.5">
							{server.categories.map((category) => (
								<TagChip key={category.slug}>
									{category.name}
								</TagChip>
							))}
						</span>
					) : null}
				</div>
			</div>
		</section>
	)
}

function LiveStatusCard({
	server,
	status,
	online,
}: {
	server: ServerDetail
	status: ServerStatus | undefined
	online: boolean | null
}) {
	return (
		<SideCard title="Live status">
			<div className="flex items-center justify-between gap-3">
				<ServerStatusLabel online={online} />
				{status?.checkedAt ? (
					<span className="text-muted-foreground text-xs">
						checked {formatRelative(status.checkedAt)}
					</span>
				) : null}
			</div>
			<dl>
				<KeyValue label="Players" mono>
					{online
						? `${(status?.players ?? server.status.players).toLocaleString()} / ${(status?.maxPlayers ?? server.status.maxPlayers ?? 0).toLocaleString()}`
						: '-'}
				</KeyValue>
				{status?.latencyMs != null ? (
					<KeyValue label="Latency" mono>
						{status.latencyMs} ms
					</KeyValue>
				) : null}
				{status?.version ? (
					<KeyValue label="Version" mono>
						{status.version}
					</KeyValue>
				) : null}
				{status?.uptimePercent != null ? (
					<KeyValue label="Uptime" mono>
						{status.uptimePercent.toFixed(1)}%
					</KeyValue>
				) : null}
				<KeyValue label="Port" mono>
					{server.address.port}
				</KeyValue>
				{server.software ? (
					<KeyValue label="Declared software">
						{server.software.name}
					</KeyValue>
				) : null}
				{server.region ? (
					<KeyValue label="Region">{server.region}</KeyValue>
				) : null}
				{server.languages.length > 0 ? (
					<KeyValue label="Languages">
						{server.languages.join(', ')}
					</KeyValue>
				) : null}
			</dl>
		</SideCard>
	)
}

export function ServerPage() {
	const { id } = serverRoute.useParams()
	const { tab } = serverRoute.useSearch()
	const navigate = useNavigate({ from: serverRoute.fullPath })
	const detail = useQuery(serverDetailQuery(id))
	const status = useQuery(serverStatusQuery(id))
	const gallery = useQuery(serverGalleryQuery(id))
	const reviews = useQuery({
		...serverReviewsQuery(id),
		enabled: tab === 'reviews',
	})

	if (detail.isPending) {
		return <DetailSkeleton />
	}

	if (detail.isError) {
		return (
			<DetailMissing
				action={<BackLink />}
				description={detail.error.message}
				title={
					isMissing(detail.error)
						? 'Server not found'
						: 'Couldn’t open this page'
				}
			/>
		)
	}

	const server = detail.data
	const online = status.data?.online ?? server.status.online
	const setTab = (next: ServerTab) =>
		navigate({ search: { tab: next }, replace: true })

	const content = (() => {
		switch (tab) {
			case 'gallery':
				return (
					<GalleryGrid
						emptyDescription="The owner has not added screenshots yet."
						emptyTitle="No gallery images"
						items={gallery.data}
					/>
				)
			case 'reviews':
				return (
					<Reviews
						name={server.name}
						pageUrl={`${server.url}/reviews`}
						reviews={reviews.data?.data}
						summary={reviews.data?.summary}
					/>
				)
			default:
				return (
					<div className="max-w-3xl">
						<Markdown>
							{server.description || server.summary}
						</Markdown>
					</div>
				)
		}
	})()

	return (
		<div>
			<Hero online={online} server={server} status={status.data} />
			<div className="grid gap-7 px-8 pt-7 pb-14 xl:grid-cols-[minmax(0,1fr)_18rem]">
				<div className="flex min-w-0 flex-col gap-6">
					<DetailTabs<ServerTab>
						active={tab}
						label="Server sections"
						onChange={setTab}
						tabs={[
							{ value: 'about', label: 'About' },
							{
								value: 'gallery',
								label: 'Gallery',
								count: gallery.data?.length,
							},
							{
								value: 'reviews',
								label: 'Reviews',
								count: server.stats.reviews,
							},
						]}
					/>
					{content}
				</div>
				<aside className="flex min-w-0 flex-col gap-4">
					<LiveStatusCard
						online={online}
						server={server}
						status={status.data}
					/>
					<ExternalLinks
						links={[
							{
								label: 'Website',
								href: server.links.website,
								icon: GlobeIcon,
							},
							{
								label: 'Discord',
								href: server.links.discord,
								icon: DiscordIcon,
							},
							{
								label: 'Store',
								href: server.links.store,
								icon: ShoppingCart01Icon,
							},
							{
								label: 'Wiki',
								href: server.links.wiki,
								icon: BookOpen01Icon,
							},
						]}
					/>
					<OwnerCard owner={server.owner} />
				</aside>
			</div>
		</div>
	)
}

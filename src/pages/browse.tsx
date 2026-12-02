import { Download04Icon, StarIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { SaveButton } from '@/components/account/save-button'
import { DiscoverHeader } from '@/components/discover/discover-header'
import { InstallButton } from '@/components/install-button'
import { ProjectCard } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useViewer } from '@/hooks/use-account'
import { useInstalledPacks } from '@/hooks/use-installed'
import {
	type ContentSection,
	type ContentSort,
	type ContentSummary,
	SECTION_LABELS,
} from '@/lib/api/client'
import {
	categoriesQuery,
	contentListQuery,
	contentReleasesQuery,
} from '@/lib/api/queries'
import { formatCount } from '@/lib/format'
import { browseRoute } from '@/router'

const SORTS: { value: ContentSort; label: string }[] = [
	{ value: 'trending', label: 'Trending' },
	{ value: 'downloads', label: 'Most downloaded' },
	{ value: 'updated', label: 'Recently updated' },
	{ value: 'newest', label: 'Newest' },
	{ value: 'rating', label: 'Top rated' },
]

/** The top trending pick, with a banner, ready to install. */
function Featured({
	section,
	item,
	installed,
}: {
	section: ContentSection
	item: ContentSummary
	installed: string | null
}) {
	const releases = useQuery(contentReleasesQuery(section, item.id))
	const viewer = useViewer()
	const release = releases.data?.[0]
	return (
		<section className="flex flex-wrap items-stretch overflow-hidden rounded-lg border bg-card">
			<Link
				className="relative min-h-44 flex-[1_1_320px] bg-stone"
				params={{ section, id: item.id }}
				to="/browse/$section/$id"
			>
				{item.bannerUrl ? (
					<img
						alt=""
						className="absolute inset-0 size-full object-cover"
						draggable={false}
						src={item.bannerUrl}
					/>
				) : null}
			</Link>
			<div className="flex flex-[1_1_320px] flex-col justify-center gap-2.5 p-6">
				<span className="font-mono text-[12px] text-highlight tracking-[0.06em]">
					TRENDING THIS WEEK
				</span>
				<Link
					className="font-bold font-display text-2xl leading-tight hover:text-primary"
					params={{ section, id: item.id }}
					to="/browse/$section/$id"
				>
					{item.name}
				</Link>
				<p className="line-clamp-2 text-muted-foreground">
					{item.summary}
				</p>
				<span className="flex items-center gap-3 text-muted-foreground text-xs">
					<span className="inline-flex items-center gap-1">
						<HugeiconsIcon
							className="size-3.5"
							icon={Download04Icon}
						/>
						{formatCount(item.stats.downloads)} downloads
					</span>
					{item.stats.reviews > 0 ? (
						<span className="inline-flex items-center gap-1">
							<HugeiconsIcon
								className="size-3.5"
								icon={StarIcon}
							/>
							{item.stats.averageRating.toFixed(1)}
						</span>
					) : null}
				</span>
				<div className="mt-1 flex items-center gap-2">
					<InstallButton
						id={item.id}
						installedVersion={installed}
						name={item.name}
						release={release}
						section={section}
						size="lg"
					/>
					{viewer.data ? (
						<SaveButton
							id={item.id}
							name={item.name}
							section={section}
						/>
					) : null}
				</div>
			</div>
		</section>
	)
}

export function BrowsePage() {
	const { section } = browseRoute.useParams()
	const search = browseRoute.useSearch()
	const navigate = useNavigate({ from: browseRoute.fullPath })

	const list = useInfiniteQuery(contentListQuery(section, search))
	const categories = useQuery(categoriesQuery(section))
	const installed = useInstalledPacks()
	const installedVersion = (id: string) =>
		installed.data?.find((pack) => pack.source?.id === id)?.source
			?.version ?? null

	const items = list.data?.pages.flatMap((page) => page.data) ?? []
	const plain =
		!search.q &&
		search.sort === 'trending' &&
		!search.category.length &&
		!search.gameVersion.length
	const featured = plain ? items.find((item) => item.bannerUrl) : undefined
	const rest = featured ? items.filter((item) => item !== featured) : items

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
				tab={section}
			/>

			<div className="flex flex-col gap-5 px-8 pb-10">
				{list.isPending ? (
					<div className="grid gap-3 xl:grid-cols-2">
						{Array.from({ length: 8 }, (_, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
							<Skeleton className="h-28" key={index} />
						))}
					</div>
				) : list.isError ? (
					<Empty>
						<EmptyHeader>
							<EmptyTitle>
								Couldn't load {SECTION_LABELS[section]}
							</EmptyTitle>
							<EmptyDescription>
								{list.error.message}
							</EmptyDescription>
						</EmptyHeader>
						<Button
							onClick={() => list.refetch()}
							variant="outline"
						>
							Try again
						</Button>
					</Empty>
				) : items.length === 0 ? (
					<Empty>
						<EmptyHeader>
							<EmptyTitle>Nothing found</EmptyTitle>
							<EmptyDescription>
								Try another search or clear the filters.
							</EmptyDescription>
						</EmptyHeader>
					</Empty>
				) : (
					<>
						{featured ? (
							<Featured
								installed={installedVersion(featured.id)}
								item={featured}
								section={section}
							/>
						) : null}
						<div className="grid gap-3 xl:grid-cols-2">
							{rest.map((item) => (
								<ProjectCard
									installed={
										installedVersion(item.id) !== null
									}
									item={item}
									key={item.id}
									section={section}
								/>
							))}
						</div>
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

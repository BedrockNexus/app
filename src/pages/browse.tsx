import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { FilterSelect } from '@/components/filter-select'
import { PageHeader } from '@/components/page-header'
import { ProjectCard } from '@/components/project-card'
import { SearchInput } from '@/components/search-input'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { type ContentSort, SECTION_LABELS } from '@/lib/api/client'
import {
	categoriesQuery,
	contentListQuery,
	gameVersionsQuery,
} from '@/lib/api/queries'
import { browseRoute } from '@/router'

const SORTS: { value: ContentSort; label: string }[] = [
	{ value: 'trending', label: 'Trending' },
	{ value: 'downloads', label: 'Most downloaded' },
	{ value: 'updated', label: 'Recently updated' },
	{ value: 'newest', label: 'Newest' },
	{ value: 'rating', label: 'Top rated' },
]

const DESCRIPTIONS = {
	addons: 'Behavior and resource packs that change how the game plays.',
	'resource-packs':
		'Textures, sounds and interfaces from independent creators.',
} as const

export function BrowsePage() {
	const { section } = browseRoute.useParams()
	const search = browseRoute.useSearch()
	const navigate = useNavigate({ from: browseRoute.fullPath })

	const list = useInfiniteQuery(contentListQuery(section, search))
	const categories = useQuery(categoriesQuery(section))
	const versions = useQuery(gameVersionsQuery)

	const setQuery = useCallback(
		(q: string) => navigate({ search: (prev) => ({ ...prev, q }) }),
		[navigate],
	)

	const items = list.data?.pages.flatMap((page) => page.data) ?? []

	return (
		<div>
			<PageHeader
				description={DESCRIPTIONS[section]}
				title={SECTION_LABELS[section]}
			>
				<div className="flex flex-wrap items-center gap-2">
					<SearchInput
						onChange={setQuery}
						placeholder={`Search ${SECTION_LABELS[section].toLowerCase()}…`}
						value={search.q}
					/>
					<FilterSelect
						className="h-10 w-44"
						label="Sort"
						onChange={(sort) =>
							navigate({
								search: (prev) => ({
									...prev,
									sort: sort ?? 'trending',
								}),
							})
						}
						options={SORTS}
						value={search.sort}
					/>
					<FilterSelect
						anyLabel="All categories"
						className="h-10 w-48"
						label="Category"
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
					<FilterSelect
						anyLabel="Any version"
						className="h-10 w-36"
						label="Minecraft version"
						onChange={(gameVersion) =>
							navigate({
								search: (prev) => ({
									...prev,
									gameVersion: gameVersion
										? [gameVersion]
										: [],
								}),
							})
						}
						options={(versions.data ?? []).map((version) => ({
							value: version.version,
							label: version.name,
						}))}
						value={search.gameVersion[0] ?? null}
					/>
				</div>
			</PageHeader>

			<div className="px-8 py-6">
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
					<div className="flex flex-col gap-6">
						<div className="grid gap-3 xl:grid-cols-2">
							{items.map((item) => (
								<ProjectCard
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
					</div>
				)}
			</div>
		</div>
	)
}

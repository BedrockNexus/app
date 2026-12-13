import { StarIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { DiscoverHeader } from '@/components/discover/discover-header'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { CreateModdedDialog } from '@/components/versions/modded-dialogs'
import { useModdedInProgress, useModdedVersions } from '@/hooks/use-modded'
import { useVersions } from '@/hooks/use-versions'
import {
	type ModSort,
	modCategoriesQuery,
	modListQuery,
} from '@/lib/api/queries'
import { formatRelative } from '@/lib/format'
import type { ModSummary } from '@/lib/modded'
import { isTauri } from '@/lib/native'
import { modsRoute } from '@/router'

const SORTS: { value: ModSort; label: string }[] = [
	{ value: 'latest', label: 'Newest' },
	{ value: 'rating', label: 'Top rated' },
]

/** Mods need a modded version; says so until there is one. */
function FirstModdedVersion() {
	const versions = useVersions()
	const modded = useModdedVersions()
	const making = useModdedInProgress()
	const [creating, setCreating] = useState(false)
	if (!isTauri() || !versions.data || modded.length || making.length) {
		return null
	}
	return (
		<div className="flex flex-wrap items-center gap-4 rounded-lg border border-violet-400/25 bg-violet-400/5 px-4 py-3.5">
			<span className="flex min-w-64 flex-1 flex-col gap-0.5">
				<span className="font-semibold">
					Mods run in a modded version
				</span>
				<span className="text-muted-foreground text-sm">
					It’s a separate copy of Minecraft with its own worlds, so
					your normal versions stay as they are.
				</span>
			</span>
			<Button onClick={() => setCreating(true)}>
				Create a modded version
			</Button>
			{creating ? (
				<CreateModdedDialog onOpenChange={setCreating} />
			) : null}
		</div>
	)
}

function ModCard({ mod }: { mod: ModSummary }) {
	return (
		<Link
			className="group flex gap-4 rounded-lg border bg-card p-4 transition-colors hover:border-input hover:bg-accent/40"
			params={{ id: mod.id }}
			to="/mods/$id"
		>
			<ProjectIcon
				className="size-16 text-2xl"
				name={mod.name}
				src={mod.iconUrl}
			/>
			<div className="flex min-w-0 flex-1 flex-col gap-1">
				<h3 className="truncate font-semibold text-base leading-tight group-hover:text-primary">
					{mod.name}
				</h3>
				<p className="line-clamp-2 text-muted-foreground text-sm">
					{mod.summary}
				</p>
				<div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-1.5 text-muted-foreground text-xs">
					{mod.latestVersion ? (
						<span className="font-mono">v{mod.latestVersion}</span>
					) : null}
					{mod.stats.reviews > 0 ? (
						<span className="inline-flex items-center gap-1">
							<HugeiconsIcon
								className="size-3.5"
								icon={StarIcon}
							/>
							{mod.stats.averageRating.toFixed(1)}
						</span>
					) : null}
					{mod.latestVersionAt ? (
						<span>
							Updated {formatRelative(mod.latestVersionAt)}
						</span>
					) : null}
					{mod.categories.slice(0, 2).map((category) => (
						<span
							className="rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground"
							key={category.slug}
						>
							{category.name}
						</span>
					))}
				</div>
			</div>
		</Link>
	)
}

export function ModsPage() {
	const search = modsRoute.useSearch()
	const navigate = useNavigate({ from: modsRoute.fullPath })
	const list = useInfiniteQuery(modListQuery(search))
	const categories = useQuery(modCategoriesQuery)
	const items = list.data?.pages.flatMap((page) => page.data) ?? []
	const filtering = Boolean(search.q || search.category.length)
	return (
		<div>
			<DiscoverHeader
				categories={categories.data ?? []}
				category={search.category[0] ?? null}
				onCategory={(category) =>
					navigate({
						search: (prev) => ({
							...prev,
							category: category ? [category] : [],
						}),
					})
				}
				onSort={(sort) =>
					navigate({ search: (prev) => ({ ...prev, sort }) })
				}
				sort={search.sort}
				sorts={SORTS}
				tab="mods"
			/>
			<div className="flex flex-col gap-5 px-8 pb-10">
				<FirstModdedVersion />
				{list.isPending ? (
					<div className="grid gap-3 xl:grid-cols-2">
						{Array.from({ length: 6 }, (_, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
							<Skeleton className="h-28" key={index} />
						))}
					</div>
				) : list.isError ? (
					<Empty>
						<EmptyHeader>
							<EmptyTitle>Couldn’t load mods</EmptyTitle>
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
							<EmptyTitle>
								{filtering ? 'Nothing found' : 'No mods yet'}
							</EmptyTitle>
							<EmptyDescription>
								{filtering
									? 'Try another search or clear the filters.'
									: 'Nobody has published one here yet. You can still add a mod’s .zip to a modded version yourself.'}
							</EmptyDescription>
						</EmptyHeader>
					</Empty>
				) : (
					<>
						<div className="grid gap-3 xl:grid-cols-2">
							{items.map((mod) => (
								<ModCard key={mod.id} mod={mod} />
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

import {
	infiniteQueryOptions,
	keepPreviousData,
	queryOptions,
} from '@tanstack/react-query'
import {
	api,
	type ContentDetail,
	type ContentSection,
	type ContentSort,
	type ContentSummary,
	unwrap,
} from './client'

const PAGE_SIZE = 24

export interface ContentFilters {
	q: string
	sort: ContentSort
	category: string[]
	gameVersion: string[]
}

export function contentListQuery(
	section: ContentSection,
	filters: ContentFilters,
) {
	return infiniteQueryOptions({
		queryKey: ['content', section, filters],
		initialPageParam: undefined as string | undefined,
		placeholderData: keepPreviousData,
		queryFn: async ({ pageParam, signal }) => {
			const query = {
				limit: PAGE_SIZE,
				cursor: pageParam,
				q: filters.q || undefined,
				sort: filters.sort,
				category: filters.category.length
					? filters.category
					: undefined,
				gameVersion: filters.gameVersion.length
					? filters.gameVersion
					: undefined,
			}
			const page =
				section === 'addons'
					? unwrap(
							await api.GET('/v1/addons', {
								params: { query },
								signal,
							}),
						)
					: unwrap(
							await api.GET('/v1/resource-packs', {
								params: { query },
								signal,
							}),
						)
			return {
				data: page.data as ContentSummary[],
				pagination: page.pagination,
			}
		},
		getNextPageParam: (last) =>
			last.pagination.hasMore
				? (last.pagination.nextCursor ?? undefined)
				: undefined,
	})
}

export function contentDetailQuery(section: ContentSection, id: string) {
	return queryOptions({
		queryKey: ['content', section, 'detail', id],
		queryFn: async ({ signal }) => {
			const params = { path: { reference: id } }
			const result =
				section === 'addons'
					? unwrap(
							await api.GET('/v1/addons/{reference}', {
								params,
								signal,
							}),
						)
					: unwrap(
							await api.GET('/v1/resource-packs/{reference}', {
								params,
								signal,
							}),
						)
			return result.data as ContentDetail
		},
	})
}

export function contentReleasesQuery(section: ContentSection, id: string) {
	return queryOptions({
		queryKey: ['content', section, 'releases', id],
		queryFn: async ({ signal }) => {
			const params = { path: { reference: id } }
			const result =
				section === 'addons'
					? unwrap(
							await api.GET('/v1/addons/{reference}/releases', {
								params,
								signal,
							}),
						)
					: unwrap(
							await api.GET(
								'/v1/resource-packs/{reference}/releases',
								{ params, signal },
							),
						)
			return result.data
		},
	})
}

export function categoriesQuery(section: ContentSection) {
	return queryOptions({
		queryKey: ['categories', section],
		staleTime: 60 * 60 * 1000,
		queryFn: async ({ signal }) =>
			section === 'addons'
				? unwrap(await api.GET('/v1/addon-categories', { signal })).data
				: unwrap(
						await api.GET('/v1/resource-pack-categories', {
							signal,
						}),
					).data,
	})
}

export const gameVersionsQuery = queryOptions({
	queryKey: ['game-versions'],
	staleTime: 60 * 60 * 1000,
	queryFn: async ({ signal }) =>
		unwrap(await api.GET('/v1/game-versions', { signal })).data,
})

export type ServerSort = 'players' | 'trending' | 'rating' | 'newest'

export function serverListQuery(filters: {
	q: string
	sort: ServerSort
	category: string[]
	gameVersion: string[]
}) {
	return infiniteQueryOptions({
		queryKey: ['servers', filters],
		initialPageParam: undefined as string | undefined,
		placeholderData: keepPreviousData,
		queryFn: async ({ pageParam, signal }) =>
			unwrap(
				await api.GET('/v1/servers', {
					params: {
						query: {
							limit: PAGE_SIZE,
							cursor: pageParam,
							q: filters.q || undefined,
							sort: filters.sort,
							category: filters.category.length
								? filters.category
								: undefined,
							gameVersion: filters.gameVersion.length
								? filters.gameVersion
								: undefined,
						},
					},
					signal,
				}),
			),
		getNextPageParam: (last) =>
			last.pagination.hasMore
				? (last.pagination.nextCursor ?? undefined)
				: undefined,
	})
}

export const serverCategoriesQuery = queryOptions({
	queryKey: ['server-categories'],
	staleTime: 60 * 60 * 1000,
	queryFn: async ({ signal }) =>
		unwrap(await api.GET('/v1/server-categories', { signal })).data,
})

export function contentGalleryQuery(section: ContentSection, id: string) {
	return queryOptions({
		queryKey: ['content', section, 'gallery', id],
		queryFn: async ({ signal }) => {
			const params = { path: { reference: id } }
			const result =
				section === 'addons'
					? unwrap(
							await api.GET('/v1/addons/{reference}/gallery', {
								params,
								signal,
							}),
						)
					: unwrap(
							await api.GET(
								'/v1/resource-packs/{reference}/gallery',
								{ params, signal },
							),
						)
			return result.data
		},
	})
}

export function contentReviewsQuery(section: ContentSection, id: string) {
	return queryOptions({
		queryKey: ['content', section, 'reviews', id],
		queryFn: async ({ signal }) => {
			const params = {
				path: { reference: id },
				query: { limit: 50 },
			}
			return section === 'addons'
				? unwrap(
						await api.GET('/v1/addons/{reference}/reviews', {
							params,
							signal,
						}),
					)
				: unwrap(
						await api.GET(
							'/v1/resource-packs/{reference}/reviews',
							{
								params,
								signal,
							},
						),
					)
		},
	})
}

export function serverDetailQuery(id: string) {
	return queryOptions({
		queryKey: ['servers', 'detail', id],
		queryFn: async ({ signal }) =>
			unwrap(
				await api.GET('/v1/servers/{reference}', {
					params: { path: { reference: id } },
					signal,
				}),
			).data,
	})
}

/** The latest ping. Servers are checked every few minutes. */
export function serverStatusQuery(id: string) {
	return queryOptions({
		queryKey: ['servers', 'status', id],
		refetchInterval: 60_000,
		queryFn: async ({ signal }) =>
			unwrap(
				await api.GET('/v1/servers/{reference}/status', {
					params: { path: { reference: id } },
					signal,
				}),
			).data,
	})
}

export function serverGalleryQuery(id: string) {
	return queryOptions({
		queryKey: ['servers', 'gallery', id],
		queryFn: async ({ signal }) =>
			unwrap(
				await api.GET('/v1/servers/{reference}/gallery', {
					params: { path: { reference: id } },
					signal,
				}),
			).data,
	})
}

export function serverReviewsQuery(id: string) {
	return queryOptions({
		queryKey: ['servers', 'reviews', id],
		queryFn: async ({ signal }) =>
			unwrap(
				await api.GET('/v1/servers/{reference}/reviews', {
					params: { path: { reference: id }, query: { limit: 50 } },
					signal,
				}),
			),
	})
}

// --- LeviLamina mods ---------------------------------------------------------

export type ModSort = 'latest' | 'rating'

/** Mods that run in the game; the API's server-only ones are left out. */
export function modListQuery(filters: {
	q: string
	sort: ModSort
	category: string[]
}) {
	return infiniteQueryOptions({
		queryKey: ['mods', 'list', filters],
		initialPageParam: undefined as string | undefined,
		placeholderData: keepPreviousData,
		queryFn: async ({ pageParam, signal }) =>
			unwrap(
				await api.GET('/v1/mods', {
					params: {
						query: {
							// Lists filtered by runsOn come as one page.
							limit: 48,
							cursor: pageParam,
							q: filters.q || undefined,
							sort: filters.sort,
							category: filters.category.length
								? filters.category
								: undefined,
							runsOn: ['client'],
						},
					},
					signal,
				}),
			),
		getNextPageParam: (last) =>
			last.pagination.hasMore
				? (last.pagination.nextCursor ?? undefined)
				: undefined,
	})
}

export function modDetailQuery(id: string) {
	return queryOptions({
		queryKey: ['mods', 'detail', id],
		queryFn: async ({ signal }) =>
			unwrap(
				await api.GET('/v1/mods/{reference}', {
					params: { path: { reference: id } },
					signal,
				}),
			).data,
	})
}

/** A mod's releases, newest first. */
export function modReleasesQuery(id: string) {
	return queryOptions({
		queryKey: ['mods', 'releases', id],
		staleTime: 5 * 60 * 1000,
		queryFn: async ({ signal }) =>
			unwrap(
				await api.GET('/v1/mods/{reference}/releases', {
					params: { path: { reference: id } },
					signal,
				}),
			).data,
	})
}

export const modCategoriesQuery = queryOptions({
	queryKey: ['mod-categories'],
	staleTime: 60 * 60 * 1000,
	queryFn: async ({ signal }) =>
		unwrap(await api.GET('/v1/mod-categories', { signal })).data,
})

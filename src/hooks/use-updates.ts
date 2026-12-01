import { useQuery } from '@tanstack/react-query'
import { api, type ContentSection, unwrap } from '@/lib/api/client'

/** Latest releases for listings, via POST /v1/updates. */
export function useLatestReleases(
	items: { section: ContentSection; id: string; version?: string }[],
) {
	const query = items.slice(0, 100)
	return useQuery({
		queryKey: ['updates', query],
		enabled: query.length > 0,
		queryFn: async () =>
			unwrap(await api.POST('/v1/updates', { body: { items: query } }))
				.data,
	})
}

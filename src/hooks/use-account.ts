import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { getViewer, onAccountChanged } from '@/lib/account'
import { isTauri } from '@/lib/native'

export const viewerQueryKey = ['viewer'] as const
export const libraryQueryKey = ['library'] as const
export const savedQueryKey = ['saved'] as const
export const friendsQueryKey = ['friends'] as const
export const friendRequestsQueryKey = ['friend-requests'] as const

/** The signed-in user, or null. Refreshes when Rust reports a sign-in or sign-out. */
export function useViewer() {
	const queryClient = useQueryClient()

	useEffect(() => {
		if (!isTauri()) {
			return
		}
		const unlisten = onAccountChanged(() => {
			for (const queryKey of [
				viewerQueryKey,
				libraryQueryKey,
				savedQueryKey,
				friendsQueryKey,
				friendRequestsQueryKey,
			]) {
				queryClient.invalidateQueries({ queryKey })
			}
		})
		return () => {
			unlisten.then((stop) => stop())
		}
	}, [queryClient])

	return useQuery({
		queryKey: viewerQueryKey,
		queryFn: getViewer,
		staleTime: 5 * 60 * 1000,
	})
}

import { useQuery } from '@tanstack/react-query'
import { installedQueryKey } from '@/hooks/use-install'
import { isTauri, listInstalled } from '@/lib/native'

export function useInstalledPacks() {
	return useQuery({
		queryKey: installedQueryKey,
		queryFn: listInstalled,
		enabled: isTauri(),
		staleTime: 10_000,
	})
}

/** The version this app installed for a listing, or null. */
export function useInstalledVersion(id: string) {
	const { data } = useInstalledPacks()
	return data?.find((pack) => pack.source?.id === id)?.source?.version ?? null
}

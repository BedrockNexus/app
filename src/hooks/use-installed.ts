import { useQuery } from '@tanstack/react-query'
import { installedQueryKey } from '@/hooks/use-install'
import { useSelectedVersion } from '@/hooks/use-versions'
import { isTauri, listInstalled } from '@/lib/native'

/** Packs in a game version; the version picked next to Play by default. */
export function useInstalledPacks(versionId?: string | null) {
	const selected = useSelectedVersion()
	const id = versionId === undefined ? (selected?.id ?? null) : versionId
	return useQuery({
		queryKey: [...installedQueryKey, id],
		queryFn: () => listInstalled(id),
		enabled: isTauri(),
		staleTime: 10_000,
	})
}

/** The version of a listing this app installed in a game version (the one
 * picked next to Play by default). */
export function useInstalledVersion(id: string, versionId?: string | null) {
	const { data } = useInstalledPacks(versionId)
	return data?.find((pack) => pack.source?.id === id)?.source?.version ?? null
}

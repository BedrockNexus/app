import {
	useMutation,
	useQueries,
	useQuery,
	useQueryClient,
} from '@tanstack/react-query'
import { toast } from 'sonner'
import {
	clearInstallProgress,
	ensureInstallListening,
} from '@/hooks/use-install'
import {
	ensureListening,
	setSelectedVersion,
	showVersionError,
	useVersionProgress,
	useVersions,
	versionsQueryKey,
} from '@/hooks/use-versions'
import { isMissing } from '@/lib/api/client'
import { modReleasesQuery } from '@/lib/api/queries'
import {
	createModded,
	getLoaders,
	type InstalledMod,
	installMod,
	isModded,
	type LoaderRelease,
	listMods,
	type ModdedVersionInfo,
	type ModRelease,
	modRequest,
	newerThan,
	releaseFor,
	repairModded,
	updateModded,
} from '@/lib/modded'
import { isTauri } from '@/lib/native'

export const modsQueryKey = (id: string) => ['mods', 'installed', id] as const

/** LeviLamina releases to make a modded version from, newest first. */
export function useLoaders(enabled = true) {
	return useQuery({
		queryKey: ['modded', 'loaders'],
		queryFn: () => getLoaders(),
		enabled: enabled && isTauri(),
		staleTime: 30 * 60 * 1000,
		retry: false,
	})
}

export function useModdedVersions() {
	const versions = useVersions()
	return (versions.data?.versions ?? []).filter(isModded)
}

/** Progress of modded versions being made: not in the list yet. */
export function useModdedInProgress() {
	const versions = useVersions()
	return useVersionProgress().filter(
		(item) =>
			item.id.startsWith('modded-') &&
			!versions.data?.versions.some((version) => version.id === item.id),
	)
}

export function useInstalledMods(id: string | null) {
	return useQuery({
		queryKey: modsQueryKey(id ?? ''),
		queryFn: () => listMods(id as string),
		enabled: id !== null && isTauri(),
	})
}

export function useCreateModded() {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: async (input: {
			name: string
			loaderVersion: string
			copyFrom: string | null
		}) => {
			ensureListening()
			return createModded(input.name, input.loaderVersion, input.copyFrom)
		},
		onSuccess: (id, { name }) => {
			setSelectedVersion(id)
			toast.success(`${name} is ready`, {
				description: 'It’s picked next to Play. Add mods to it next.',
			})
		},
		onError: (error, { name }) => {
			if (String(error) === 'Cancelled.') return
			showVersionError(error, `Couldn’t make ${name}`)
		},
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: versionsQueryKey }),
	})
}

export function useRepairModded() {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: async (version: ModdedVersionInfo) => {
			ensureListening()
			return repairModded(version.id)
		},
		onSuccess: (_, version) =>
			toast.success(`Repaired ${version.modded.name}`),
		onError: (error, version) =>
			showVersionError(error, `Couldn’t repair ${version.modded.name}`),
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: versionsQueryKey }),
	})
}

/** Runs a change to a modded version's mods, then toasts how it went. */
export function useModAction(id: string) {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: ({
			run,
		}: {
			run: () => Promise<unknown>
			done: string | null
			failed: string
		}) => run(),
		onSuccess: (_, { done }) => {
			if (done) toast.success(done)
		},
		onError: (error, { failed }) => showVersionError(error, failed),
		onSettled: () => {
			queryClient.invalidateQueries({ queryKey: modsQueryKey(id) })
			queryClient.invalidateQueries({ queryKey: versionsQueryKey })
		},
	})
}

export function useInstallMod() {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: async ({
			target,
			id,
			release,
		}: {
			target: ModdedVersionInfo
			id: string
			name: string
			release: ModRelease
		}) => {
			const request = modRequest(id, release)
			if (!request) throw new Error('This version has no game build.')
			ensureInstallListening()
			return installMod(target.id, request)
		},
		onSuccess: async (folder, { target, name, release }) => {
			const mods = await queryClient
				.fetchQuery({
					queryKey: modsQueryKey(target.id),
					queryFn: () => listMods(target.id),
					staleTime: 0,
				})
				.catch(() => [])
			const missing =
				mods.find((item) => item.folder === folder)?.missing ?? []
			toast.success(`Installed ${name} ${release.version}`, {
				description: missing.length
					? `It also needs ${missing.join(', ')}. Find and install ${missing.length === 1 ? 'it' : 'them'} too.`
					: `It loads the next time you play ${target.modded.name}.`,
			})
			queryClient.invalidateQueries({ queryKey: versionsQueryKey })
		},
		onError: (error, { id, name }) => {
			clearInstallProgress(id)
			showVersionError(error, `Couldn’t install ${name}`)
		},
	})
}

// --- Updates -----------------------------------------------------------------

/** Releases of every mod here that came from BedrockNexus. */
function useModReleases(mods: InstalledMod[] | undefined) {
	const ids = [
		...new Set(
			(mods ?? []).flatMap((item) =>
				item.source ? [item.source.id] : [],
			),
		),
	]
	return useQueries({
		queries: ids.map((id) => modReleasesQuery(id)),
		combine: (results) => ({
			// Offline isn't "no release for that game".
			pending: results.some(
				(result) => !result.data && !isMissing(result.error),
			),
			releases: new Map(
				ids.map((id, index) => [id, results[index]?.data]),
			),
		}),
	})
}

export interface ModUpdate {
	mod: InstalledMod
	release: ModRelease
}

export interface LoaderUpdate {
	release: LoaderRelease
	/** Same game build: only LeviLamina changes. */
	sameGame: boolean
	/** Mod versions to move to along with it. */
	mods: ModUpdate[]
	/** Mods with nothing for that game version yet, so it waits for them. */
	waiting: string[]
	/** Mods added from a file: nobody can tell if they'll work. */
	unknown: string[]
}

/**
 * What a modded version can update to: newer mods for the game version it
 * has, and a newer LeviLamina, which moves the game and the mods with it.
 */
export function useModdedUpdates(
	version: ModdedVersionInfo,
	mods: InstalledMod[] | undefined,
) {
	const loaders = useLoaders()
	const { releases, pending } = useModReleases(mods)
	const bySource = (mod: InstalledMod, game: { version: string }) => {
		const release = mod.source
			? releaseFor(releases.get(mod.source.id), game)
			: null
		return release && release.version !== mod.source?.version
			? release
			: null
	}
	const updates: ModUpdate[] = (mods ?? []).flatMap((mod) => {
		const release = bySource(mod, version)
		return release ? [{ mod, release }] : []
	})

	const newest = loaders.data?.find((item) =>
		newerThan(item.version, version.modded.loaderVersion),
	)
	let loader: LoaderUpdate | null = null
	if (newest && mods && !pending) {
		const game = { version: newest.gameVersion }
		const sameGame = newest.packageVersion === version.packageVersion
		const on = mods.filter((mod) => mod.enabled)
		loader = {
			release: newest,
			sameGame,
			mods: sameGame
				? []
				: mods.flatMap((mod) => {
						const release = bySource(mod, game)
						return release ? [{ mod, release }] : []
					}),
			waiting: sameGame
				? []
				: on
						.filter(
							(mod) =>
								mod.source &&
								!releaseFor(releases.get(mod.source.id), game),
						)
						.map((mod) => mod.name),
			unknown: sameGame
				? []
				: on.filter((mod) => !mod.source).map((mod) => mod.name),
		}
	}
	return { updates, loader }
}

export function useUpdateModded() {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: async ({
			version,
			update,
		}: {
			version: ModdedVersionInfo
			update: LoaderUpdate
		}) => {
			ensureListening()
			return updateModded(
				version.id,
				update.release.version,
				update.mods.flatMap(({ mod, release }) => {
					const request = mod.source
						? modRequest(mod.source.id, release)
						: null
					return request ? [request] : []
				}),
			)
		},
		onSuccess: (_, { version, update }) =>
			toast.success(
				`${version.modded.name} is on LeviLamina ${update.release.version}`,
				{
					description: update.sameGame
						? undefined
						: `It plays Minecraft ${update.release.gameVersion} now. Your worlds and mods moved over.`,
				},
			),
		onError: (error, { version, update }) => {
			for (const { mod } of update.mods) {
				if (mod.source) clearInstallProgress(mod.source.id)
			}
			showVersionError(error, `Couldn’t update ${version.modded.name}`)
		},
		onSettled: (_, __, { version }) => {
			queryClient.invalidateQueries({
				queryKey: modsQueryKey(version.id),
			})
			queryClient.invalidateQueries({ queryKey: versionsQueryKey })
		},
	})
}

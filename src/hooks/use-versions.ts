import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { joinServer } from '@/lib/account'
import { isTauri } from '@/lib/native'
import { rememberServer } from '@/lib/recent'
import {
	type Edition,
	getAvailableVersions,
	getInstalling,
	getVersions,
	installVersion,
	joinInVersion,
	launchVersion,
	onGameStopped,
	onVersionProgress,
	sameVersion,
	type VersionInfo,
	type VersionProgress,
	versionLabel,
} from '@/lib/versions'

export const versionsQueryKey = ['versions'] as const
export const availableVersionsQueryKey = ['versions', 'available'] as const

export function useVersions() {
	const queryClient = useQueryClient()
	useEffect(() => {
		if (!isTauri()) return
		const stop = onGameStopped(() =>
			queryClient.invalidateQueries({ queryKey: versionsQueryKey }),
		)
		return () => {
			stop.then((unlisten) => unlisten())
		}
	}, [queryClient])
	return useQuery({
		queryKey: versionsQueryKey,
		queryFn: getVersions,
		enabled: isTauri(),
		refetchInterval: 15_000,
	})
}

export function useAvailableVersions(enabled = true) {
	return useQuery({
		queryKey: availableVersionsQueryKey,
		queryFn: () => getAvailableVersions(),
		enabled: enabled && isTauri(),
		staleTime: 30 * 60 * 1000,
	})
}

// --- Install progress, fed by the Rust `version-progress` event ---------------

const progress = new Map<string, VersionProgress>()
const listeners = new Set<() => void>()
let snapshot: VersionProgress[] = []

function emit() {
	snapshot = [...progress.values()]
	for (const listener of listeners) listener()
}

let listening = false
export function ensureListening() {
	if (listening || !isTauri()) return
	listening = true
	onVersionProgress((event) => {
		if (event.stage === 'done' || event.stage === 'error') {
			progress.delete(event.id)
		} else {
			progress.set(event.id, event)
		}
		emit()
	})
	// After a reload, show installs that were already running.
	getInstalling().then((ids) => {
		for (const id of ids) {
			if (!progress.has(id)) {
				progress.set(id, {
					id,
					stage: 'downloading',
					received: 0,
					total: null,
					detail: null,
				})
			}
		}
		emit()
	})
}

function subscribe(listener: () => void) {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

export function useVersionProgress() {
	useEffect(ensureListening, [])
	return useSyncExternalStore(subscribe, () => snapshot)
}

export function useInstallVersion() {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: async (version: { id: string; label: string }) => {
			ensureListening()
			return installVersion(version.id)
		},
		onSuccess: (_, version) => {
			toast.success(`${version.label} is installed`, {
				description:
					'It has its own worlds and packs. Pick it next to Play.',
			})
		},
		onError: (error, version) => {
			if (String(error) === 'Cancelled.') return
			showVersionError(error, `Couldn’t install ${version.label}`)
		},
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: versionsQueryKey }),
	})
}

/** Runs a version or setup change, then toasts how it went. */
export function useVersionAction() {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: async ({
			run,
		}: {
			run: () => Promise<unknown>
			done: (result: unknown) => string
			failed: string
		}) => run(),
		onSuccess: (result, { done }) => toast.success(done(result)),
		onError: (error, { failed }) => showVersionError(error, failed),
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: versionsQueryKey }),
	})
}

/** Toasts a version error from Rust, which arrives as a plain string. */
export function showVersionError(error: unknown, title: string) {
	const message = error instanceof Error ? error.message : String(error)
	toast.error(title, { description: message })
}

// --- The version Play uses ---------------------------------------------------

const SELECTED_KEY = 'bedrocknexus.selectedVersion'
const selectedListeners = new Set<() => void>()

function readSelected() {
	try {
		return localStorage.getItem(SELECTED_KEY)
	} catch {
		return null
	}
}

export function setSelectedVersion(id: string) {
	try {
		localStorage.setItem(SELECTED_KEY, id)
	} catch {
		// Private storage: the choice lasts until the app closes.
	}
	memorySelected = id
	for (const listener of selectedListeners) listener()
}

let memorySelected: string | null = null

/** The id picked next to Play, if any. */
export function getSelectedVersionId() {
	return memorySelected ?? readSelected()
}

/** The version picked next to Play, or the default one. */
export function useSelectedVersion(): VersionInfo | null {
	const versions = useVersions()
	const id = useSyncExternalStore(
		(listener) => {
			selectedListeners.add(listener)
			return () => selectedListeners.delete(listener)
		},
		() => memorySelected ?? readSelected(),
	)
	const list = versions.data?.versions ?? []
	return (
		list.find((version) => version.id === id) ??
		list.find((version) => version.isDefault) ??
		list[0] ??
		null
	)
}

export function usePlay() {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: (version: VersionInfo & { safeMode?: boolean }) =>
			launchVersion(version.id, version.safeMode),
		onSuccess: (_, version) => {
			toast.success(
				`Starting ${versionLabel(version)}${version.safeMode ? ' without mods' : ''}`,
			)
		},
		onError: (error, version) =>
			showVersionError(error, `Couldn’t start ${versionLabel(version)}`),
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: versionsQueryKey }),
	})
}

export interface JoinTarget {
	id: string
	name: string
	address: { host: string; port: number }
}

/**
 * Joins a server in the right version: the friend's, when they share it,
 * otherwise the one picked next to Play.
 */
export function useJoin() {
	const versions = useVersions()
	const selected = useSelectedVersion()
	const navigate = useNavigate()
	const queryClient = useQueryClient()

	const versionFor = useCallback(
		(game: { edition: Edition; version: string } | null | undefined) => {
			if (!game) return selected
			const list = versions.data?.versions ?? []
			return (
				(sameVersion(selected, game) ? selected : null) ??
				list.find((version) => sameVersion(version, game)) ??
				null
			)
		},
		[selected, versions.data],
	)

	const join = useMutation({
		mutationFn: async ({
			server,
			game,
		}: {
			server: JoinTarget
			game?: { edition: Edition; version: string } | null
		}) => {
			const running = versions.data?.running
			// Already in the game, in the right version: just connect.
			if (
				!isTauri() ||
				(running && (!game || sameVersion(running, game)))
			) {
				return joinServer(server)
			}
			const version = versionFor(game)
			if (!version) {
				if (game) {
					throw new MissingVersion(game)
				}
				return joinServer(server)
			}
			return joinInVersion(version.id, server)
		},
		onSuccess: (_, { server }) => {
			rememberServer(server)
			toast.success(`Joining ${server.name}`)
		},
		onError: (error, { server }) => {
			if (error instanceof MissingVersion) {
				toast.error(
					`${server.name} needs ${versionLabel(error.game)}`,
					{
						description: 'Install it from Versions, then join.',
						action: {
							label: 'Versions',
							onClick: () =>
								navigate({
									to: '/versions',
									search: { tab: 'more' },
								}),
						},
					},
				)
				return
			}
			showVersionError(error, `Couldn’t join ${server.name}`)
		},
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: versionsQueryKey }),
	})

	/** "Join" when no switch is needed, else "Switch & join". */
	const labelFor = (
		game: { edition: Edition; version: string } | null | undefined,
	) =>
		!game || sameVersion(versions.data?.running ?? selected, game)
			? 'Join'
			: 'Switch & join'

	return { join, labelFor }
}

class MissingVersion extends Error {
	constructor(public game: { edition: Edition; version: string }) {
		super(`Needs ${versionLabel(game)}`)
	}
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { isTauri } from '@/lib/native'
import {
	downloadVersionUpdate,
	getVersionUpdates,
	updateVersion,
	type VersionUpdate,
	versionLabel,
} from '@/lib/versions'
import {
	ensureListening,
	getSelectedVersionId,
	setSelectedVersion,
	showVersionError,
	useVersionProgress,
	useVersions,
	versionsQueryKey,
} from './use-versions'

export const versionUpdatesQueryKey = ['versions', 'updates'] as const

/** Newer game versions for the installed ones that follow the newest. */
export function useVersionUpdates() {
	const versions = useVersions()
	return useQuery({
		// Installing or removing a version changes what's behind.
		queryKey: [
			...versionUpdatesQueryKey,
			versions.data?.versions.map((version) => version.id).join(','),
		],
		queryFn: getVersionUpdates,
		enabled: isTauri() && Boolean(versions.data),
		staleTime: 30 * 60 * 1000,
		refetchInterval: 60 * 60 * 1000,
	})
}

/** The update for a version or one of its setups, if there is one. */
export function useUpdateFor(baseId: string) {
	return useVersionUpdates().data?.find((update) => update.fromId === baseId)
}

export function useUpdateVersion() {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: ({
			update,
			keepOld,
		}: {
			update: VersionUpdate
			keepOld: boolean
		}) => {
			ensureListening()
			return updateVersion(update.fromId, keepOld)
		},
		onSuccess: (newId, { update }) => {
			// Keep the version picked next to Play on the same setup.
			const selected = getSelectedVersionId()
			if (selected && selected.split(':')[0] === update.fromId) {
				const setup = selected.split(':')[1]
				setSelectedVersion(setup ? `${newId}:${setup}` : newId)
			}
			toast.success(
				`Updated to ${versionLabel({ edition: update.edition, version: update.toVersion })}`,
				{ description: 'Your worlds and setups moved over with it.' },
			)
		},
		onError: (error, { update }) => {
			if (String(error) === 'Cancelled.') return
			showVersionError(
				error,
				`Couldn’t update to ${versionLabel({ edition: update.edition, version: update.toVersion })}`,
			)
		},
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: versionsQueryKey }),
	})
}

/**
 * With "Download game updates automatically" on, fetches each update in the
 * background, one at a time, so updating later only installs it.
 */
export function useAutoDownloadUpdates() {
	const versions = useVersions()
	const updates = useVersionUpdates()
	const progress = useVersionProgress()
	const queryClient = useQueryClient()
	const tried = useRef(new Set<string>())
	const busy = progress.length > 0
	const next = updates.data?.find(
		(update) => !update.downloaded && !tried.current.has(update.toId),
	)
	const on = versions.data?.autoDownload ?? false

	useEffect(() => {
		if (!on || busy || !next) return
		tried.current.add(next.toId)
		ensureListening()
		downloadVersionUpdate(next.toId)
			.catch(() => {
				// Tried again next time the app opens.
			})
			.finally(() =>
				queryClient.invalidateQueries({
					queryKey: versionUpdatesQueryKey,
				}),
			)
	}, [on, busy, next, queryClient])
}

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { openAddToWorld } from '@/components/content/content-dialogs'
import { useSelectedVersion } from '@/hooks/use-versions'
import {
	type InstallProgress,
	type InstallRequest,
	installRelease,
	isTauri,
	onInstallProgress,
} from '@/lib/native'

// Progress per listing id, fed by the Rust `install-progress` event.
const progress = new Map<string, InstallProgress>()
const listeners = new Set<() => void>()

function emit() {
	for (const listener of listeners) {
		listener()
	}
}

function subscribe(listener: () => void) {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

let listening = false
export function ensureInstallListening() {
	if (listening || !isTauri()) {
		return
	}
	listening = true
	onInstallProgress((event) => {
		if (event.stage === 'done') {
			progress.delete(event.id)
		} else {
			progress.set(event.id, event)
		}
		emit()
	})
}

/** Forgets a download that failed, so its button works again. */
export function clearInstallProgress(id: string) {
	if (progress.delete(id)) emit()
}

export function useInstallProgress(id: string) {
	useEffect(ensureInstallListening, [])
	return useSyncExternalStore(subscribe, () => progress.get(id) ?? null)
}

export const installedQueryKey = ['installed'] as const

/** Installs into a game version; the one picked next to Play by default. */
export function useInstall(versionId?: string | null) {
	const queryClient = useQueryClient()
	const selected = useSelectedVersion()
	const target = versionId === undefined ? (selected?.id ?? null) : versionId
	return useMutation({
		mutationFn: async (request: InstallRequest) => {
			if (!isTauri()) {
				throw new Error('Installing works in the desktop app.')
			}
			ensureInstallListening()
			return installRelease(request, target)
		},
		onSuccess: (result, request) => {
			const forWorlds = result.packs.filter(
				(pack) => pack.kind !== 'skin',
			)
			const onlyResource = forWorlds.every(
				(pack) => pack.kind === 'resource',
			)
			toast.success(`Installed ${request.name} ${request.version}`, {
				description: result.worlds
					? `${result.worlds} world${result.worlds === 1 ? ' now uses' : 's now use'} this version.`
					: forWorlds.length
						? onlyResource
							? 'Use it in every world, or only in some.'
							: 'Add-ons work in the worlds they’re turned on in.'
						: undefined,
				action:
					target && forWorlds.length
						? {
								label: onlyResource
									? 'Choose worlds'
									: 'Add to a world',
								onClick: () =>
									openAddToWorld(target, forWorlds),
							}
						: undefined,
			})
			queryClient.invalidateQueries({ queryKey: installedQueryKey })
		},
		onError: (error, request) => {
			clearInstallProgress(request.id)
			toast.error(`Could not install ${request.name}`, {
				description: String(
					error instanceof Error ? error.message : error,
				),
			})
		},
	})
}

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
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
function ensureListening() {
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

export function useInstallProgress(id: string) {
	useEffect(ensureListening, [])
	return useSyncExternalStore(subscribe, () => progress.get(id) ?? null)
}

export const installedQueryKey = ['installed'] as const

export function useInstall() {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: async (request: InstallRequest) => {
			if (!isTauri()) {
				throw new Error('Installing works in the desktop app.')
			}
			ensureListening()
			return installRelease(request)
		},
		onSuccess: (result, request) => {
			const kinds = new Set(result.packs.map((pack) => pack.kind))
			const where = [
				kinds.has('behavior') ? 'behavior packs' : null,
				kinds.has('resource') ? 'resource packs' : null,
				kinds.has('skin') ? 'skin packs' : null,
			]
				.filter(Boolean)
				.join(' and ')
			toast.success(`Installed ${request.name} ${request.version}`, {
				description: `Turn it on in a world's ${where || 'pack'} settings in Minecraft.`,
			})
			queryClient.invalidateQueries({ queryKey: installedQueryKey })
		},
		onError: (error, request) => {
			progress.delete(request.id)
			emit()
			toast.error(`Could not install ${request.name}`, {
				description: String(
					error instanceof Error ? error.message : error,
				),
			})
		},
	})
}

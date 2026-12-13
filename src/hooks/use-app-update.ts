import { useMutation, useQuery } from '@tanstack/react-query'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { toast } from 'sonner'
import { useVersionProgress } from '@/hooks/use-versions'
import { isTauri } from '@/lib/native'

const SIX_HOURS = 6 * 60 * 60 * 1000

/**
 * A newer BedrockNexus, downloaded and checked against our signing key.
 * Installing closes the app, so that waits for a click.
 */
export function useAppUpdate() {
	const query = useQuery({
		queryKey: ['app-update'],
		queryFn: async () => {
			const update = await check()
			if (update) await update.download()
			return update
		},
		enabled: isTauri() && !import.meta.env.DEV,
		refetchInterval: (state) => (state.state.data ? false : SIX_HOURS),
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: Number.POSITIVE_INFINITY,
		retry: false,
		// It holds a handle to the download, so it must stay the same object.
		structuralSharing: false,
	})
	const install = useMutation({
		mutationFn: (update: Update) => update.install(),
		onError: (error) =>
			toast.error('Couldn’t update BedrockNexus', {
				description: String(error),
			}),
	})
	return {
		update: query.data ?? null,
		check: query,
		install,
		/** Restarting now would cut off a game version being installed. */
		busy: useVersionProgress().length > 0,
	}
}

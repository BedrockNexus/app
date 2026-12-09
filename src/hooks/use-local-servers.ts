import {
	type QueryClient,
	useMutation,
	useQuery,
	useQueryClient,
} from '@tanstack/react-query'
import { invoke } from '@tauri-apps/api/core'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { showVersionError } from '@/hooks/use-versions'
import { isTauri } from '@/lib/native'
import {
	type ConsoleLine,
	listServers,
	onServerLog,
	onServerStatus,
	serverConsole,
} from '@/lib/servers'

export const localServersQueryKey = ['local-servers'] as const
const consoleKey = (id: string) => ['server-console', id] as const

let listening = false

/** One listener for the whole app: status changes and console lines. */
function ensureListening(queryClient: QueryClient) {
	if (listening || !isTauri()) return
	listening = true
	onServerStatus(() => {
		queryClient.invalidateQueries({ queryKey: localServersQueryKey })
	})
	onServerLog(({ id, line }) => {
		queryClient.setQueryData<ConsoleLine[]>(consoleKey(id), (old) =>
			old ? [...old.slice(-1999), line] : old,
		)
	})
}

export function useLocalServers() {
	const queryClient = useQueryClient()
	useEffect(() => ensureListening(queryClient), [queryClient])
	return useQuery({
		queryKey: localServersQueryKey,
		queryFn: listServers,
		enabled: isTauri(),
		refetchInterval: 30_000,
	})
}

/** A server's console, kept up to date as lines arrive. */
export function useServerConsole(id: string) {
	const queryClient = useQueryClient()
	useEffect(() => ensureListening(queryClient), [queryClient])
	return useQuery({
		queryKey: consoleKey(id),
		queryFn: () => serverConsole(id),
		enabled: isTauri(),
		staleTime: Number.POSITIVE_INFINITY,
	})
}

export function useLocalIp() {
	return useQuery({
		queryKey: ['local-ip'],
		queryFn: () => invoke<string | null>('local_ip'),
		enabled: isTauri(),
		staleTime: 5 * 60 * 1000,
	})
}

/** Runs a server change, then toasts how it went. */
export function useServerAction() {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: ({
			run,
		}: {
			run: () => Promise<unknown>
			done?: (result: unknown) => string
			failed: string
		}) => run(),
		onSuccess: (result, { done }) => {
			if (done) toast.success(done(result))
		},
		onError: (error, { failed }) => showVersionError(error, failed),
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: localServersQueryKey }),
	})
}

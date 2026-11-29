import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { viewerQueryKey } from '@/hooks/use-account'
import {
	cancelSignIn,
	onSignIn,
	refreshPresence,
	type SignInStart,
	startSignIn,
} from '@/lib/account'
import { openExternal } from '@/lib/open'

type State =
	| { kind: 'starting' }
	| { kind: 'waiting'; start: SignInStart }
	| { kind: 'failed'; message: string }

const FAILURES = {
	denied: 'The sign-in was cancelled on BedrockNexus.',
	expired: 'The code expired before it was approved.',
	error: 'Something went wrong while signing in.',
} as const

/**
 * Shows the code to approve on bedrocknexus.com/device while Rust polls for
 * the result. Rust opens the browser itself when the code is created.
 */
export function SignInDialog({
	open,
	onOpenChange,
}: {
	open: boolean
	onOpenChange: (open: boolean) => void
}) {
	const queryClient = useQueryClient()
	const [state, setState] = useState<State>({ kind: 'starting' })
	const attempt = useRef(0)

	const begin = async () => {
		const current = ++attempt.current
		setState({ kind: 'starting' })
		try {
			const start = await startSignIn()
			if (current === attempt.current) {
				setState({ kind: 'waiting', start })
			}
		} catch (error) {
			if (current === attempt.current) {
				setState({
					kind: 'failed',
					message: `Couldn't reach BedrockNexus. ${String(error)}`,
				})
			}
		}
	}

	// biome-ignore lint/correctness/useExhaustiveDependencies: start once per opening
	useEffect(() => {
		if (!open) {
			return
		}
		begin()
		const unlisten = onSignIn((event) => {
			if (event.status === 'approved') {
				queryClient.invalidateQueries({ queryKey: viewerQueryKey })
				refreshPresence()
				toast.success('Signed in to BedrockNexus')
				onOpenChange(false)
				return
			}
			setState({
				kind: 'failed',
				message: event.message ?? FAILURES[event.status],
			})
		})
		return () => {
			attempt.current++
			unlisten.then((stop) => stop())
			cancelSignIn()
		}
	}, [open])

	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle>Sign in to BedrockNexus</DialogTitle>
					<DialogDescription>
						Approve this code in your browser to sync your library.
					</DialogDescription>
				</DialogHeader>

				{state.kind === 'starting' ? (
					<div className="flex justify-center py-8">
						<Spinner className="size-6" />
					</div>
				) : state.kind === 'failed' ? (
					<div className="flex flex-col gap-4">
						<p className="text-destructive text-sm" role="alert">
							{state.message}
						</p>
						<Button onClick={begin}>Try again</Button>
					</div>
				) : (
					<div className="flex flex-col gap-4">
						<p
							className="rounded-md border bg-surface-sunken py-5 text-center font-mono font-semibold text-4xl tracking-[0.2em]"
							data-selectable
						>
							{state.start.userCode}
						</p>
						<p className="flex items-center justify-center gap-2 text-muted-foreground text-sm">
							<Spinner />
							Waiting for you to approve it at{' '}
							{state.start.verificationUri.replace(
								/^https?:\/\//,
								'',
							)}
						</p>
						<Button
							onClick={() =>
								openExternal(
									state.start.verificationUriComplete,
								)
							}
							variant="outline"
						>
							Open the browser again
						</Button>
					</div>
				)}
			</DialogContent>
		</Dialog>
	)
}

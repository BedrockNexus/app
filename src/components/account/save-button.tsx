import { Bookmark02Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from '@/components/ui/tooltip'
import { libraryQueryKey, savedQueryKey, useViewer } from '@/hooks/use-account'
import { getSaved, setSaved } from '@/lib/account'
import { isTauri } from '@/lib/native'
import { cn } from '@/lib/utils'
import { SignInDialog } from './sign-in-dialog'

/** Adds the listing to (or removes it from) the signed-in user's library. */
export function SaveButton({
	section,
	id,
	name,
}: {
	section: 'addons' | 'resource-packs' | 'servers'
	id: string
	name: string
}) {
	const queryClient = useQueryClient()
	const viewer = useViewer()
	const [signingIn, setSigningIn] = useState(false)
	const signedIn = Boolean(viewer.data)

	const saved = useQuery({
		queryKey: [...savedQueryKey, section, id],
		queryFn: () => getSaved(section, id),
		enabled: signedIn,
	})

	const toggle = useMutation({
		mutationFn: (next: boolean) => setSaved(section, id, next),
		onSuccess: (next) => {
			queryClient.setQueryData([...savedQueryKey, section, id], next)
			queryClient.invalidateQueries({ queryKey: libraryQueryKey })
			toast.success(
				next ? `Saved ${name} to your library` : `Removed ${name}`,
			)
		},
		onError: (error) =>
			toast.error('Could not update your library', {
				description: error.message,
			}),
	})

	if (!isTauri()) {
		return null
	}

	const isSaved = saved.data === true
	const label = isSaved ? 'Remove from library' : 'Save to library'

	return (
		<>
			<Tooltip>
				<TooltipTrigger
					render={
						<Button
							aria-label={label}
							aria-pressed={isSaved}
							disabled={
								toggle.isPending ||
								(signedIn && saved.isPending)
							}
							onClick={() =>
								signedIn
									? toggle.mutate(!isSaved)
									: setSigningIn(true)
							}
							size="icon-xl"
							variant="outline"
						/>
					}
				>
					<HugeiconsIcon
						className={cn(isSaved && 'fill-current text-primary')}
						icon={Bookmark02Icon}
					/>
				</TooltipTrigger>
				<TooltipContent>
					{signedIn ? label : 'Sign in to save'}
				</TooltipContent>
			</Tooltip>
			<SignInDialog onOpenChange={setSigningIn} open={signingIn} />
		</>
	)
}

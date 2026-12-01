import {
	ArrowRight01Icon,
	Login03Icon,
	Logout03Icon,
	Settings02Icon,
	UserCircleIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { ProjectIcon } from '@/components/project-card'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useViewer, viewerQueryKey } from '@/hooks/use-account'
import { signOut } from '@/lib/account'
import { isTauri } from '@/lib/native'
import { openExternal } from '@/lib/open'
import { SignInDialog } from './sign-in-dialog'

const CARD_CLASS =
	'flex w-full items-center gap-2.5 rounded-lg border bg-card p-2.5 text-left transition-colors hover:border-input'

/** Sidebar account card: sign in, or who is signed in with a menu. */
export function AccountButton() {
	const viewer = useViewer()
	const queryClient = useQueryClient()
	const navigate = useNavigate()
	const [signingIn, setSigningIn] = useState(false)

	if (isTauri() && viewer.isPending) {
		return <Skeleton className="h-[58px] rounded-lg" />
	}

	if (!viewer.data) {
		return (
			<div className="flex flex-col gap-1">
				<button
					className={CARD_CLASS}
					disabled={!isTauri()}
					onClick={() => setSigningIn(true)}
					type="button"
				>
					<span className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
						<HugeiconsIcon className="size-5" icon={Login03Icon} />
					</span>
					<span className="flex min-w-0 flex-col">
						<span className="font-semibold">Sign in</span>
						<span className="text-muted-foreground text-xs">
							Friends, library and more
						</span>
					</span>
				</button>
				<button
					className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-muted-foreground text-xs hover:text-foreground"
					onClick={() => navigate({ to: '/settings' })}
					type="button"
				>
					<HugeiconsIcon className="size-4" icon={Settings02Icon} />
					Settings
				</button>
				<SignInDialog onOpenChange={setSigningIn} open={signingIn} />
			</div>
		)
	}

	const user = viewer.data
	return (
		<DropdownMenu>
			<DropdownMenuTrigger className={CARD_CLASS}>
				<span className="relative shrink-0">
					<ProjectIcon
						className="size-9 rounded-full text-sm"
						name={user.name}
						src={user.imageUrl}
					/>
					<span className="absolute right-0 bottom-0 size-[11px] rounded-full border-2 border-card bg-online" />
				</span>
				<span className="flex min-w-0 flex-col">
					<span className="truncate font-semibold">{user.name}</span>
					<span className="text-muted-foreground text-xs">
						Account &amp; settings
					</span>
				</span>
				<HugeiconsIcon
					className="ml-auto size-4 text-muted-foreground"
					icon={ArrowRight01Icon}
				/>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-56" side="top">
				<DropdownMenuGroup>
					<DropdownMenuLabel>
						Signed in as{' '}
						{user.username ? `@${user.username}` : user.name}
					</DropdownMenuLabel>
				</DropdownMenuGroup>
				<DropdownMenuSeparator />
				{user.url ? (
					<DropdownMenuItem
						onClick={() => openExternal(user.url as string)}
					>
						<HugeiconsIcon icon={UserCircleIcon} />
						Your profile
					</DropdownMenuItem>
				) : null}
				<DropdownMenuItem onClick={() => navigate({ to: '/settings' })}>
					<HugeiconsIcon icon={Settings02Icon} />
					Settings
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuItem
					onClick={async () => {
						await signOut()
						queryClient.setQueryData(viewerQueryKey, null)
						toast.success('Signed out')
					}}
				>
					<HugeiconsIcon icon={Logout03Icon} />
					Sign out
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	)
}

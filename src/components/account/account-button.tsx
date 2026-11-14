import {
	Login03Icon,
	Logout03Icon,
	UserCircleIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'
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

const ROW_CLASS =
	'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left font-display font-semibold text-[15px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground'

/** Sidebar account row: "Sign in", or who is signed in with a menu. */
export function AccountButton() {
	const viewer = useViewer()
	const queryClient = useQueryClient()
	const [signingIn, setSigningIn] = useState(false)

	if (!isTauri()) {
		return null
	}
	if (viewer.isPending) {
		return <Skeleton className="mx-3 h-9" />
	}

	if (!viewer.data) {
		return (
			<>
				<button
					className={ROW_CLASS}
					onClick={() => setSigningIn(true)}
					type="button"
				>
					<HugeiconsIcon
						className="size-5"
						icon={Login03Icon}
						strokeWidth={2}
					/>
					Sign in
				</button>
				<SignInDialog onOpenChange={setSigningIn} open={signingIn} />
			</>
		)
	}

	const user = viewer.data
	return (
		<DropdownMenu>
			<DropdownMenuTrigger className={ROW_CLASS}>
				{user.imageUrl ? (
					<img
						alt=""
						className="size-6 rounded-sm object-cover"
						draggable={false}
						src={user.imageUrl}
					/>
				) : (
					<HugeiconsIcon
						className="size-5"
						icon={UserCircleIcon}
						strokeWidth={2}
					/>
				)}
				<span className="truncate">{user.name}</span>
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

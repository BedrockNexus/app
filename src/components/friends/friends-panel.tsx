import {
	Cancel01Icon,
	Copy01Icon,
	LinkSquare02Icon,
	MoreHorizontalIcon,
	Tick02Icon,
	UserBlock01Icon,
	UserMultiple02Icon,
	UserRemove01Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
	createContext,
	type FormEvent,
	type ReactNode,
	useContext,
	useState,
} from 'react'
import { toast } from 'sonner'
import { SignInDialog } from '@/components/account/sign-in-dialog'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
	Sheet,
	SheetContent,
	SheetHeader,
	SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
	friendRequestsQueryKey,
	friendsQueryKey,
	useViewer,
} from '@/hooks/use-account'
import { useJoin } from '@/hooks/use-versions'
import {
	acceptFriendRequest,
	blockUser,
	cancelFriendRequest,
	declineFriendRequest,
	type Friend,
	type FriendUser,
	getFriendRequests,
	getFriendSettings,
	getFriends,
	removeFriend,
	sendFriendRequest,
	updateFriendSettings,
} from '@/lib/account'
import { formatRelative } from '@/lib/format'
import { openExternal } from '@/lib/open'
import { cn } from '@/lib/utils'
import { versionLabel } from '@/lib/versions'

export const friendSettingsQueryKey = ['friend-settings'] as const
export const blockedQueryKey = ['blocked'] as const

// --- Open state, shared by the top bar and the pages ---------------------------

const PanelContext = createContext<{
	open: boolean
	setOpen: (open: boolean) => void
}>({ open: false, setOpen: () => undefined })

export function FriendsPanelProvider({ children }: { children: ReactNode }) {
	const [open, setOpen] = useState(false)
	return (
		<PanelContext.Provider value={{ open, setOpen }}>
			{children}
			<FriendsPanel />
		</PanelContext.Provider>
	)
}

export const useFriendsPanel = () => useContext(PanelContext)

// --- Data -------------------------------------------------------------------

export function useFriendRequests(enabled: boolean) {
	return useQuery({
		queryKey: friendRequestsQueryKey,
		enabled,
		queryFn: getFriendRequests,
		refetchInterval: 60_000,
	})
}

export function useFriends(enabled: boolean) {
	return useQuery({
		queryKey: friendsQueryKey,
		enabled,
		queryFn: getFriends,
		refetchInterval: 30_000,
	})
}

export function useFriendAction() {
	const queryClient = useQueryClient()
	return useMutation({
		mutationFn: async ({
			action,
		}: {
			action: () => Promise<unknown>
			done: string
		}) => action(),
		onSuccess: (_, { done }) => {
			toast.success(done)
		},
		onError: (error) => {
			toast.error(error instanceof Error ? error.message : String(error))
		},
		onSettled: () => {
			for (const queryKey of [
				friendsQueryKey,
				friendRequestsQueryKey,
				blockedQueryKey,
			]) {
				queryClient.invalidateQueries({ queryKey })
			}
		},
	})
}

/** Playing first, then online, then everyone else. */
export function friendGroups(friends: Friend[]) {
	return {
		playing: friends.filter((friend) => friend.status.playing),
		online: friends.filter(
			(friend) => friend.status.online && !friend.status.playing,
		),
		offline: friends.filter((friend) => !friend.status.online),
	}
}

// --- Pieces -----------------------------------------------------------------

export function FriendAvatar({
	user,
	online,
	className,
}: {
	user: FriendUser
	online?: boolean
	className?: string
}) {
	return (
		<div className="relative shrink-0">
			<ProjectIcon
				className={cn(
					'size-10 rounded-full text-sm',
					online === false && 'opacity-60',
					className,
				)}
				name={user.displayName}
				src={user.imageUrl}
			/>
			{online === undefined ? null : (
				<span
					aria-hidden
					className={cn(
						'absolute right-0 bottom-0 size-3 rounded-full border-2 border-sidebar',
						online ? 'bg-online' : 'bg-offline',
					)}
				/>
			)}
		</div>
	)
}

export function friendStatusText(friend: Friend) {
	const { status } = friend
	if (status.playing) {
		const parts = [
			status.server?.name ?? 'Playing Minecraft',
			status.game ? versionLabel(status.game) : null,
		]
		return parts.filter(Boolean).join(' · ')
	}
	if (status.online) return 'In the app'
	return status.lastOnlineAt
		? `Last online ${formatRelative(status.lastOnlineAt)}`
		: `@${friend.user.username}`
}

/** Join, or Switch & join when the friend plays another version. */
export function FriendJoinButton({
	friend,
	size = 'sm',
}: {
	friend: Friend
	size?: 'sm' | 'default'
}) {
	const { join, labelFor } = useJoin()
	const server = friend.status.server
	if (!server) return null
	const label = labelFor(friend.status.game)
	return (
		<Button
			disabled={join.isPending}
			onClick={() => join.mutate({ server, game: friend.status.game })}
			size={size}
			variant={label === 'Join' ? 'default' : 'secondary'}
		>
			{label}
		</Button>
	)
}

function FriendMenu({
	friend,
	disabled,
	onAction,
}: {
	friend: Friend
	disabled: boolean
	onAction: (action: () => Promise<unknown>, done: string) => void
}) {
	const { user } = friend
	const server = friend.status.server
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button
						aria-label={`More for ${user.displayName}`}
						disabled={disabled}
						size="icon-sm"
						variant="ghost"
					/>
				}
			>
				<HugeiconsIcon icon={MoreHorizontalIcon} />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-52">
				<DropdownMenuItem onClick={() => openExternal(user.url)}>
					<HugeiconsIcon icon={LinkSquare02Icon} />
					View profile
				</DropdownMenuItem>
				{server ? (
					<DropdownMenuItem
						onClick={() => {
							const address =
								server.address.port === 19132
									? server.address.host
									: `${server.address.host}:${server.address.port}`
							navigator.clipboard
								.writeText(address)
								.then(() =>
									toast.success('Server address copied'),
								)
						}}
					>
						<HugeiconsIcon icon={Copy01Icon} />
						Copy server address
					</DropdownMenuItem>
				) : null}
				<DropdownMenuSeparator />
				<DropdownMenuItem
					onClick={() =>
						onAction(() => removeFriend(user.id), 'Friend removed')
					}
				>
					<HugeiconsIcon icon={UserRemove01Icon} />
					Remove friend
				</DropdownMenuItem>
				<DropdownMenuItem
					onClick={() =>
						onAction(() => blockUser(user.id), 'Blocked')
					}
					variant="destructive"
				>
					<HugeiconsIcon icon={UserBlock01Icon} />
					Block
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	)
}

function AddFriend() {
	const queryClient = useQueryClient()
	const [username, setUsername] = useState('')
	const send = useMutation({
		mutationFn: sendFriendRequest,
		onSuccess: (result) => {
			toast.success(
				result.status === 'sent'
					? `Friend request sent to ${result.user.displayName}`
					: `You and ${result.user.displayName} are friends`,
			)
			setUsername('')
			queryClient.invalidateQueries({ queryKey: friendsQueryKey })
			queryClient.invalidateQueries({ queryKey: friendRequestsQueryKey })
		},
		onError: (error) => toast.error(error.message),
	})
	const onSubmit = (event: FormEvent) => {
		event.preventDefault()
		if (username.trim()) send.mutate(username.trim())
	}
	return (
		<form className="flex gap-2 px-5 pb-4" onSubmit={onSubmit}>
			<Input
				aria-label="Add a friend by username"
				autoComplete="off"
				className="h-10"
				maxLength={64}
				onChange={(event) => setUsername(event.target.value)}
				placeholder="Add by username"
				spellCheck={false}
				value={username}
			/>
			<Button
				className="h-10"
				disabled={send.isPending || !username.trim()}
				type="submit"
			>
				Add
			</Button>
		</form>
	)
}

function GroupLabel({ children }: { children: ReactNode }) {
	return (
		<p className="mx-2 mb-1 text-[11px] text-muted-foreground/80 uppercase tracking-[0.08em]">
			{children}
		</p>
	)
}

function AppearOffline() {
	const queryClient = useQueryClient()
	const settings = useQuery({
		queryKey: friendSettingsQueryKey,
		queryFn: getFriendSettings,
	})
	const update = useMutation({
		mutationFn: updateFriendSettings,
		onSuccess: (next) =>
			queryClient.setQueryData(friendSettingsQueryKey, next),
		onError: (error) => toast.error(error.message),
	})
	return (
		<label
			className="flex cursor-pointer items-center gap-3 border-t px-5 py-3.5"
			htmlFor="appear-offline"
		>
			<span className="flex flex-1 flex-col leading-snug">
				<span className="font-medium">Appear offline</span>
				<span className="text-muted-foreground text-xs">
					Friends won’t see you or your server
				</span>
			</span>
			<Switch
				checked={settings.data?.appearOffline ?? false}
				disabled={!settings.data || update.isPending}
				id="appear-offline"
				onCheckedChange={(appearOffline) =>
					update.mutate({ appearOffline })
				}
			/>
		</label>
	)
}

function SignedInPanel() {
	const friends = useFriends(true)
	const requests = useFriendRequests(true)
	const action = useFriendAction()
	const run = (fn: () => Promise<unknown>, done: string) =>
		action.mutate({ action: fn, done })
	const incoming = requests.data?.incoming ?? []
	const outgoing = requests.data?.outgoing ?? []
	const groups = friendGroups(friends.data ?? [])

	const row = (friend: Friend) => (
		<div
			className="flex items-center gap-2.5 rounded-lg p-2 hover:bg-secondary"
			key={friend.user.id}
		>
			<FriendAvatar online={friend.status.online} user={friend.user} />
			<div className="flex min-w-0 flex-1 flex-col">
				<span className="truncate font-semibold">
					{friend.user.displayName}
				</span>
				<span className="truncate text-muted-foreground text-xs">
					{friendStatusText(friend)}
				</span>
			</div>
			<FriendJoinButton friend={friend} />
			<FriendMenu
				disabled={action.isPending}
				friend={friend}
				onAction={run}
			/>
		</div>
	)

	return (
		<>
			<AddFriend />
			<div className="flex flex-1 flex-col gap-4 overflow-y-auto px-3 pb-4">
				{incoming.length > 0 ? (
					<section className="mx-2 flex flex-col gap-2.5 rounded-lg border border-primary/25 bg-primary/5 p-3">
						<span className="font-semibold text-[13px]">
							Requests · {incoming.length}
						</span>
						{incoming.map(({ user, createdAt }) => (
							<div
								className="flex items-center gap-2.5"
								key={user.id}
							>
								<FriendAvatar
									className="size-8 text-xs"
									user={user}
								/>
								<span className="flex min-w-0 flex-1 flex-col">
									<span className="truncate font-medium">
										{user.displayName}
									</span>
									<span className="text-muted-foreground text-xs">
										Sent {formatRelative(createdAt)}
									</span>
								</span>
								<Button
									aria-label={`Accept ${user.displayName}`}
									disabled={action.isPending}
									onClick={() =>
										run(
											() => acceptFriendRequest(user.id),
											`You and ${user.displayName} are now friends`,
										)
									}
									size="icon-sm"
								>
									<HugeiconsIcon icon={Tick02Icon} />
								</Button>
								<Button
									aria-label={`Decline ${user.displayName}`}
									disabled={action.isPending}
									onClick={() =>
										run(
											() => declineFriendRequest(user.id),
											'Request declined',
										)
									}
									size="icon-sm"
									variant="outline"
								>
									<HugeiconsIcon icon={Cancel01Icon} />
								</Button>
							</div>
						))}
					</section>
				) : null}

				{friends.isPending ? (
					<div className="flex flex-col gap-2 px-2">
						<Skeleton className="h-12" />
						<Skeleton className="h-12" />
					</div>
				) : null}
				{friends.isError ? (
					<div className="flex flex-col items-start gap-2 px-2 text-muted-foreground">
						Couldn’t load your friends.
						<Button
							onClick={() => friends.refetch()}
							size="sm"
							variant="outline"
						>
							Try again
						</Button>
					</div>
				) : null}
				{friends.data?.length === 0 ? (
					<div className="flex flex-col items-center gap-2 px-6 py-8 text-center text-muted-foreground">
						<HugeiconsIcon
							className="size-8"
							icon={UserMultiple02Icon}
						/>
						<p>
							Add friends by their BedrockNexus username. When
							they play, you can join them here.
						</p>
					</div>
				) : null}

				{(
					[
						['Playing', groups.playing],
						['Online', groups.online],
						['Offline', groups.offline],
					] as const
				).map(([label, list]) =>
					list.length > 0 ? (
						<section className="flex flex-col gap-0.5" key={label}>
							<GroupLabel>
								{label} · {list.length}
							</GroupLabel>
							{list.map(row)}
						</section>
					) : null,
				)}

				{outgoing.length > 0 ? (
					<section className="flex flex-col gap-0.5">
						<GroupLabel>Sent · {outgoing.length}</GroupLabel>
						{outgoing.map(({ user }) => (
							<div
								className="flex items-center gap-2.5 rounded-lg p-2"
								key={user.id}
							>
								<FriendAvatar user={user} />
								<span className="flex min-w-0 flex-1 flex-col">
									<span className="truncate font-semibold">
										{user.displayName}
									</span>
									<span className="text-muted-foreground text-xs">
										Waiting for an answer
									</span>
								</span>
								<Button
									disabled={action.isPending}
									onClick={() =>
										run(
											() => cancelFriendRequest(user.id),
											'Request cancelled',
										)
									}
									size="sm"
									variant="outline"
								>
									Cancel
								</Button>
							</div>
						))}
					</section>
				) : null}
			</div>
			<AppearOffline />
		</>
	)
}

function FriendsPanel() {
	const { open, setOpen } = useFriendsPanel()
	const viewer = useViewer()
	const friends = useFriends(Boolean(viewer.data))
	const online = (friends.data ?? []).filter((f) => f.status.online).length
	const [signingIn, setSigningIn] = useState(false)

	return (
		<Sheet onOpenChange={setOpen} open={open}>
			<SheetContent aria-label="Friends">
				<SheetHeader>
					<SheetTitle>Friends</SheetTitle>
					{online > 0 ? (
						<span className="text-online text-xs">
							{online} online
						</span>
					) : null}
				</SheetHeader>
				{viewer.data ? (
					<SignedInPanel />
				) : (
					<div className="flex flex-col items-center gap-3 px-8 py-10 text-center">
						<HugeiconsIcon
							className="size-9 text-muted-foreground"
							icon={UserMultiple02Icon}
						/>
						<p className="font-semibold">
							Sign in to see your friends
						</p>
						<p className="text-muted-foreground">
							Add friends by username, see who’s playing, and join
							them in one click.
						</p>
						<Button onClick={() => setSigningIn(true)}>
							Sign in
						</Button>
						<SignInDialog
							onOpenChange={setSigningIn}
							open={signingIn}
						/>
					</div>
				)}
			</SheetContent>
		</Sheet>
	)
}

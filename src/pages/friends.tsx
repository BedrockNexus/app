import {
	Cancel01Icon,
	LinkSquare02Icon,
	MoreHorizontalIcon,
	PlayIcon,
	Tick02Icon,
	UserAdd01Icon,
	UserBlock01Icon,
	UserMultiple02Icon,
	UserRemove01Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type FormEvent, type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { SignInDialog } from '@/components/account/sign-in-dialog'
import { PageHeader } from '@/components/page-header'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import {
	friendRequestsQueryKey,
	friendsQueryKey,
	useViewer,
} from '@/hooks/use-account'
import {
	acceptFriendRequest,
	blockUser,
	cancelFriendRequest,
	declineFriendRequest,
	type Friend,
	type FriendSettings,
	type FriendUser,
	getBlocked,
	getFriendRequests,
	getFriendSettings,
	getFriends,
	joinServer,
	removeFriend,
	sendFriendRequest,
	unblockUser,
	updateFriendSettings,
} from '@/lib/account'
import { formatRelative } from '@/lib/format'
import { openExternal } from '@/lib/open'
import { cn } from '@/lib/utils'

const blockedQueryKey = ['blocked'] as const
const settingsQueryKey = ['friend-settings'] as const

/** Friend requests waiting for you, for the sidebar badge. */
export function useFriendRequests(enabled: boolean) {
	return useQuery({
		queryKey: friendRequestsQueryKey,
		enabled,
		queryFn: getFriendRequests,
		refetchInterval: 60_000,
	})
}

function useFriendAction() {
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

function Avatar({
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
				className={cn('size-11 rounded-full text-base', className)}
				name={user.displayName}
				src={user.imageUrl}
			/>
			{online === undefined ? null : (
				<span
					aria-hidden
					className={cn(
						'absolute right-0 bottom-0 size-3 rounded-full border-2 border-card',
						online ? 'bg-online' : 'bg-offline',
					)}
				/>
			)}
		</div>
	)
}

function Section({
	title,
	count,
	children,
}: {
	title: string
	count?: number
	children: ReactNode
}) {
	return (
		<section className="flex flex-col gap-2">
			<h2 className="flex items-center gap-2 font-display font-semibold text-[13px] text-muted-foreground uppercase tracking-wider">
				{title}
				{count ? (
					<span className="rounded-sm bg-muted px-1.5 font-mono text-xs">
						{count}
					</span>
				) : null}
			</h2>
			{children}
		</section>
	)
}

function Row({
	user,
	online,
	detail,
	actions,
}: {
	user: FriendUser
	online?: boolean
	detail: ReactNode
	actions: ReactNode
}) {
	return (
		<div className="flex items-center gap-3 rounded-lg border bg-card px-4 py-3">
			<Avatar online={online} user={user} />
			<div className="flex min-w-0 flex-1 flex-col">
				<span className="truncate font-semibold">
					{user.displayName}
				</span>
				<span className="truncate text-muted-foreground text-sm">
					{detail}
				</span>
			</div>
			<div className="flex shrink-0 items-center gap-2">{actions}</div>
		</div>
	)
}

function statusText(friend: Friend) {
	const { status } = friend
	if (status.playing && status.server) {
		return (
			<>
				Playing on{' '}
				<Link
					className="font-medium text-foreground hover:text-primary"
					params={{ id: status.server.id }}
					to="/servers/$id"
				>
					{status.server.name}
				</Link>
			</>
		)
	}
	if (status.playing) {
		return 'Playing Minecraft'
	}
	if (status.online) {
		return 'Online'
	}
	return status.lastOnlineAt
		? `Last online ${formatRelative(status.lastOnlineAt)}`
		: `@${friend.user.username}`
}

function FriendMenu({
	user,
	disabled,
	onAction,
}: {
	user: FriendUser
	disabled: boolean
	onAction: (action: () => Promise<unknown>, done: string) => void
}) {
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button
						aria-label={`Options for ${user.displayName}`}
						disabled={disabled}
						size="icon"
						variant="ghost"
					/>
				}
			>
				<HugeiconsIcon icon={MoreHorizontalIcon} />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-48">
				<DropdownMenuItem onClick={() => openExternal(user.url)}>
					<HugeiconsIcon icon={LinkSquare02Icon} />
					View profile
				</DropdownMenuItem>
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
		if (username.trim()) {
			send.mutate(username.trim())
		}
	}
	return (
		<form className="flex max-w-md gap-2" onSubmit={onSubmit}>
			<Input
				aria-label="Username"
				autoComplete="off"
				maxLength={64}
				onChange={(event) => setUsername(event.target.value)}
				placeholder="Add a friend by username"
				spellCheck={false}
				value={username}
			/>
			<Button disabled={send.isPending || !username.trim()} type="submit">
				<HugeiconsIcon icon={UserAdd01Icon} />
				Send request
			</Button>
		</form>
	)
}

function SharingSettings() {
	const queryClient = useQueryClient()
	const settings = useQuery({
		queryKey: settingsQueryKey,
		queryFn: getFriendSettings,
	})
	const update = useMutation({
		mutationFn: updateFriendSettings,
		onSuccess: (next) => queryClient.setQueryData(settingsQueryKey, next),
		onError: (error) => toast.error(error.message),
	})
	const rows: {
		key: keyof FriendSettings
		label: string
		description: string
	}[] = [
		{
			key: 'appearOffline',
			label: 'Appear offline',
			description: 'Friends see you as offline, even while you play.',
		},
		{
			key: 'shareServer',
			label: 'Show the server I’m on',
			description:
				'When you join a server from the app, friends can see it and join you.',
		},
	]
	return (
		<Section title="Sharing">
			<div className="flex flex-col divide-y rounded-lg border bg-card">
				{rows.map((row) => (
					<label
						className="flex cursor-pointer items-center gap-4 px-4 py-3"
						htmlFor={`friend-${row.key}`}
						key={row.key}
					>
						<span className="flex min-w-0 flex-1 flex-col">
							<span className="font-medium">{row.label}</span>
							<span className="text-muted-foreground text-sm">
								{row.description}
							</span>
						</span>
						<Switch
							checked={
								settings.data?.[row.key] ??
								row.key === 'shareServer'
							}
							disabled={!settings.data || update.isPending}
							id={`friend-${row.key}`}
							onCheckedChange={(checked) =>
								update.mutate({ [row.key]: checked })
							}
						/>
					</label>
				))}
			</div>
		</Section>
	)
}

function BlockedList() {
	const blocked = useQuery({ queryKey: blockedQueryKey, queryFn: getBlocked })
	const action = useFriendAction()
	if (!blocked.data?.length) {
		return null
	}
	return (
		<Section count={blocked.data.length} title="Blocked">
			{blocked.data.map(({ user }) => (
				<Row
					actions={
						<Button
							disabled={action.isPending}
							onClick={() =>
								action.mutate({
									action: () => unblockUser(user.id),
									done: 'Unblocked',
								})
							}
							variant="outline"
						>
							Unblock
						</Button>
					}
					detail={`@${user.username}`}
					key={user.id}
					user={user}
				/>
			))}
		</Section>
	)
}

/** Playing first, then online, then everyone else. */
function rank(friend: Friend) {
	if (friend.status.playing) return 0
	if (friend.status.online) return 1
	return 2
}

function SignedInFriends() {
	const friends = useQuery({
		queryKey: friendsQueryKey,
		queryFn: getFriends,
		refetchInterval: 30_000,
	})
	const requests = useFriendRequests(true)
	const action = useFriendAction()
	const run = (fn: () => Promise<unknown>, done: string) =>
		action.mutate({ action: fn, done })

	const incoming = requests.data?.incoming ?? []
	const outgoing = requests.data?.outgoing ?? []
	const list = [...(friends.data ?? [])].sort((a, b) => rank(a) - rank(b))
	const online = list.filter((friend) => friend.status.online).length

	return (
		<div className="flex max-w-3xl flex-col gap-7 px-8 py-6">
			<AddFriend />

			{incoming.length > 0 ? (
				<Section count={incoming.length} title="Requests">
					{incoming.map(({ user, createdAt }) => (
						<Row
							actions={
								<>
									<Button
										disabled={action.isPending}
										onClick={() =>
											run(
												() =>
													acceptFriendRequest(
														user.id,
													),
												`You and ${user.displayName} are now friends`,
											)
										}
									>
										<HugeiconsIcon icon={Tick02Icon} />
										Accept
									</Button>
									<Button
										disabled={action.isPending}
										onClick={() =>
											run(
												() =>
													declineFriendRequest(
														user.id,
													),
												'Request declined',
											)
										}
										variant="outline"
									>
										Decline
									</Button>
								</>
							}
							detail={`@${user.username} · ${formatRelative(createdAt)}`}
							key={user.id}
							user={user}
						/>
					))}
				</Section>
			) : null}

			<Section
				count={friends.data?.length}
				title={online > 0 ? `Friends · ${online} online` : 'Friends'}
			>
				{friends.isPending ? (
					<>
						<Skeleton className="h-17" />
						<Skeleton className="h-17" />
					</>
				) : null}
				{friends.isError ? (
					<Empty className="border border-dashed">
						<EmptyHeader>
							<EmptyTitle>Couldn’t load your friends</EmptyTitle>
							<EmptyDescription>
								{friends.error.message}
							</EmptyDescription>
						</EmptyHeader>
						<Button
							onClick={() => friends.refetch()}
							variant="outline"
						>
							Try again
						</Button>
					</Empty>
				) : null}
				{friends.data?.length === 0 ? (
					<Empty className="border border-dashed">
						<EmptyHeader>
							<EmptyMedia variant="icon">
								<HugeiconsIcon icon={UserMultiple02Icon} />
							</EmptyMedia>
							<EmptyTitle>No friends yet</EmptyTitle>
							<EmptyDescription>
								Add friends by their BedrockNexus username. When
								they play, you’ll see their server here and can
								join them.
							</EmptyDescription>
						</EmptyHeader>
					</Empty>
				) : null}
				{list.map((friend) => (
					<Row
						actions={
							<>
								{friend.status.server ? (
									<Button
										onClick={() => {
											const server = friend.status.server
											if (server) {
												joinServer(server).catch(
													(error) =>
														toast.error(
															String(error),
														),
												)
											}
										}}
									>
										<HugeiconsIcon icon={PlayIcon} />
										Join
									</Button>
								) : null}
								<FriendMenu
									disabled={action.isPending}
									onAction={run}
									user={friend.user}
								/>
							</>
						}
						detail={statusText(friend)}
						key={friend.user.id}
						online={friend.status.online}
						user={friend.user}
					/>
				))}
			</Section>

			{outgoing.length > 0 ? (
				<Section count={outgoing.length} title="Sent">
					{outgoing.map(({ user }) => (
						<Row
							actions={
								<Button
									disabled={action.isPending}
									onClick={() =>
										run(
											() => cancelFriendRequest(user.id),
											'Request cancelled',
										)
									}
									variant="outline"
								>
									<HugeiconsIcon icon={Cancel01Icon} />
									Cancel
								</Button>
							}
							detail={`@${user.username} · waiting`}
							key={user.id}
							user={user}
						/>
					))}
				</Section>
			) : null}

			<SharingSettings />
			<BlockedList />
		</div>
	)
}

export function FriendsPage() {
	const viewer = useViewer()
	const [signingIn, setSigningIn] = useState(false)

	return (
		<div>
			<PageHeader
				description="See when friends are playing, and join the server they’re on."
				title="Friends"
			/>
			{viewer.isPending ? (
				<div className="px-8 py-6">
					<Skeleton className="h-20" />
				</div>
			) : null}
			{!viewer.isPending && !viewer.data ? (
				<div className="px-8 py-6">
					<Empty>
						<EmptyHeader>
							<EmptyMedia variant="icon">
								<HugeiconsIcon icon={UserMultiple02Icon} />
							</EmptyMedia>
							<EmptyTitle>Sign in to see your friends</EmptyTitle>
							<EmptyDescription>
								Add friends by username, see who’s playing, and
								join them in one click.
							</EmptyDescription>
						</EmptyHeader>
						<Button onClick={() => setSigningIn(true)}>
							Sign in
						</Button>
						<SignInDialog
							onOpenChange={setSigningIn}
							open={signingIn}
						/>
					</Empty>
				</div>
			) : null}
			{viewer.data ? <SignedInFriends /> : null}
		</div>
	)
}

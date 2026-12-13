import {
	ArrowDown01Icon,
	ArrowRight01Icon,
	PlayIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQueries } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
	FriendAvatar,
	FriendJoinButton,
	friendStatusText,
	useFriends,
	useFriendsPanel,
} from '@/components/friends/friends-panel'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { ModdedTag } from '@/components/versions/modded-card'
import { GameUpdateNotice } from '@/components/versions/update-dialog'
import { useViewer } from '@/hooks/use-account'
import { useVersionUpdates } from '@/hooks/use-game-updates'
import { usePackUpdates } from '@/hooks/use-updates'
import {
	setSelectedVersion,
	useJoin,
	usePlay,
	useSelectedVersion,
	useVersions,
} from '@/hooks/use-versions'
import { api, unwrap } from '@/lib/api/client'
import { formatCount, formatRelative } from '@/lib/format'
import { isTauri } from '@/lib/native'
import { openExternal } from '@/lib/open'
import { getRecentServers } from '@/lib/recent'
import { cn } from '@/lib/utils'
import { type VersionInfo, versionLabel } from '@/lib/versions'

function SectionTitle({
	children,
	action,
}: {
	children: string
	action?: React.ReactNode
}) {
	return (
		<div className="flex items-baseline justify-between">
			<h2 className="font-display font-semibold text-lg">{children}</h2>
			{action}
		</div>
	)
}

const CARD = 'flex items-center gap-3 rounded-lg border bg-card p-3'

function versionNote(version: VersionInfo) {
	if (version.modded) {
		const { mods } = version.modded
		return `Minecraft ${version.version} · ${mods} mod${mods === 1 ? '' : 's'}`
	}
	if (version.source === 'store') return 'Microsoft Store · your main worlds'
	return version.ownData ? 'Its own worlds and packs' : 'Your main worlds'
}

function PlayHero() {
	const versions = useVersions()
	const selected = useSelectedVersion()
	const play = usePlay()
	const list = versions.data?.versions ?? []
	const running = versions.data?.running
	const playing =
		running && (list.find((item) => item.id === running.id) ?? running)

	const hero =
		'relative flex flex-wrap items-end gap-7 rounded-lg border bg-card p-8 [background-image:repeating-linear-gradient(0deg,rgba(255,255,255,0.025)_0_2px,transparent_2px_32px),repeating-linear-gradient(90deg,rgba(255,255,255,0.025)_0_2px,transparent_2px_32px)]'

	if (isTauri() && versions.isPending) {
		return <Skeleton className="h-60 rounded-lg" />
	}
	if (!selected) {
		return (
			<section className={hero}>
				<div className="flex flex-[1_1_340px] flex-col gap-3">
					<span className="font-mono text-[12px] text-highlight tracking-[0.06em]">
						MINECRAFT: BEDROCK EDITION
					</span>
					<h1 className="font-bold font-display text-[44px] leading-none">
						Get Minecraft first
					</h1>
					<p className="max-w-[480px] text-muted-foreground leading-normal">
						{isTauri()
							? 'Install Minecraft from the Microsoft Store once. Then play it, and any other version, from here.'
							: 'Open the BedrockNexus app to play.'}
					</p>
				</div>
				{isTauri() ? (
					<Button
						onClick={() =>
							openExternal(
								'ms-windows-store://pdp/?ProductId=9NBLGGH2JHXJ',
							)
						}
						size="xl"
					>
						Open Microsoft Store
					</Button>
				) : null}
			</section>
		)
	}

	return (
		<section className={hero}>
			<div className="flex flex-[1_1_340px] flex-col gap-3">
				<span className="font-mono text-[12px] text-highlight tracking-[0.06em]">
					MINECRAFT: BEDROCK EDITION
				</span>
				<h1 className="font-bold font-display text-[44px] leading-none">
					{running ? 'Playing now' : 'Ready to play'}
				</h1>
				<p className="max-w-[480px] text-muted-foreground leading-normal">
					{playing
						? `${versionLabel(playing)} is running. Close it to switch versions.`
						: selected.modded
							? `Minecraft ${selected.version} with LeviLamina and its own worlds. Nothing here touches your normal versions.`
							: selected.ownData
								? 'This version keeps its own worlds and packs, so nothing you made in other versions is touched.'
								: 'Your worlds and packs are ready. Pick another version below any time.'}
				</p>
				<div className="mt-1 flex flex-wrap gap-2 text-secondary-foreground text-xs">
					<span className="inline-flex h-7 items-center gap-1.5 rounded-md bg-secondary px-2.5">
						<span className="size-[7px] rounded-[2px] bg-online" />
						{versionLabel(selected)}
					</span>
					<span className="inline-flex h-7 items-center rounded-md bg-secondary px-2.5">
						{selected.packs} pack{selected.packs === 1 ? '' : 's'}{' '}
						in this version
					</span>
					<span className="inline-flex h-7 items-center rounded-md bg-secondary px-2.5">
						{selected.worlds} world
						{selected.worlds === 1 ? '' : 's'}
					</span>
					{selected.modded ? (
						<Link
							className="inline-flex h-7 items-center rounded-md bg-violet-400/10 px-2.5 text-violet-300 hover:bg-violet-400/20"
							params={{ id: selected.id }}
							search={{ tab: 'mods' }}
							to="/versions/$id"
						>
							{selected.modded.mods} mod
							{selected.modded.mods === 1 ? '' : 's'}
						</Link>
					) : null}
				</div>
			</div>
			<div className="flex flex-[0_1_320px] flex-col items-stretch gap-2.5">
				<button
					className="ore-primary flex h-[60px] items-center justify-center gap-3 font-bold font-display text-[22px] text-primary-foreground tracking-[0.06em] disabled:opacity-60"
					disabled={play.isPending || Boolean(running)}
					onClick={() => play.mutate(selected)}
					type="button"
				>
					<HugeiconsIcon className="size-[22px]" icon={PlayIcon} />
					{play.isPending ? 'STARTING…' : 'PLAY'}
				</button>
				<DropdownMenu>
					<DropdownMenuTrigger className="flex h-12 items-center justify-between rounded-lg border border-input bg-sidebar px-3.5 text-left font-medium">
						<span className="flex flex-col leading-tight">
							<span className="text-[11px] text-muted-foreground">
								Version
							</span>
							<span>{versionLabel(selected)}</span>
						</span>
						<HugeiconsIcon
							className="size-4"
							icon={ArrowDown01Icon}
						/>
					</DropdownMenuTrigger>
					<DropdownMenuContent
						align="start"
						className="w-(--anchor-width) p-1.5"
					>
						<DropdownMenuGroup>
							<DropdownMenuLabel className="text-[11px] uppercase tracking-[0.08em]">
								Installed
							</DropdownMenuLabel>
							<DropdownMenuRadioGroup
								onValueChange={(id) =>
									setSelectedVersion(id as string)
								}
								value={selected.id}
							>
								{list.map((version) => (
									<DropdownMenuRadioItem
										className="py-2"
										key={version.id}
										value={version.id}
									>
										<span className="flex flex-1 flex-col leading-snug">
											<span className="font-semibold">
												{versionLabel(version)}
											</span>
											<span className="text-muted-foreground text-xs">
												{versionNote(version)}
											</span>
										</span>
										{version.isDefault ? (
											<span className="rounded-sm bg-primary/15 px-1.5 font-semibold text-[11px] text-primary">
												Default
											</span>
										) : version.modded ? (
											<ModdedTag />
										) : version.edition === 'preview' ? (
											<span className="rounded-sm bg-secondary px-1.5 font-semibold text-[11px] text-muted-foreground">
												Preview
											</span>
										) : null}
									</DropdownMenuRadioItem>
								))}
							</DropdownMenuRadioGroup>
						</DropdownMenuGroup>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							className="justify-between text-highlight"
							render={
								<Link
									to="/versions"
									search={{ tab: 'installed' }}
								/>
							}
						>
							Manage versions
							<HugeiconsIcon icon={ArrowRight01Icon} />
						</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
		</section>
	)
}

function FriendsPlaying() {
	const viewer = useViewer()
	const friends = useFriends(Boolean(viewer.data))
	const { setOpen } = useFriendsPanel()
	if (!viewer.data) return null
	const playing = (friends.data ?? []).filter(
		(friend) => friend.status.playing,
	)
	return (
		<section className="flex flex-col gap-2.5">
			<SectionTitle
				action={
					<button
						className="text-[13px] text-highlight hover:underline"
						onClick={() => setOpen(true)}
						type="button"
					>
						All friends
					</button>
				}
			>
				Friends playing now
			</SectionTitle>
			{friends.isPending ? (
				<Skeleton className="h-16" />
			) : playing.length === 0 ? (
				<p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground text-sm">
					None of your friends are playing right now.
				</p>
			) : (
				<div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
					{playing.map((friend) => (
						<div className={CARD} key={friend.user.id}>
							<FriendAvatar online user={friend.user} />
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="font-semibold">
									{friend.user.displayName}
								</span>
								<span className="truncate text-muted-foreground text-xs">
									{friendStatusText(friend)}
								</span>
							</span>
							<FriendJoinButton friend={friend} size="default" />
						</div>
					))}
				</div>
			)}
		</section>
	)
}

function UpdatesReady() {
	const { updates: ready, error } = usePackUpdates()
	return (
		<section className="flex flex-[1_1_340px] flex-col gap-2.5">
			<SectionTitle
				action={
					ready.length > 0 ? (
						<Link
							className="text-[13px] text-highlight hover:underline"
							search={{ tab: 'updates' }}
							to="/library"
						>
							Update all ({ready.length})
						</Link>
					) : undefined
				}
			>
				Updates ready
			</SectionTitle>
			{ready.length === 0 ? (
				<p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground text-sm">
					{error
						? 'Couldn’t check for updates. Check your internet connection.'
						: 'Everything is up to date.'}
				</p>
			) : (
				ready.slice(0, 3).map(({ pack, release, place }) => (
					<div className={CARD} key={pack.path}>
						<ProjectIcon
							className="size-10"
							name={pack.name}
							src={pack.icon}
						/>
						<span className="flex min-w-0 flex-1 flex-col">
							<span className="truncate font-semibold">
								{pack.name}
							</span>
							<span className="truncate text-muted-foreground text-xs">
								<span className="font-mono">
									{pack.source.version} → {release.version}
								</span>
								{` · ${place.title}`}
							</span>
						</span>
						<Button
							nativeButton={false}
							render={
								<Link
									search={{ tab: 'updates' }}
									to="/library"
								/>
							}
							variant="outline"
						>
							Update
						</Button>
					</div>
				))
			)}
		</section>
	)
}

function JumpBackIn() {
	const recent = getRecentServers().slice(0, 3)
	const { join } = useJoin()
	const servers = useQueries({
		queries: recent.map((item) => ({
			queryKey: ['server', item.id],
			staleTime: 60_000,
			queryFn: async () =>
				unwrap(
					await api.GET('/v1/servers/{reference}', {
						params: { path: { reference: item.id } },
					}),
				).data,
		})),
	})
	return (
		<section className="flex flex-[1_1_340px] flex-col gap-2.5">
			<SectionTitle
				action={
					<Link
						className="text-[13px] text-highlight hover:underline"
						to="/servers"
					>
						Find servers
					</Link>
				}
			>
				Jump back in
			</SectionTitle>
			{recent.length === 0 ? (
				<p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground text-sm">
					Servers you join from the app show up here.
				</p>
			) : (
				recent.map((item, index) => {
					const server = servers[index]?.data
					return (
						<div className={CARD} key={item.id}>
							<ProjectIcon
								className="size-10"
								name={item.name}
								src={server?.logoUrl ?? null}
							/>
							<span className="flex min-w-0 flex-1 flex-col">
								<Link
									className="truncate font-semibold hover:text-primary"
									params={{ id: item.id }}
									to="/servers/$id"
								>
									{server?.name ?? item.name}
								</Link>
								<span className="text-muted-foreground text-xs">
									{server?.status.online ? (
										<>
											<span className="text-online">
												●
											</span>{' '}
											{formatCount(server.status.players)}{' '}
											playing ·{' '}
										</>
									) : null}
									{formatRelative(item.joinedAt)}
								</span>
							</span>
							<Button
								className={cn(!server && 'opacity-60')}
								disabled={!server || join.isPending}
								onClick={() =>
									server && join.mutate({ server })
								}
							>
								Join
							</Button>
						</div>
					)
				})
			)}
		</section>
	)
}

/** New game versions for the versions that follow the newest. */
function GameUpdates() {
	const updates = useVersionUpdates()
	if (!updates.data?.length) return null
	return (
		<div className="-mt-3 flex flex-col gap-2">
			{updates.data.map((update) => (
				<GameUpdateNotice key={update.fromId} update={update} />
			))}
		</div>
	)
}

export function HomePage() {
	return (
		<div className="flex flex-col gap-[26px] px-8 pt-2 pb-10">
			<PlayHero />
			<GameUpdates />
			<FriendsPlaying />
			<div className="flex flex-wrap gap-5">
				<UpdatesReady />
				<JumpBackIn />
			</div>
		</div>
	)
}

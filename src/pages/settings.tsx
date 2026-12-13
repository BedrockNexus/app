import { Folder01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { getVersion } from '@tauri-apps/api/app'
import { toast } from 'sonner'
import {
	blockedQueryKey,
	FriendAvatar,
	friendSettingsQueryKey,
	useFriendAction,
} from '@/components/friends/friends-panel'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useViewer } from '@/hooks/use-account'
import { useAppUpdate } from '@/hooks/use-app-update'
import { useVersionAction, useVersions } from '@/hooks/use-versions'
import {
	type FriendSettings,
	getBlocked,
	getFriendSettings,
	unblockUser,
	updateFriendSettings,
} from '@/lib/account'
import { type AppSettings, getAppSettings, setAppSettings } from '@/lib/app'
import { findMinecraft, isTauri, revealPath } from '@/lib/native'
import { setAutoDownload } from '@/lib/versions'

/** Game updates for the versions installed here (the Store does its own). */
function GameUpdateSettings() {
	const versions = useVersions()
	const action = useVersionAction()
	const on = versions.data?.autoDownload ?? false
	return (
		<section className="flex flex-col gap-3">
			<div>
				<h2 className="font-semibold text-lg">Game updates</h2>
				<p className="text-muted-foreground text-sm">
					Versions installed here don’t get Microsoft Store updates.
					When a new version comes out, Home and Versions offer to
					update, and your worlds and setups move over with it.
				</p>
			</div>
			<label
				className="flex cursor-pointer items-center gap-4 rounded-lg border bg-card px-4 py-3"
				htmlFor="auto-download-updates"
			>
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="font-medium">
						Download game updates automatically
					</span>
					<span className="text-muted-foreground text-sm">
						New versions download in the background, so updating
						only takes a minute. Installing still asks you first.
					</span>
				</span>
				<Switch
					checked={on}
					disabled={!versions.data || action.isPending}
					id="auto-download-updates"
					onCheckedChange={(checked) =>
						action.mutate({
							run: () => setAutoDownload(checked),
							done: () =>
								checked
									? 'Game updates will download automatically'
									: 'Game updates won’t download by themselves',
							failed: 'Couldn’t change that',
						})
					}
				/>
			</label>
		</section>
	)
}

const APP_SETTINGS: {
	key: keyof AppSettings
	label: string
	description: string
}[] = [
	{
		key: 'closeToTray',
		label: 'Keep running when I close the window',
		description:
			'BedrockNexus stays by the clock, so friends still see you online and downloads finish.',
	},
	{
		key: 'startOnLogin',
		label: 'Start with Windows',
		description: 'It opens quietly by the clock, without a window.',
	},
	{
		key: 'discord',
		label: 'Show Minecraft on Discord',
		description:
			'Your Discord status shows the game version while you play. Servers aren’t shown.',
	},
]

/** How the app itself behaves. */
function AppSettingsSection() {
	const queryClient = useQueryClient()
	const settings = useQuery({
		queryKey: ['app-settings'],
		queryFn: getAppSettings,
	})
	const change = useMutation({
		mutationFn: setAppSettings,
		onSuccess: (next) => queryClient.setQueryData(['app-settings'], next),
		onError: (error) =>
			toast.error('Couldn’t change that', { description: String(error) }),
	})
	return (
		<section className="flex flex-col gap-3">
			<h2 className="font-semibold text-lg">App</h2>
			<div className="flex flex-col divide-y rounded-lg border bg-card">
				{APP_SETTINGS.filter(
					// Builds without a Discord application can't show anything.
					({ key }) =>
						key !== 'discord' || settings.data?.discord != null,
				).map((row) => (
					<label
						className="flex cursor-pointer items-center gap-4 px-4 py-3"
						htmlFor={`app-${row.key}`}
						key={row.key}
					>
						<span className="flex min-w-0 flex-1 flex-col">
							<span className="font-medium">{row.label}</span>
							<span className="text-muted-foreground text-sm">
								{row.description}
							</span>
						</span>
						<Switch
							checked={settings.data?.[row.key] ?? false}
							disabled={!settings.data || change.isPending}
							id={`app-${row.key}`}
							onCheckedChange={(checked) =>
								change.mutate({ [row.key]: checked })
							}
						/>
					</label>
				))}
			</div>
		</section>
	)
}

function About({ version }: { version: string | undefined }) {
	const { update, check, install, busy } = useAppUpdate()
	return (
		<section className="flex flex-col gap-3">
			<h2 className="font-semibold text-lg">About</h2>
			<div className="flex flex-wrap items-center gap-4 rounded-lg border bg-card px-4 py-3">
				<span className="flex min-w-48 flex-1 flex-col">
					<span className="font-medium">
						BedrockNexus {version ? `v${version}` : ''}
					</span>
					<span className="text-muted-foreground text-sm">
						{update
							? `Version ${update.version} is downloaded. Restart to update.`
							: check.isFetching
								? 'Checking for updates…'
								: check.isError
									? 'Couldn’t check for updates. Try again later.'
									: 'Updates download by themselves and ask before restarting.'}
					</span>
				</span>
				{update ? (
					<Button
						disabled={busy || install.isPending}
						onClick={() => install.mutate(update)}
					>
						Restart to update
					</Button>
				) : isTauri() ? (
					<Button
						disabled={check.isFetching}
						onClick={async () => {
							const result = await check.refetch()
							if (result.isSuccess && !result.data) {
								toast.success('You have the latest version')
							}
						}}
						variant="outline"
					>
						Check for updates
					</Button>
				) : null}
			</div>
		</section>
	)
}

/** What friends see, and who's blocked. Only when signed in. */
function FriendSettingsSection() {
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
	const blocked = useQuery({ queryKey: blockedQueryKey, queryFn: getBlocked })
	const action = useFriendAction()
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
			label: 'Show the server and version I’m on',
			description:
				'When you join a server from the app, friends can see it and join you.',
		},
	]
	return (
		<section className="flex flex-col gap-3">
			<h2 className="font-semibold text-lg">Friends</h2>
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
			{blocked.data?.length ? (
				<div className="flex flex-col gap-2">
					<h3 className="font-medium text-muted-foreground text-sm">
						Blocked · {blocked.data.length}
					</h3>
					{blocked.data.map(({ user }) => (
						<div
							className="flex items-center gap-3 rounded-lg border bg-card px-4 py-2.5"
							key={user.id}
						>
							<FriendAvatar user={user} />
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="truncate font-semibold">
									{user.displayName}
								</span>
								<span className="text-muted-foreground text-xs">
									@{user.username}
								</span>
							</span>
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
						</div>
					))}
				</div>
			) : null}
		</section>
	)
}

const EDITION_LABELS = {
	gdk: 'Minecraft for Windows',
	uwp: 'Minecraft for Windows (old Microsoft Store build)',
	custom: 'Custom folder',
} as const

export function SettingsPage() {
	const viewer = useViewer()
	const minecraft = useQuery({
		queryKey: ['minecraft-locations'],
		queryFn: findMinecraft,
		enabled: isTauri(),
	})
	const version = useQuery({
		queryKey: ['app-version'],
		queryFn: getVersion,
		enabled: isTauri(),
	})

	return (
		<div>
			<PageHeader title="Settings" />
			<div className="flex max-w-3xl flex-col gap-8 px-8 py-6">
				<section className="flex flex-col gap-3">
					<div>
						<h2 className="font-semibold text-lg">Minecraft</h2>
						<p className="text-muted-foreground text-sm">
							Where your main worlds and packs are. Versions with
							their own worlds are listed in{' '}
							<Link
								className="text-highlight hover:underline"
								search={{ tab: 'installed' }}
								to="/versions"
							>
								Versions
							</Link>
							.
						</p>
					</div>
					{!isTauri() ? (
						<p className="text-muted-foreground text-sm">
							Only the desktop app can find Minecraft.
						</p>
					) : minecraft.isPending ? (
						<Skeleton className="h-16" />
					) : minecraft.isError ? (
						<p className="text-destructive text-sm">
							{String(minecraft.error)}
						</p>
					) : minecraft.data.length === 0 ? (
						<p className="text-muted-foreground text-sm">
							Minecraft Bedrock wasn't found on this PC. Open the
							game once, then come back.
						</p>
					) : (
						minecraft.data.map((location, index) => (
							<div
								className="flex items-center gap-4 rounded-lg border bg-card px-4 py-3"
								key={location.comMojang}
							>
								<div className="flex min-w-0 flex-1 flex-col gap-0.5">
									<span className="font-medium">
										{EDITION_LABELS[location.edition]}
										{index === 0 ? ' · in use' : ''}
									</span>
									<span
										className="truncate font-mono text-muted-foreground text-xs"
										data-selectable
									>
										{location.comMojang}
									</span>
								</div>
								<Button
									onClick={() =>
										revealPath(location.comMojang)
									}
									variant="outline"
								>
									<HugeiconsIcon icon={Folder01Icon} />
									Open
								</Button>
							</div>
						))
					)}
				</section>

				{isTauri() ? <AppSettingsSection /> : null}

				{isTauri() ? <GameUpdateSettings /> : null}

				{viewer.data ? <FriendSettingsSection /> : null}

				<About version={version.data} />
			</div>
		</div>
	)
}

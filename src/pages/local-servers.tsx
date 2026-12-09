import { Add01Icon, StopIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { CreateServerDialog } from '@/components/servers/create-server-dialog'
import {
	neededGame,
	PlayOnServer,
	SOFTWARE_LABELS,
	StatusBadge,
} from '@/components/servers/parts'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useLocalServers, useServerAction } from '@/hooks/use-local-servers'
import { formatRelative } from '@/lib/format'
import { isTauri } from '@/lib/native'
import { type LocalServer, startServer, stopServer } from '@/lib/servers'
import { cn } from '@/lib/utils'

function ServerCard({ server }: { server: LocalServer }) {
	const action = useServerAction()
	const live = server.status !== 'stopped'
	return (
		<article
			className={cn(
				'flex flex-wrap items-center gap-4 rounded-lg border bg-card p-4',
				server.status === 'running' && 'border-online/30',
			)}
		>
			<div
				className={cn(
					'grid size-[52px] shrink-0 place-items-center rounded-lg font-mono text-[11px]',
					server.status === 'running'
						? 'bg-online/10 text-online'
						: 'bg-secondary text-muted-foreground',
				)}
			>
				BDS
			</div>
			<div className="flex min-w-64 flex-1 flex-col gap-1">
				<span className="flex flex-wrap items-center gap-2">
					<Link
						className="font-bold font-display text-[17px] hover:text-primary"
						params={{ id: server.id }}
						search={{ tab: 'console' }}
						to="/my-servers/$id"
					>
						{server.name}
					</Link>
					<StatusBadge status={server.status} />
				</span>
				<span className="text-[13px] text-muted-foreground">
					{[
						`${SOFTWARE_LABELS[server.software]} ${server.version}`,
						`for ${neededGame(server)}`,
						`port ${server.port}`,
						server.status === 'running'
							? `${server.players.length} of ${server.maxPlayers} players`
							: server.lastStartedAt
								? `last run ${formatRelative(server.lastStartedAt)}`
								: 'never started',
					].join(' · ')}
				</span>
			</div>
			<div className="flex items-center gap-2">
				{server.status === 'running' ? (
					<PlayOnServer server={server} />
				) : null}
				{live ? (
					<Button
						disabled={
							server.status === 'stopping' || action.isPending
						}
						onClick={() =>
							action.mutate({
								run: () => stopServer(server.id),
								failed: `Couldn’t stop ${server.name}`,
							})
						}
						variant="outline"
					>
						<HugeiconsIcon icon={StopIcon} />
						{server.status === 'stopping' ? 'Stopping…' : 'Stop'}
					</Button>
				) : (
					<Button
						disabled={action.isPending}
						onClick={() =>
							action.mutate({
								run: () => startServer(server.id),
								failed: `Couldn’t start ${server.name}`,
							})
						}
					>
						Start
					</Button>
				)}
				<Button
					nativeButton={false}
					render={
						<Link
							params={{ id: server.id }}
							search={{ tab: 'console' }}
							to="/my-servers/$id"
						/>
					}
					variant="ghost"
				>
					Open
				</Button>
			</div>
		</article>
	)
}

function SideCard({
	title,
	children,
}: {
	title: string
	children: React.ReactNode
}) {
	return (
		<section className="flex flex-col gap-2.5 rounded-lg border bg-card p-4">
			<h2 className="font-display font-semibold text-base">{title}</h2>
			{children}
		</section>
	)
}

export function LocalServersPage() {
	const servers = useLocalServers()
	const [creating, setCreating] = useState(false)
	const list = servers.data ?? []

	if (!isTauri()) {
		return (
			<div className="px-8 py-10">
				<Empty>
					<EmptyHeader>
						<EmptyTitle>Open the desktop app</EmptyTitle>
						<EmptyDescription>
							Servers run on your PC, so only the BedrockNexus app
							can create them.
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			</div>
		)
	}

	return (
		<div className="flex flex-wrap content-start gap-6 px-8 pt-2 pb-10">
			<header className="flex basis-full flex-wrap items-end gap-4">
				<div className="flex min-w-80 flex-1 flex-col gap-1.5">
					<h1 className="font-bold font-display text-[34px] leading-none">
						My servers
					</h1>
					<p className="max-w-2xl text-muted-foreground leading-relaxed">
						Run a Minecraft server on this PC for you and your
						friends. BedrockNexus downloads it, keeps its settings
						and backs up its world.
					</p>
				</div>
				<Button onClick={() => setCreating(true)} size="lg">
					<HugeiconsIcon icon={Add01Icon} />
					Create a server
				</Button>
			</header>

			<div className="flex min-w-[520px] flex-[999_1_560px] flex-col gap-3">
				{servers.isPending ? (
					<Skeleton className="h-40" />
				) : list.length === 0 ? (
					<Empty className="border">
						<EmptyHeader>
							<EmptyTitle>No servers yet</EmptyTitle>
							<EmptyDescription>
								Create one in a minute: pick the version, the
								game mode and a world, and BedrockNexus does the
								rest.
							</EmptyDescription>
						</EmptyHeader>
						<Button onClick={() => setCreating(true)}>
							Create a server
						</Button>
					</Empty>
				) : (
					list.map((server) => (
						<ServerCard key={server.id} server={server} />
					))
				)}
			</div>

			<aside className="flex max-w-[340px] flex-[1_1_280px] flex-col gap-4">
				<SideCard title="How friends join">
					<ul className="flex list-disc flex-col gap-2 pl-[18px] text-[13px] text-secondary-foreground leading-snug">
						<li>
							On this PC: press Play on this server. The right
							game version opens and joins.
						</li>
						<li>
							On the same Wi-Fi: the server shows up in
							Minecraft’s Friends tab, under LAN games.
						</li>
						<li>
							From anywhere else, for now, forward the server’s
							port on your router. Joining without that is
							planned.
						</li>
					</ul>
				</SideCard>
				<SideCard title="Server software">
					<p className="text-[13px] text-secondary-foreground leading-snug">
						Bedrock Dedicated Server, Mojang’s own, runs vanilla
						Minecraft with add-ons. axolotl-pm and PowerNukkitX, for
						plugins, come later.
					</p>
				</SideCard>
			</aside>
			{creating ? (
				<CreateServerDialog onOpenChange={setCreating} open />
			) : null}
		</div>
	)
}

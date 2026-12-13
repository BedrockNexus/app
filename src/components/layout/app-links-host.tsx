import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { InstallToPicker } from '@/components/content/content-dialogs'
import { InstallButton } from '@/components/install-button'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useInstalledVersion } from '@/hooks/use-installed'
import {
	useJoin,
	usePlay,
	useSelectedVersion,
	useVersions,
} from '@/hooks/use-versions'
import type { ContentSection } from '@/lib/api/client'
import {
	contentDetailQuery,
	contentReleasesQuery,
	serverDetailQuery,
} from '@/lib/api/queries'
import { onTrayPlay, showApp } from '@/lib/app'
import { type AppLink, parseAppLink } from '@/lib/app-links'
import { isTauri } from '@/lib/native'
import { supports, versionLabel } from '@/lib/versions'
import { serverGame } from '@/pages/servers'

type Asking =
	| {
			type: 'install'
			section: ContentSection
			id: string
			version: string | null
	  }
	| { type: 'join'; id: string }

function InstallDialog({
	asking,
	onClose,
}: {
	asking: Extract<Asking, { type: 'install' }>
	onClose: () => void
}) {
	const { section, id } = asking
	const detail = useQuery(contentDetailQuery(section, id))
	const releases = useQuery(contentReleasesQuery(section, id))
	const versions = useVersions()
	const selected = useSelectedVersion()
	const [picked, setPicked] = useState<string | null>(null)
	const target =
		versions.data?.versions.find((version) => version.id === picked) ??
		selected
	const project = detail.data
	const installed = useInstalledVersion(project?.id ?? id, target?.id ?? null)
	// The page behind it says what went wrong.
	if (detail.isError) return null
	const list = releases.data ?? []
	const release = asking.version
		? list.find((item) => item.version === asking.version)
		: (list.find((item) => target && supports(item.gameVersions, target)) ??
			list[0])
	const fits =
		!release?.gameVersions.length ||
		!target ||
		supports(release.gameVersions, target)
	return (
		<Dialog onOpenChange={(open) => !open && onClose()} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						Install {project ? project.name : 'from BedrockNexus'}?
					</DialogTitle>
					<DialogDescription>
						A link on the website asked for this. Nothing is
						installed until you choose to.
					</DialogDescription>
				</DialogHeader>
				{project && !releases.isPending ? (
					<div className="flex items-center gap-3 rounded-lg border bg-card p-3">
						<ProjectIcon
							className="size-12 text-lg"
							name={project.name}
							src={project.iconUrl}
						/>
						<span className="flex min-w-0 flex-1 flex-col gap-0.5">
							<span className="truncate font-semibold">
								{project.name}{' '}
								<span className="font-mono font-normal text-muted-foreground text-xs">
									{release?.version}
								</span>
							</span>
							<InstallToPicker
								onChange={setPicked}
								value={target}
							/>
						</span>
					</div>
				) : (
					<Skeleton className="h-[74px]" />
				)}
				{asking.version && releases.data && !release ? (
					<p className="text-muted-foreground text-sm">
						Version {asking.version} isn’t available any more.
					</p>
				) : !fits && target ? (
					<p className="text-amber-300 text-sm">
						It was made for {release?.gameVersions.join(', ')} and
						may not work in {versionLabel(target)}.
					</p>
				) : null}
				<DialogFooter>
					<Button onClick={onClose} variant="outline">
						{installed && installed === release?.version
							? 'Close'
							: 'Cancel'}
					</Button>
					{project && releases.data ? (
						<InstallButton
							id={project.id}
							installedVersion={installed}
							name={project.name}
							release={release}
							section={section}
							size="default"
							versionId={target?.id ?? null}
						/>
					) : null}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

function JoinDialog({ id, onClose }: { id: string; onClose: () => void }) {
	const server = useQuery(serverDetailQuery(id))
	const versions = useVersions()
	const selected = useSelectedVersion()
	const { join, labelFor } = useJoin()
	if (server.isError) return null
	const data = server.data
	const game = data
		? serverGame(data, selected, versions.data?.versions ?? [], [])
		: null
	return (
		<Dialog onOpenChange={(open) => !open && onClose()} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						Join {data ? data.name : 'this server'}?
					</DialogTitle>
					<DialogDescription>
						{game
							? `This starts Minecraft in ${versionLabel(game)}, which the server needs.`
							: selected
								? `This starts Minecraft in ${versionLabel(selected)} and connects.`
								: 'This starts Minecraft and connects.'}
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button onClick={onClose} variant="outline">
						Cancel
					</Button>
					<Button
						disabled={!data || join.isPending}
						onClick={() => {
							if (!data) return
							join.mutate({ server: data, game })
							onClose()
						}}
					>
						{labelFor(game)}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

/** Opens bedrocknexus:// links, and plays when the tray icon asks. */
export function AppLinksHost() {
	const navigate = useNavigate()
	const [asking, setAsking] = useState<Asking | null>(null)
	const selected = useSelectedVersion()
	const play = usePlay()

	const open = (link: AppLink | null) => {
		setAsking(null)
		if (!link) {
			toast.error('This link needs a newer version of BedrockNexus')
			navigate({ to: '/' })
			return
		}
		if (link.type === 'open') return
		if (
			link.type === 'join' ||
			(link.type === 'page' && link.section === 'servers')
		) {
			navigate({ to: '/servers/$id', params: { id: link.id } })
			if (link.type === 'join') setAsking({ type: 'join', id: link.id })
			return
		}
		if (link.section === 'mods') {
			// The page has the Install button, and picks a modded version.
			navigate({ to: '/mods/$id', params: { id: link.id } })
			return
		}
		const section = link.section as ContentSection
		navigate({
			to: '/browse/$section/$id',
			params: { section, id: link.id },
		})
		if (link.type === 'install') {
			setAsking({
				type: 'install',
				section,
				id: link.id,
				version: link.version,
			})
		}
	}
	const playNow = () => {
		if (selected) {
			play.mutate(selected, { onError: () => showApp() })
		} else {
			showApp()
		}
	}
	const handlers = useRef({ open, playNow })
	handlers.current = { open, playNow }

	useEffect(() => {
		if (!isTauri()) return
		const first = (urls: string[] | null) => {
			if (urls?.[0]) handlers.current.open(parseAppLink(urls[0]))
		}
		getCurrent().then(first)
		const stops = [
			onOpenUrl(first),
			onTrayPlay(() => handlers.current.playNow()),
		]
		return () => {
			for (const stop of stops) stop.then((unlisten) => unlisten())
		}
	}, [])

	if (!asking) return null
	return asking.type === 'install' ? (
		<InstallDialog
			asking={asking}
			key={asking.id}
			onClose={() => setAsking(null)}
		/>
	) : (
		<JoinDialog
			id={asking.id}
			key={asking.id}
			onClose={() => setAsking(null)}
		/>
	)
}

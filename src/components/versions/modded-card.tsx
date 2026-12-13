import { MoreHorizontalIcon, PlayIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { openShare } from '@/components/content/content-dialogs'
import { Button } from '@/components/ui/button'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ProgressBar } from '@/components/version-progress'
import {
	CreateModdedDialog,
	DeleteModdedDialog,
	RenameModdedDialog,
} from '@/components/versions/modded-dialogs'
import { LoaderNotice, RepairNotice } from '@/components/versions/mods-tab'
import {
	useModdedInProgress,
	useModdedVersions,
	useRepairModded,
} from '@/hooks/use-modded'
import { usePlay, useVersionAction } from '@/hooks/use-versions'
import { formatBytes, formatRelative } from '@/lib/format'
import type { ModdedVersionInfo } from '@/lib/modded'
import { cn } from '@/lib/utils'
import {
	backupWorlds,
	cancelVersionInstall,
	openVersionData,
	setDefaultVersion,
	type VersionProgress,
} from '@/lib/versions'

const plural = (count: number, word: string) =>
	`${count} ${word}${count === 1 ? '' : 's'}`

export function ModdedTag() {
	return (
		<span className="rounded-sm bg-violet-400/10 px-1.5 py-0.5 font-semibold text-[11px] text-violet-300">
			Modded
		</span>
	)
}

/** What a modded version's menus offer, on its card and on its page. */
export function ModdedMenuItems({
	version,
	onRename,
	onDelete,
}: {
	version: ModdedVersionInfo
	onRename: () => void
	onDelete: () => void
}) {
	const action = useVersionAction()
	const play = usePlay()
	const repair = useRepairModded()
	return (
		<>
			<DropdownMenuItem
				onClick={() => play.mutate({ ...version, safeMode: true })}
			>
				Play once without mods
			</DropdownMenuItem>
			<DropdownMenuItem
				disabled={version.isDefault}
				onClick={() =>
					action.mutate({
						run: () => setDefaultVersion(version.id),
						done: () => `${version.modded.name} is now the default`,
						failed: 'Couldn’t change the default',
					})
				}
			>
				Set as default
			</DropdownMenuItem>
			<DropdownMenuItem
				onClick={() =>
					action.mutate({
						run: () => backupWorlds(version.id),
						done: (path) => `Worlds backed up to ${path}`,
						failed: 'Couldn’t back up worlds',
					})
				}
			>
				Back up worlds
			</DropdownMenuItem>
			<DropdownMenuItem onClick={() => openShare(version)}>
				Share as a file…
			</DropdownMenuItem>
			<DropdownMenuItem onClick={() => openVersionData(version.id)}>
				Open game data folder
			</DropdownMenuItem>
			<DropdownMenuItem
				disabled={repair.isPending}
				onClick={() => repair.mutate(version)}
			>
				Repair the mod loader
			</DropdownMenuItem>
			<DropdownMenuSeparator />
			<DropdownMenuItem onClick={onRename}>Rename…</DropdownMenuItem>
			<DropdownMenuItem onClick={onDelete} variant="destructive">
				Delete…
			</DropdownMenuItem>
		</>
	)
}

function ModdedCard({ version }: { version: ModdedVersionInfo }) {
	const play = usePlay()
	const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null)
	return (
		<article
			className={cn(
				'flex flex-wrap items-center gap-4 rounded-lg border bg-card p-4',
				version.isDefault && 'border-primary/30',
			)}
		>
			<div className="grid size-[52px] shrink-0 place-items-center rounded-lg bg-violet-400/10 font-mono text-[13px] text-violet-300">
				{version.version.split('.').slice(1).join('.')}
			</div>
			<div className="flex min-w-64 flex-1 flex-col gap-1">
				<span className="flex flex-wrap items-center gap-2">
					<Link
						className="font-bold font-display text-[17px] hover:text-primary"
						params={{ id: version.id }}
						search={{ tab: 'mods' }}
						to="/versions/$id"
					>
						{version.modded.name}
					</Link>
					{version.isDefault ? (
						<span className="rounded-sm bg-primary/15 px-1.5 py-0.5 font-semibold text-[11px] text-primary">
							Default
						</span>
					) : null}
					<ModdedTag />
				</span>
				<span className="text-[13px] text-muted-foreground">
					{[
						`Minecraft ${version.version}`,
						`LeviLamina ${version.modded.loaderVersion}`,
						plural(version.modded.mods, 'mod'),
						plural(version.worlds, 'world'),
						formatBytes(version.size),
						version.lastPlayedAt
							? `played ${formatRelative(version.lastPlayedAt)}`
							: null,
					]
						.filter(Boolean)
						.join(' · ')}
				</span>
			</div>
			<div className="flex items-center gap-2">
				<Button
					disabled={play.isPending || version.modded.needsRepair}
					onClick={() => play.mutate(version)}
					size="lg"
				>
					<HugeiconsIcon icon={PlayIcon} />
					Play
				</Button>
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<Button
								aria-label={`More for ${version.modded.name}`}
								size="icon-lg"
								variant="outline"
							/>
						}
					>
						<HugeiconsIcon icon={MoreHorizontalIcon} />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" className="w-60">
						<DropdownMenuItem
							render={
								<Link
									params={{ id: version.id }}
									search={{ tab: 'mods' }}
									to="/versions/$id"
								/>
							}
						>
							Mods, worlds and logs
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<ModdedMenuItems
							onDelete={() => setDialog('delete')}
							onRename={() => setDialog('rename')}
							version={version}
						/>
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
			<div className="flex basis-full flex-col gap-2 empty:hidden">
				<RepairNotice version={version} />
				<LoaderNotice version={version} />
			</div>
			{dialog === 'rename' ? (
				<RenameModdedDialog
					onOpenChange={() => setDialog(null)}
					version={version}
				/>
			) : null}
			{dialog === 'delete' ? (
				<DeleteModdedDialog
					onOpenChange={() => setDialog(null)}
					version={version}
				/>
			) : null}
		</article>
	)
}

/** One that's still being made. */
function MakingCard({ progress }: { progress: VersionProgress }) {
	return (
		<article className="flex flex-wrap items-center gap-4 rounded-lg border border-dashed p-4">
			<span className="flex min-w-64 flex-1 flex-col gap-2">
				<span className="font-semibold">
					Creating a modded version…
				</span>
				<ProgressBar className="max-w-96" progress={progress} />
				<span className="text-muted-foreground text-xs">
					{progress.stage === 'downloading'
						? progress.total
							? `Downloading Minecraft · ${formatBytes(progress.received)} of ${formatBytes(progress.total)}`
							: 'Downloading Minecraft…'
						: (progress.detail ?? 'Installing…')}
				</span>
			</span>
			{progress.stage === 'downloading' ? (
				<Button
					onClick={() => cancelVersionInstall(progress.id)}
					size="sm"
					variant="outline"
				>
					Cancel
				</Button>
			) : null}
		</article>
	)
}

/** The Modded group on the Versions page. */
export function ModdedSection() {
	const modded = useModdedVersions()
	const making = useModdedInProgress()
	const [creating, setCreating] = useState(false)
	return (
		<section className="mt-4 flex flex-col gap-3">
			<div className="flex flex-wrap items-end gap-3">
				<div className="flex min-w-64 flex-1 flex-col gap-0.5">
					<h2 className="font-display font-semibold text-xl">
						Modded
					</h2>
					<p className="text-muted-foreground text-sm">
						Copies of Minecraft that run LeviLamina mods, with their
						own worlds.
					</p>
				</div>
				<Button
					disabled={making.length > 0}
					onClick={() => setCreating(true)}
					variant="secondary"
				>
					Create a modded version
				</Button>
			</div>
			{modded.map((version) => (
				<ModdedCard key={version.id} version={version} />
			))}
			{making.map((progress) => (
				<MakingCard key={progress.id} progress={progress} />
			))}
			{modded.length === 0 && making.length === 0 ? (
				<p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground text-sm">
					Nothing modded yet. Your normal versions stay exactly as
					they are when you create one.
				</p>
			) : null}
			{creating ? (
				<CreateModdedDialog onOpenChange={setCreating} />
			) : null}
		</section>
	)
}

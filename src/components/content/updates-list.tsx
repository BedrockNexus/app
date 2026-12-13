import {
	Alert02Icon,
	ArrowDown01Icon,
	RefreshIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { InstallButton } from '@/components/install-button'
import { Markdown } from '@/components/markdown'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { installedQueryKey } from '@/hooks/use-install'
import type { PackUpdate } from '@/hooks/use-updates'
import { installRelease } from '@/lib/native'
import { cn } from '@/lib/utils'

/** Installs updates one after another, each into the place it lives. */
export function useUpdateAll() {
	const queryClient = useQueryClient()
	const [running, setRunning] = useState(false)
	const run = async (updates: PackUpdate[]) => {
		setRunning(true)
		let done = 0
		let worlds = 0
		for (const { place, pack, release } of updates) {
			try {
				const result = await installRelease(
					{
						section: pack.source.section,
						id: pack.source.id,
						name: pack.name,
						version: release.version,
						downloadUrl: release.downloadUrl,
						sha256: release.sha256,
					},
					place.target,
				)
				done += 1
				worlds += result.worlds
			} catch (error) {
				toast.error(`Could not update ${pack.name}`, {
					description: String(
						error instanceof Error ? error.message : error,
					),
				})
			}
		}
		setRunning(false)
		queryClient.invalidateQueries({ queryKey: installedQueryKey })
		if (done > 0) {
			toast.success(
				done === 1
					? `Updated ${updates[0].pack.name}`
					: `Updated ${done} packs`,
				{
					description: worlds
						? `${worlds} world${worlds === 1 ? ' now uses' : 's now use'} the new versions.`
						: undefined,
				},
			)
		}
	}
	return { run, running }
}

function UpdateRow({ update, first }: { update: PackUpdate; first: boolean }) {
	const [open, setOpen] = useState(false)
	const { pack, release, place } = update
	const changelog = release.changelog.trim()
	return (
		<div className={cn('flex flex-col', !first && 'border-t')}>
			<div className="flex flex-wrap items-center gap-3.5 px-4 py-3">
				<ProjectIcon
					className="size-10 text-base"
					name={pack.name}
					src={pack.icon}
				/>
				<span className="flex min-w-56 flex-1 flex-col gap-0.5">
					<span className="flex items-center gap-2">
						<Link
							className="truncate font-semibold hover:text-primary"
							params={{
								section: pack.source.section,
								id: pack.source.id,
							}}
							to="/browse/$section/$id"
						>
							{pack.name}
						</Link>
						{release.breakingChanges ? (
							<span className="flex items-center gap-1 rounded-sm bg-destructive/10 px-1.5 py-0.5 text-[11px] text-destructive">
								<HugeiconsIcon
									className="size-3"
									icon={Alert02Icon}
								/>
								Can break worlds
							</span>
						) : null}
					</span>
					<span className="truncate font-mono text-muted-foreground text-xs">
						{pack.source.version} → {release.version}
					</span>
				</span>
				{changelog ? (
					<Button
						aria-expanded={open}
						onClick={() => setOpen((value) => !value)}
						size="sm"
						variant="ghost"
					>
						What’s new
						<HugeiconsIcon
							className={cn(
								'transition-transform',
								open && 'rotate-180',
							)}
							icon={ArrowDown01Icon}
						/>
					</Button>
				) : null}
				<InstallButton
					id={pack.source.id}
					installedVersion={pack.source.version}
					name={pack.name}
					release={release}
					section={pack.source.section}
					size="default"
					variant="outline"
					versionId={place.target}
				/>
			</div>
			{open && changelog ? (
				<div className="mx-4 mb-3 max-h-72 overflow-y-auto rounded-md bg-secondary/50 px-4 py-3 text-sm">
					<Markdown>{changelog}</Markdown>
				</div>
			) : null}
		</div>
	)
}

/** Updates from every version and setup, grouped by where the packs live. */
export function UpdatesList({
	updates,
	error,
	running,
	onUpdate,
}: {
	updates: PackUpdate[]
	error: Error | null
	running: boolean
	onUpdate: (updates: PackUpdate[]) => void
}) {
	if (updates.length === 0) {
		return (
			<Empty className="border">
				<EmptyHeader>
					<EmptyTitle>
						{error
							? 'Couldn’t check for updates'
							: 'Everything is up to date'}
					</EmptyTitle>
					<EmptyDescription>
						{error
							? error.message
							: 'Updates for packs installed from BedrockNexus, in every version and setup, show up here.'}
					</EmptyDescription>
				</EmptyHeader>
			</Empty>
		)
	}
	const groups: { key: string; items: PackUpdate[] }[] = []
	for (const update of updates) {
		const key = update.place.target ?? ''
		const group = groups.find((item) => item.key === key)
		if (group) group.items.push(update)
		else groups.push({ key, items: [update] })
	}
	return (
		<div className="flex flex-col gap-5">
			{groups.map(({ key, items }) => {
				const place = items[0].place
				return (
					<section className="flex flex-col gap-2" key={key}>
						<div className="flex flex-wrap items-end gap-3">
							<span className="flex min-w-0 flex-1 flex-col">
								<h2 className="font-semibold">{place.title}</h2>
								{place.detail ? (
									<span className="truncate text-muted-foreground text-xs">
										{place.detail}
									</span>
								) : null}
							</span>
							{groups.length > 1 && items.length > 1 ? (
								<Button
									disabled={running}
									onClick={() => onUpdate(items)}
									size="sm"
									variant="outline"
								>
									<HugeiconsIcon icon={RefreshIcon} />
									Update these ({items.length})
								</Button>
							) : null}
						</div>
						<div className="overflow-hidden rounded-lg border bg-card">
							{items.map((update, index) => (
								<UpdateRow
									first={index === 0}
									key={update.pack.path}
									update={update}
								/>
							))}
						</div>
					</section>
				)
			})}
		</div>
	)
}

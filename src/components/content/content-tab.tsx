import {
	ArrowDown01Icon,
	ArrowUp01Icon,
	Cancel01Icon,
	PlusSignIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { openWorldPacks } from '@/components/content/content-dialogs'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { installedQueryKey } from '@/hooks/use-install'
import { useInstalledPacks } from '@/hooks/use-installed'
import { useVersions } from '@/hooks/use-versions'
import {
	getGlobalOrder,
	type InstalledPack,
	isTauri,
	setGlobalOrder,
} from '@/lib/native'
import { cn } from '@/lib/utils'
import { listWorlds, type VersionInfo, type WorldInfo } from '@/lib/versions'
import { PacksTab } from '@/pages/library'

function Section({
	title,
	description,
	action,
	children,
}: {
	title: string
	description?: string
	action?: React.ReactNode
	children: React.ReactNode
}) {
	return (
		<section className="flex flex-col gap-2.5">
			<div className="flex flex-wrap items-end gap-3">
				<div className="flex min-w-0 flex-1 flex-col gap-0.5">
					<h2 className="font-display font-semibold text-lg">
						{title}
					</h2>
					{description ? (
						<p className="text-muted-foreground text-sm">
							{description}
						</p>
					) : null}
				</div>
				{action}
			</div>
			{children}
		</section>
	)
}

/** Packs, worlds and global resource packs of one version or setup. */
export function ContentTab({
	setup,
	rows,
}: {
	setup: VersionInfo
	rows: VersionInfo[]
}) {
	const installed = useInstalledPacks(setup.id)
	return (
		<div className="flex flex-col gap-8">
			<WorldsSection packs={installed.data ?? []} setup={setup} />
			<GlobalPacksSection packs={installed.data ?? []} setup={setup} />
			<Section
				description="Everything installed here, with how many worlds use each one."
				title="Installed packs"
			>
				<PacksTab onlyUpdates={false} version={setup} versions={rows} />
			</Section>
		</div>
	)
}

// --- Worlds and the packs they use --------------------------------------------

function WorldsSection({
	setup,
	packs,
}: {
	setup: VersionInfo
	packs: InstalledPack[]
}) {
	const worlds = useQuery({
		queryKey: ['worlds', setup.id],
		queryFn: () => listWorlds(setup.id),
		enabled: isTauri(),
	})
	const list = worlds.data ?? []
	return (
		<Section
			description="Add-ons only work in the worlds they’re turned on in."
			title="Packs in each world"
		>
			{worlds.isPending ? (
				<Skeleton className="h-28" />
			) : list.length === 0 ? (
				<p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground text-sm">
					No worlds yet. Create one in Minecraft, then turn packs on
					for it here.
				</p>
			) : (
				<div className="overflow-hidden rounded-lg border bg-card">
					{list.map((world, index) => (
						<WorldPacksRow
							first={index === 0}
							key={world.folder}
							packs={packs}
							setup={setup}
							world={world}
						/>
					))}
				</div>
			)}
		</Section>
	)
}

function WorldPacksRow({
	setup,
	world,
	packs,
	first,
}: {
	setup: VersionInfo
	world: WorldInfo
	packs: InstalledPack[]
	first: boolean
}) {
	const byId = new Map(packs.map((pack) => [pack.uuid, pack]))
	const used = world.packIds
		.map((id) => byId.get(id))
		.filter((pack): pack is InstalledPack => Boolean(pack))
	const missing = world.packIds.filter(
		(id) => !byId.has(id) && !world.ownPackIds.includes(id),
	).length
	const shown = used.slice(0, 4)
	return (
		<div
			className={cn(
				'flex flex-wrap items-center gap-3.5 px-4 py-3',
				!first && 'border-t',
			)}
		>
			<ProjectIcon
				className="size-10"
				name={world.name}
				src={world.icon}
			/>
			<span className="flex min-w-48 flex-1 flex-col gap-1.5">
				<span className="font-semibold">{world.name}</span>
				<span className="flex flex-wrap gap-1.5">
					{shown.map((pack) => (
						<span
							className="max-w-48 truncate rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground"
							key={pack.uuid}
						>
							{pack.name}
						</span>
					))}
					{used.length > shown.length ? (
						<span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">
							+{used.length - shown.length}
						</span>
					) : null}
					{world.ownPackIds.length ? (
						<span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">
							{world.ownPackIds.length} inside the world
						</span>
					) : null}
					{missing ? (
						<span className="rounded-sm bg-destructive/10 px-1.5 py-0.5 font-semibold text-[11px] text-destructive">
							{missing} missing
						</span>
					) : null}
					{!used.length && !missing && !world.ownPackIds.length ? (
						<span className="text-muted-foreground text-xs">
							No packs
						</span>
					) : null}
				</span>
			</span>
			<Button
				onClick={() => openWorldPacks(setup.id, world.folder)}
				size="sm"
				variant="outline"
			>
				Packs…
			</Button>
		</div>
	)
}

// --- Global resource packs ----------------------------------------------------

function GlobalPacksSection({
	setup,
	packs,
}: {
	setup: VersionInfo
	packs: InstalledPack[]
}) {
	const queryClient = useQueryClient()
	const running = Boolean(useVersions().data?.running)
	const queryKey = [...installedQueryKey, 'global-order', setup.id]
	const order = useQuery({
		queryKey,
		queryFn: () => getGlobalOrder(setup.id),
		enabled: isTauri(),
	})
	const save = useMutation({
		mutationFn: (uuids: string[]) => setGlobalOrder(uuids, setup.id),
		onMutate: (uuids) => queryClient.setQueryData(queryKey, uuids),
		onError: (error) =>
			toast.error('Couldn’t change the global packs', {
				description: String(error),
			}),
		onSettled: () =>
			queryClient.invalidateQueries({ queryKey: installedQueryKey }),
	})
	const byId = new Map(packs.map((pack) => [pack.uuid, pack]))
	const ids = (order.data ?? []).filter((id) => byId.has(id))
	const addable = packs.filter(
		(pack) => pack.kind === 'resource' && !ids.includes(pack.uuid),
	)
	const move = (index: number, by: number) => {
		const next = [...ids]
		const [item] = next.splice(index, 1)
		next.splice(index + by, 0, item)
		save.mutate(next)
	}
	const disabled = save.isPending || running

	return (
		<Section
			action={
				addable.length ? (
					<DropdownMenu>
						<DropdownMenuTrigger
							render={
								<Button
									disabled={disabled}
									size="sm"
									variant="outline"
								/>
							}
						>
							<HugeiconsIcon icon={PlusSignIcon} />
							Add a resource pack
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" className="w-64">
							{addable.map((pack) => (
								<DropdownMenuItem
									key={pack.uuid}
									onClick={() =>
										save.mutate([pack.uuid, ...ids])
									}
								>
									{pack.name}
								</DropdownMenuItem>
							))}
						</DropdownMenuContent>
					</DropdownMenu>
				) : null
			}
			description={
				running
					? 'Close Minecraft to change these; it rewrites the list while it runs.'
					: 'On in every world. The top pack wins where packs change the same thing.'
			}
			title="Global resource packs"
		>
			{order.isPending ? (
				<Skeleton className="h-16" />
			) : ids.length === 0 ? (
				<p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground text-sm">
					{addable.length
						? 'None yet. Add a resource pack to use it in every world.'
						: 'Install a resource pack to use it in every world.'}
				</p>
			) : (
				<ol className="overflow-hidden rounded-lg border bg-card">
					{ids.map((id, index) => {
						const pack = byId.get(id) as InstalledPack
						return (
							<li
								className={cn(
									'flex items-center gap-3 px-4 py-2.5',
									index > 0 && 'border-t',
								)}
								key={id}
							>
								<span className="w-5 text-center font-mono text-muted-foreground text-xs">
									{index + 1}
								</span>
								<ProjectIcon
									className="size-9 text-sm"
									name={pack.name}
									src={pack.icon}
								/>
								<span className="flex min-w-0 flex-1 flex-col">
									<span className="truncate font-medium">
										{pack.name}
									</span>
									<span className="text-muted-foreground text-xs">
										v{pack.version}
									</span>
								</span>
								<Button
									aria-label={`Move ${pack.name} up`}
									disabled={disabled || index === 0}
									onClick={() => move(index, -1)}
									size="icon-sm"
									variant="ghost"
								>
									<HugeiconsIcon icon={ArrowUp01Icon} />
								</Button>
								<Button
									aria-label={`Move ${pack.name} down`}
									disabled={
										disabled || index === ids.length - 1
									}
									onClick={() => move(index, 1)}
									size="icon-sm"
									variant="ghost"
								>
									<HugeiconsIcon icon={ArrowDown01Icon} />
								</Button>
								<Button
									aria-label={`Stop using ${pack.name} in every world`}
									disabled={disabled}
									onClick={() =>
										save.mutate(
											ids.filter((item) => item !== id),
										)
									}
									size="icon-sm"
									variant="ghost"
								>
									<HugeiconsIcon icon={Cancel01Icon} />
								</Button>
							</li>
						)
					})}
				</ol>
			)}
		</Section>
	)
}

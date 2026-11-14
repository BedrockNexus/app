import {
	Delete02Icon,
	Folder01Icon,
	RefreshIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { toast } from 'sonner'
import { InstallButton } from '@/components/install-button'
import { PageHeader } from '@/components/page-header'
import { ProjectIcon } from '@/components/project-card'
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { installedQueryKey } from '@/hooks/use-install'
import { useInstalledPacks } from '@/hooks/use-installed'
import { api, type ContentSection, unwrap } from '@/lib/api/client'
import {
	type InstalledPack,
	isTauri,
	type PackKind,
	revealPath,
	uninstallPack,
} from '@/lib/native'

const KIND_LABELS: Record<PackKind, string> = {
	behavior: 'Behavior pack',
	resource: 'Resource pack',
	skin: 'Skin pack',
}

/** Latest releases for everything this app installed, via POST /v1/updates. */
function useUpdates(packs: InstalledPack[] | undefined) {
	const sources = new Map<
		string,
		{ section: ContentSection; version: string }
	>()
	for (const pack of packs ?? []) {
		if (pack.source) {
			sources.set(pack.source.id, {
				section: pack.source.section,
				version: pack.source.version,
			})
		}
	}
	const items = [...sources].map(([id, source]) => ({ id, ...source }))
	return useQuery({
		queryKey: ['updates', items],
		enabled: items.length > 0,
		queryFn: async () =>
			unwrap(
				await api.POST('/v1/updates', {
					body: { items: items.slice(0, 100) },
				}),
			).data,
	})
}

/** Which listing each manually installed pack came from, via POST /v1/packs/lookup. */
function usePackLookup(packs: InstalledPack[] | undefined) {
	const uuids = (packs ?? [])
		.filter((pack) => !pack.source)
		.map((pack) => pack.uuid)
		.slice(0, 100)
	return useQuery({
		queryKey: ['pack-lookup', uuids],
		enabled: uuids.length > 0,
		staleTime: 10 * 60 * 1000,
		queryFn: async () =>
			unwrap(await api.POST('/v1/packs/lookup', { body: { uuids } }))
				.data,
	})
}

function RemoveButton({ pack }: { pack: InstalledPack }) {
	const queryClient = useQueryClient()
	const remove = useMutation({
		mutationFn: () => uninstallPack(pack.path),
		onSuccess: () => {
			toast.success(`Removed ${pack.name}`)
			queryClient.invalidateQueries({ queryKey: installedQueryKey })
		},
		onError: (error) =>
			toast.error(`Could not remove ${pack.name}`, {
				description: String(error),
			}),
	})
	return (
		<AlertDialog>
			<AlertDialogTrigger
				render={
					<Button
						aria-label={`Remove ${pack.name}`}
						disabled={remove.isPending}
						size="icon"
						variant="ghost"
					/>
				}
			>
				<HugeiconsIcon icon={Delete02Icon} />
			</AlertDialogTrigger>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>Remove {pack.name}?</AlertDialogTitle>
					<AlertDialogDescription>
						This deletes the pack folder from Minecraft. Worlds that
						use it will ask for it again when you open them.
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction
						onClick={() => remove.mutate()}
						variant="destructive"
					>
						Remove
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	)
}

export function InstalledPage() {
	const packs = useInstalledPacks()
	const updates = useUpdates(packs.data)
	const lookup = usePackLookup(packs.data)

	const updateFor = (id: string) =>
		updates.data?.find((item) => item.id === id)
	const listingFor = (uuid: string) =>
		lookup.data?.find((item) => item.uuid === uuid && item.found)

	const updateCount =
		updates.data?.filter(
			(item) =>
				item.found &&
				item.latestVersion &&
				item.latestVersion !== item.installedVersion,
		).length ?? 0

	return (
		<div>
			<PageHeader
				description="Packs in your Minecraft folder, including ones you added yourself."
				title="Installed"
			>
				<div className="flex items-center gap-2">
					<Button
						disabled={packs.isFetching}
						onClick={() => packs.refetch()}
						variant="outline"
					>
						<HugeiconsIcon icon={RefreshIcon} />
						Rescan
					</Button>
					{updateCount > 0 ? (
						<Badge>
							{updateCount} update{updateCount === 1 ? '' : 's'}{' '}
							available
						</Badge>
					) : null}
				</div>
			</PageHeader>

			<div className="flex flex-col gap-2 px-8 py-6">
				{!isTauri() ? (
					<Empty>
						<EmptyHeader>
							<EmptyTitle>Open the desktop app</EmptyTitle>
							<EmptyDescription>
								Installed packs are read from your Minecraft
								folder, which only the desktop app can see.
							</EmptyDescription>
						</EmptyHeader>
					</Empty>
				) : packs.isPending ? (
					Array.from({ length: 5 }, (_, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
						<Skeleton className="h-20" key={index} />
					))
				) : packs.isError ? (
					<Empty>
						<EmptyHeader>
							<EmptyTitle>Couldn't read your packs</EmptyTitle>
							<EmptyDescription>
								{String(packs.error)}
							</EmptyDescription>
						</EmptyHeader>
					</Empty>
				) : packs.data.length === 0 ? (
					<Empty>
						<EmptyHeader>
							<EmptyTitle>No packs yet</EmptyTitle>
							<EmptyDescription>
								Packs you install from BedrockNexus, or add to
								Minecraft yourself, show up here.
							</EmptyDescription>
						</EmptyHeader>
					</Empty>
				) : (
					packs.data.map((pack) => {
						const update = pack.source
							? updateFor(pack.source.id)
							: undefined
						const listing = listingFor(pack.uuid)
						const linkTo = pack.source
							? {
									section: pack.source.section,
									id: pack.source.id,
								}
							: listing?.id && listing.section
								? {
										section:
											listing.section as ContentSection,
										id: listing.id,
									}
								: null
						return (
							<div
								className="flex items-center gap-4 rounded-lg border bg-card px-4 py-3"
								key={pack.path}
							>
								<ProjectIcon
									className="size-12 text-lg"
									name={pack.name}
									src={pack.icon}
								/>
								<div className="flex min-w-0 flex-1 flex-col gap-0.5">
									<div className="flex items-center gap-2">
										{linkTo ? (
											<Link
												className="truncate font-semibold hover:text-primary"
												params={linkTo}
												to="/browse/$section/$id"
											>
												{pack.name}
											</Link>
										) : (
											<span className="truncate font-semibold">
												{pack.name}
											</span>
										)}
										<Badge variant="secondary">
											{KIND_LABELS[pack.kind]}
										</Badge>
									</div>
									<span className="truncate text-muted-foreground text-xs">
										{pack.source
											? `Version ${pack.source.version} from BedrockNexus`
											: listing
												? `Matches ${listing.name} on BedrockNexus`
												: `Pack version ${pack.version}`}
									</span>
								</div>
								{pack.source && update?.release ? (
									<InstallButton
										id={pack.source.id}
										installedVersion={pack.source.version}
										name={pack.name}
										release={update.release}
										section={pack.source.section}
										size="default"
									/>
								) : null}
								<Button
									aria-label="Show in folder"
									onClick={() => revealPath(pack.path)}
									size="icon"
									variant="ghost"
								>
									<HugeiconsIcon icon={Folder01Icon} />
								</Button>
								<RemoveButton pack={pack} />
							</div>
						)
					})
				)}
			</div>
		</div>
	)
}

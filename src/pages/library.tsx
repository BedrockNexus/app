import {
	Bookmark02Icon,
	Delete02Icon,
	Download04Icon,
	LinkSquare02Icon,
	PlayIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import {
	useInfiniteQuery,
	useMutation,
	useQuery,
	useQueryClient,
} from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { toast } from 'sonner'
import { SignInDialog } from '@/components/account/sign-in-dialog'
import { InstallButton } from '@/components/install-button'
import { PageHeader } from '@/components/page-header'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { libraryQueryKey, useViewer } from '@/hooks/use-account'
import { useInstall } from '@/hooks/use-install'
import { useInstalledPacks } from '@/hooks/use-installed'
import {
	getLibrary,
	type LibraryItem,
	SignedOutError,
	setSaved,
} from '@/lib/account'
import { api, type ContentSection, SITE_URL, unwrap } from '@/lib/api/client'
import { openExternal } from '@/lib/open'

const isContent = (
	item: LibraryItem,
): item is LibraryItem & { section: ContentSection } =>
	item.section === 'addons' || item.section === 'resource-packs'

/** Latest releases of every saved add-on and resource pack, in one request. */
function useLatestReleases(items: LibraryItem[]) {
	const content = items
		.filter(isContent)
		.map(({ section, id }) => ({ section, id }))
		.slice(0, 100)
	return useQuery({
		queryKey: ['library-releases', content],
		enabled: content.length > 0,
		queryFn: async () =>
			unwrap(await api.POST('/v1/updates', { body: { items: content } }))
				.data,
	})
}

function RemoveButton({ item }: { item: LibraryItem }) {
	const queryClient = useQueryClient()
	const remove = useMutation({
		mutationFn: () =>
			setSaved(
				item.section as Exclude<typeof item.section, 'plugins'>,
				item.id,
				false,
			),
		onSuccess: () => {
			queryClient.invalidateQueries({ queryKey: libraryQueryKey })
			toast.success(`Removed ${item.name} from your library`)
		},
		onError: (error) =>
			toast.error('Could not update your library', {
				description: error.message,
			}),
	})
	if (item.section === 'plugins') {
		return null
	}
	return (
		<Button
			aria-label={`Remove ${item.name} from your library`}
			disabled={remove.isPending}
			onClick={() => remove.mutate()}
			size="icon"
			variant="ghost"
		>
			<HugeiconsIcon icon={Delete02Icon} />
		</Button>
	)
}

/** Servers carry their address in the catalog, so look it up for the button. */
function ServerActions({ item }: { item: LibraryItem }) {
	const server = useQuery({
		queryKey: ['server', item.id],
		staleTime: 5 * 60 * 1000,
		queryFn: async () =>
			unwrap(
				await api.GET('/v1/servers/{reference}', {
					params: { path: { reference: item.id } },
				}),
			).data,
	})
	return (
		<>
			<Button
				disabled={!server.data}
				onClick={() => {
					const data = server.data
					if (data) {
						openExternal(
							`minecraft://?addExternalServer=${encodeURIComponent(data.name)}|${data.address.host}:${data.address.port}`,
						)
					}
				}}
				variant="outline"
			>
				<HugeiconsIcon icon={PlayIcon} />
				Add to Minecraft
			</Button>
			{server.data ? (
				<Button
					aria-label="Open on BedrockNexus"
					onClick={() => openExternal(server.data.url)}
					size="icon"
					variant="ghost"
				>
					<HugeiconsIcon icon={LinkSquare02Icon} />
				</Button>
			) : null}
		</>
	)
}

function Row({
	item,
	release,
	installedVersion,
}: {
	item: LibraryItem
	release: Parameters<typeof InstallButton>[0]['release']
	installedVersion: string | null
}) {
	const name = isContent(item) ? (
		<Link
			className="truncate font-semibold hover:text-primary"
			params={{ section: item.section, id: item.id }}
			to="/browse/$section/$id"
		>
			{item.name}
		</Link>
	) : item.section === 'servers' ? (
		<Link
			className="truncate font-semibold hover:text-primary"
			params={{ id: item.id }}
			to="/servers/$id"
		>
			{item.name}
		</Link>
	) : (
		<span className="truncate font-semibold">{item.name}</span>
	)
	return (
		<div className="flex items-center gap-4 rounded-lg border bg-card px-4 py-3">
			<ProjectIcon
				className="size-12 text-lg"
				name={item.name}
				src={item.iconUrl}
			/>
			<div className="flex min-w-0 flex-1 flex-col gap-0.5">
				{name}
				<span className="truncate text-muted-foreground text-xs">
					{[
						item.ownerName ? `by ${item.ownerName}` : null,
						item.summary,
					]
						.filter(Boolean)
						.join(' · ')}
				</span>
			</div>
			{isContent(item) ? (
				<InstallButton
					id={item.id}
					installedVersion={installedVersion}
					name={item.name}
					release={release}
					section={item.section}
					size="default"
					variant="outline"
				/>
			) : item.section === 'servers' ? (
				<ServerActions item={item} />
			) : (
				<Button
					onClick={() =>
						openExternal(
							`${SITE_URL}/plugins/${encodeURIComponent(item.id)}`,
						)
					}
					variant="outline"
				>
					<HugeiconsIcon icon={LinkSquare02Icon} />
					View plugin
				</Button>
			)}
			<RemoveButton item={item} />
		</div>
	)
}

export function LibraryPage() {
	const viewer = useViewer()
	const [signingIn, setSigningIn] = useState(false)
	const signedIn = Boolean(viewer.data)

	const library = useInfiniteQuery({
		queryKey: libraryQueryKey,
		enabled: signedIn,
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => getLibrary(pageParam),
		getNextPageParam: (last) =>
			last.pagination.hasMore
				? (last.pagination.nextCursor ?? undefined)
				: undefined,
	})
	const items = library.data?.pages.flatMap((page) => page.data) ?? []
	const releases = useLatestReleases(items)
	const installed = useInstalledPacks()
	const install = useInstall()
	const [installingAll, setInstallingAll] = useState(false)

	const installedVersion = (id: string) =>
		installed.data?.find((pack) => pack.source?.id === id)?.source
			?.version ?? null
	const releaseFor = (id: string) =>
		releases.data?.find((update) => update.id === id)?.release ?? null

	const pending = items.filter(isContent).filter((item) => {
		const release = releaseFor(item.id)
		return (
			release?.downloadUrl &&
			installedVersion(item.id) !== release.version
		)
	})

	const installAll = async () => {
		setInstallingAll(true)
		for (const item of pending) {
			const release = releaseFor(item.id)
			if (!release?.downloadUrl) {
				continue
			}
			try {
				await install.mutateAsync({
					section: item.section,
					id: item.id,
					name: item.name,
					version: release.version,
					downloadUrl: release.downloadUrl,
					sha256: release.sha256,
				})
			} catch {
				// useInstall already showed why; carry on with the rest.
			}
		}
		setInstallingAll(false)
	}

	return (
		<div>
			<PageHeader
				description="Everything you saved on BedrockNexus, ready to install."
				title="Library"
			>
				{signedIn && pending.length > 0 ? (
					<div>
						<Button disabled={installingAll} onClick={installAll}>
							<HugeiconsIcon icon={Download04Icon} />
							{installingAll
								? 'Installing…'
								: `Install all (${pending.length})`}
						</Button>
					</div>
				) : null}
			</PageHeader>

			<div className="flex flex-col gap-2 px-8 py-6">
				{viewer.isPending ? (
					<Skeleton className="h-20" />
				) : !signedIn ? (
					<Empty>
						<EmptyHeader>
							<EmptyMedia variant="icon">
								<HugeiconsIcon icon={Bookmark02Icon} />
							</EmptyMedia>
							<EmptyTitle>Sign in to see your library</EmptyTitle>
							<EmptyDescription>
								Save add-ons, resource packs and servers on
								BedrockNexus or here, then install them in one
								click.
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
				) : library.isPending ? (
					Array.from({ length: 4 }, (_, index) => (
						// biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
						<Skeleton className="h-20" key={index} />
					))
				) : library.isError ? (
					<Empty>
						<EmptyHeader>
							<EmptyTitle>Couldn't load your library</EmptyTitle>
							<EmptyDescription>
								{library.error instanceof SignedOutError
									? 'Sign in again to continue.'
									: library.error.message}
							</EmptyDescription>
						</EmptyHeader>
						<Button
							onClick={() => library.refetch()}
							variant="outline"
						>
							Try again
						</Button>
					</Empty>
				) : items.length === 0 ? (
					<Empty>
						<EmptyHeader>
							<EmptyMedia variant="icon">
								<HugeiconsIcon icon={Bookmark02Icon} />
							</EmptyMedia>
							<EmptyTitle>Your library is empty</EmptyTitle>
							<EmptyDescription>
								Use the bookmark button on any add-on or
								resource pack to save it here.
							</EmptyDescription>
						</EmptyHeader>
					</Empty>
				) : (
					<>
						{items.map((item) => (
							<Row
								installedVersion={installedVersion(item.id)}
								item={item}
								key={`${item.section}:${item.id}`}
								release={releaseFor(item.id)}
							/>
						))}
						{library.hasNextPage ? (
							<Button
								className="self-center"
								disabled={library.isFetchingNextPage}
								onClick={() => library.fetchNextPage()}
								variant="outline"
							>
								{library.isFetchingNextPage
									? 'Loading…'
									: 'Load more'}
							</Button>
						) : null}
					</>
				)}
			</div>
		</div>
	)
}

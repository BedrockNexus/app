import {
	ArrowLeft02Icon,
	BookOpen01Icon,
	Bug01Icon,
	Clock01Icon,
	CubeIcon,
	DiscordIcon,
	FavouriteIcon,
	GlobeIcon,
	LinkSquare02Icon,
	SourceCodeIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import {
	DetailMissing,
	DetailTabs,
	ExternalLinks,
	KeyValue,
	OwnerCard,
	ownerUrl,
	RatingLabel,
	SideCard,
	TagChip,
} from '@/components/detail/parts'
import { FilterSelect } from '@/components/filter-select'
import { Markdown } from '@/components/markdown'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ModInstallButton } from '@/components/versions/mod-install-button'
import { useModdedVersions } from '@/hooks/use-modded'
import { useSelectedVersion } from '@/hooks/use-versions'
import { isMissing } from '@/lib/api/client'
import { modDetailQuery, modReleasesQuery } from '@/lib/api/queries'
import { formatBytes, formatRelative } from '@/lib/format'
import {
	clientFile,
	type ModDetail,
	type ModdedVersionInfo,
	type ModRelease,
	releaseFor,
} from '@/lib/modded'
import { openExternal } from '@/lib/open'
import { type ModPageTab, modRoute } from '@/router'

function BackLink() {
	return (
		<Link
			className="inline-flex w-fit items-center gap-1.5 text-muted-foreground text-sm hover:text-foreground"
			to="/mods"
		>
			<HugeiconsIcon className="size-4" icon={ArrowLeft02Icon} />
			Mods
		</Link>
	)
}

/** The modded version to install into: the picked one, else one it runs on. */
function useTarget(releases: ModRelease[] | undefined) {
	const modded = useModdedVersions()
	const selected = useSelectedVersion()
	const [picked, setPicked] = useState<string | null>(null)
	const target =
		modded.find((version) => version.id === picked) ??
		modded.find((version) => version.id === selected?.id) ??
		modded.find((version) => releaseFor(releases, version)) ??
		modded[0] ??
		null
	return { modded, target, setPicked }
}

function Install({
	mod,
	releases,
	modded,
	target,
	onTarget,
}: {
	mod: ModDetail
	releases: ModRelease[] | undefined
	modded: ModdedVersionInfo[]
	target: ModdedVersionInfo | null
	onTarget: (id: string) => void
}) {
	const newest = releases?.find(clientFile) ?? null
	const release = target ? releaseFor(releases, target) : newest
	const site = (
		<Button
			aria-label="Open on BedrockNexus"
			onClick={() => openExternal(mod.url)}
			size="icon-xl"
			variant="outline"
		>
			<HugeiconsIcon icon={LinkSquare02Icon} />
		</Button>
	)
	const note = 'text-center text-muted-foreground text-xs'
	if (releases && !newest) {
		return (
			<>
				<div className="flex gap-2">
					<Button
						className="min-w-0 flex-1"
						disabled
						size="xl"
						variant="secondary"
					>
						Only for servers
					</Button>
					{site}
				</div>
				<p className={note}>
					It runs on Bedrock Dedicated Server, not in the game.
				</p>
			</>
		)
	}
	return (
		<>
			<div className="flex gap-2">
				{releases ? (
					<ModInstallButton
						className="min-w-0 flex-1"
						id={mod.id}
						name={mod.name}
						release={release}
						target={target}
					/>
				) : (
					<Skeleton className="h-11 flex-1" />
				)}
				{site}
			</div>
			{target && modded.length > 1 ? (
				<FilterSelect
					className="w-full"
					label="Install to"
					onChange={(id) => id && onTarget(id)}
					options={modded.map((version) => ({
						value: version.id,
						label: `${version.modded.name} (${version.version})`,
					}))}
					value={target.id}
				/>
			) : (
				<p className={note}>
					{target
						? `Installs to ${target.modded.name}`
						: 'Mods run in a modded version, with its own worlds.'}
				</p>
			)}
			{target && releases && !release && newest?.gameVersions.length ? (
				<p className={note}>
					It runs on {newest.gameVersions.join(', ')}.{' '}
					<Link
						className="text-highlight hover:underline"
						search={{ tab: 'installed' }}
						to="/versions"
					>
						Your modded versions
					</Link>
				</p>
			) : null}
		</>
	)
}

function Hero({
	mod,
	children,
}: {
	mod: ModDetail
	children: React.ReactNode
}) {
	const owner = mod.owner
	const profile = owner ? ownerUrl(owner) : null
	return (
		<section className="border-b bg-surface-sunken">
			<div className="flex flex-col gap-5 px-8 pt-5 pb-8">
				<BackLink />
				<div className="flex flex-wrap items-center gap-6">
					<div className="tile-bevel grid size-32 shrink-0 place-items-center overflow-hidden rounded-md bg-stone text-white">
						{mod.iconUrl ? (
							<img
								alt=""
								className="size-full object-cover"
								draggable={false}
								src={mod.iconUrl}
							/>
						) : (
							<HugeiconsIcon
								aria-hidden
								className="size-14"
								icon={CubeIcon}
							/>
						)}
					</div>
					<div className="flex min-w-0 flex-[1_1_24rem] flex-col gap-2.5">
						<p className="eyebrow">{mod.loader.name} mod</p>
						<h1 className="font-bold text-[clamp(2rem,4vw,3.25rem)] leading-none">
							{mod.name}
						</h1>
						{mod.summary ? (
							<p
								className="max-w-2xl text-[17px] text-muted-foreground"
								data-selectable
							>
								{mod.summary}
							</p>
						) : null}
						<div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-muted-foreground text-sm">
							{owner?.displayName ? (
								<span>
									by{' '}
									<button
										className="font-semibold text-ember-text hover:text-foreground disabled:pointer-events-none"
										disabled={!profile}
										onClick={() =>
											profile && openExternal(profile)
										}
										type="button"
									>
										{owner.displayName}
									</button>
								</span>
							) : null}
							<RatingLabel
								averageRating={mod.stats.averageRating}
								className="text-sm"
								reviewCount={mod.stats.reviews}
							/>
							{mod.updatedAt ? (
								<span className="inline-flex items-center gap-1.5">
									<HugeiconsIcon
										aria-hidden
										className="size-4"
										icon={Clock01Icon}
									/>
									Updated {formatRelative(mod.updatedAt)}
								</span>
							) : null}
						</div>
					</div>
					<div className="flex w-full flex-col gap-2.5 xl:w-72">
						{children}
					</div>
				</div>
			</div>
		</section>
	)
}

function Releases({
	mod,
	releases,
	target,
}: {
	mod: ModDetail
	releases: ModRelease[] | undefined
	target: ModdedVersionInfo | null
}) {
	if (!releases) return <Skeleton className="h-64" />
	if (!releases.length) {
		return (
			<p className="rounded-md border border-dashed p-8 text-center text-muted-foreground">
				No public versions are available.
			</p>
		)
	}
	return (
		<div className="flex flex-col gap-3">
			{releases.map((release) => (
				<article
					className="flex flex-col gap-3 rounded-md border bg-card p-4"
					key={release.version}
				>
					<div className="flex flex-wrap items-center gap-3">
						<div className="flex min-w-48 flex-1 flex-col gap-1">
							<span className="flex flex-wrap items-center gap-2">
								<span className="font-mono font-semibold">
									{release.version}
								</span>
								{release.verifiedBuild ? (
									<Badge variant="secondary">
										Verified build
									</Badge>
								) : null}
								{release.gameVersions.map((version) => (
									<Badge key={version} variant="outline">
										{version}
									</Badge>
								))}
							</span>
							<span className="text-muted-foreground text-xs">
								{[
									release.publishedAt
										? formatRelative(release.publishedAt)
										: null,
									formatBytes(clientFile(release)?.fileSize),
								]
									.filter(Boolean)
									.join(' · ')}
							</span>
						</div>
						{target ? (
							<ModInstallButton
								className="w-44"
								id={mod.id}
								name={mod.name}
								release={release}
								size="default"
								target={target}
								variant="outline"
							/>
						) : null}
					</div>
					{release.changelog.trim() ? (
						<div className="border-t pt-3">
							<Markdown>{release.changelog}</Markdown>
						</div>
					) : null}
				</article>
			))}
		</div>
	)
}

function Sidebar({
	mod,
	releases,
}: {
	mod: ModDetail
	releases: ModRelease[] | undefined
}) {
	const newest = releases?.find(clientFile)
	return (
		<aside className="flex min-w-0 flex-col gap-4">
			<SideCard title="Compatibility">
				{newest?.gameVersions.length ? (
					<div className="flex flex-wrap gap-1.5">
						{newest.gameVersions.map((version) => (
							<TagChip key={version}>Bedrock {version}</TagChip>
						))}
					</div>
				) : (
					<p className="text-muted-foreground text-sm">
						No compatibility info yet
					</p>
				)}
			</SideCard>
			{mod.categories.length > 0 ? (
				<SideCard title="Categories">
					<div className="flex flex-wrap gap-1.5">
						{mod.categories.map((category) => (
							<TagChip key={category.slug}>
								{category.name}
							</TagChip>
						))}
					</div>
				</SideCard>
			) : null}
			<ExternalLinks
				links={[
					{
						label: 'Source code',
						href: mod.repository.url,
						icon: SourceCodeIcon,
					},
					{
						label: 'Issue tracker',
						href: mod.links.issues,
						icon: Bug01Icon,
					},
					{
						label: 'Website',
						href: mod.links.website,
						icon: GlobeIcon,
					},
					{
						label: 'Wiki',
						href: mod.links.wiki,
						icon: BookOpen01Icon,
					},
					{
						label: 'Discord',
						href: mod.links.discord,
						icon: DiscordIcon,
					},
					{
						label: 'Support the creator',
						href: mod.links.donation,
						icon: FavouriteIcon,
					},
				]}
			/>
			<SideCard title="Details">
				<dl>
					<KeyValue label="License">
						{mod.licenseCustom || mod.license || 'Not specified'}
					</KeyValue>
					{mod.publishedAt ? (
						<KeyValue label="Published">
							{formatRelative(mod.publishedAt)}
						</KeyValue>
					) : null}
				</dl>
			</SideCard>
			<OwnerCard owner={mod.owner} />
		</aside>
	)
}

export function ModPage() {
	const { id } = modRoute.useParams()
	const { tab } = modRoute.useSearch()
	const navigate = useNavigate({ from: modRoute.fullPath })
	const detail = useQuery(modDetailQuery(id))
	const releases = useQuery(modReleasesQuery(id))
	const { modded, target, setPicked } = useTarget(releases.data)

	if (detail.isPending) {
		return (
			<div className="flex flex-col gap-6 px-8 pt-5">
				<BackLink />
				<Skeleton className="h-40" />
				<Skeleton className="h-96" />
			</div>
		)
	}
	if (detail.isError) {
		return (
			<DetailMissing
				action={<BackLink />}
				description={detail.error.message}
				title={
					isMissing(detail.error)
						? 'Mod not found'
						: 'Couldn’t open this page'
				}
			/>
		)
	}
	const mod = detail.data
	return (
		<div>
			<Hero mod={mod}>
				<Install
					mod={mod}
					modded={modded}
					onTarget={setPicked}
					releases={releases.data}
					target={target}
				/>
			</Hero>
			<div className="grid gap-7 px-8 pt-7 pb-14 xl:grid-cols-[minmax(0,1fr)_18rem]">
				<div className="flex min-w-0 flex-col gap-6">
					<DetailTabs<ModPageTab>
						active={tab}
						label="Mod sections"
						onChange={(next) =>
							navigate({ search: { tab: next }, replace: true })
						}
						tabs={[
							{ value: 'description', label: 'Description' },
							{
								value: 'versions',
								label: 'Versions',
								count: releases.data?.length,
							},
						]}
					/>
					{tab === 'versions' ? (
						<Releases
							mod={mod}
							releases={releases.data}
							target={target}
						/>
					) : (
						<div className="max-w-3xl">
							<Markdown>
								{mod.description || mod.summary}
							</Markdown>
						</div>
					)}
				</div>
				<Sidebar mod={mod} releases={releases.data} />
			</div>
		</div>
	)
}

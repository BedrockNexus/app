import {
	ArrowLeft02Icon,
	BookOpen01Icon,
	Bug01Icon,
	Clock01Icon,
	CubeIcon,
	DiscordIcon,
	Download01Icon,
	FavouriteIcon,
	GlobeIcon,
	LinkSquare02Icon,
	PaintBrush01Icon,
	SourceCodeIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { SaveButton } from '@/components/account/save-button'
import { InstallToPicker } from '@/components/content/content-dialogs'
import { GalleryGrid } from '@/components/detail/gallery-grid'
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
import { ReleaseList } from '@/components/detail/release-list'
import { Reviews } from '@/components/detail/reviews'
import { InstallButton } from '@/components/install-button'
import { Markdown } from '@/components/markdown'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from '@/components/ui/tooltip'
import { useInstalledVersion } from '@/hooks/use-installed'
import { useSelectedVersion, useVersions } from '@/hooks/use-versions'
import {
	type ContentDetail,
	type ContentRelease,
	type ContentSection,
	isMissing,
	SECTION_LABELS,
} from '@/lib/api/client'
import {
	contentDetailQuery,
	contentGalleryQuery,
	contentReleasesQuery,
	contentReviewsQuery,
} from '@/lib/api/queries'
import { formatBytes, formatRelative } from '@/lib/format'
import { openExternal } from '@/lib/open'
import type { VersionInfo } from '@/lib/versions'
import { type ProjectTab, projectRoute } from '@/router'

const TYPE_LABELS: Record<ContentSection, string> = {
	addons: 'Add-on',
	'resource-packs': 'Resource pack',
}

const PACK_CONTENT_LABELS: Record<string, string> = {
	textures: 'Textures',
	ui: 'UI',
	sounds: 'Sounds',
	shaders: 'Shaders',
}

const dateFormat = new Intl.DateTimeFormat('en', {
	day: 'numeric',
	month: 'short',
	year: 'numeric',
})

function BackLink({ section }: { section: ContentSection }) {
	return (
		<Link
			className="inline-flex w-fit items-center gap-1.5 text-muted-foreground text-sm hover:text-foreground"
			params={{ section }}
			to="/browse/$section"
		>
			<HugeiconsIcon className="size-4" icon={ArrowLeft02Icon} />
			{SECTION_LABELS[section]}
		</Link>
	)
}

function DetailSkeleton({ section }: { section: ContentSection }) {
	return (
		<div>
			<div className="border-b bg-surface-sunken">
				<div className="flex flex-col gap-4 px-8 pt-5 pb-8">
					<BackLink section={section} />
					<div className="flex flex-wrap items-center gap-6">
						<Skeleton className="size-32" />
						<div className="flex flex-1 flex-col gap-3">
							<Skeleton className="h-4 w-40" />
							<Skeleton className="h-12 w-80 max-w-full" />
							<Skeleton className="h-5 w-full max-w-lg" />
						</div>
					</div>
				</div>
			</div>
			<div className="grid gap-7 px-8 py-7 xl:grid-cols-[minmax(0,1fr)_18rem]">
				<Skeleton className="h-96" />
				<Skeleton className="h-96" />
			</div>
		</div>
	)
}

function Hero({
	section,
	project,
	latest,
	installedVersion,
	target,
	onTargetChange,
}: {
	section: ContentSection
	project: ContentDetail
	latest: ContentRelease | undefined
	installedVersion: string | null
	/** Where Install puts it. */
	target: VersionInfo | null
	onTargetChange: (id: string) => void
}) {
	const owner = project.owner
	const profile = owner ? ownerUrl(owner) : null
	const extension = latest?.fileName?.split('.').pop()
	const releaseFacts = [
		latest ? `v${latest.version}` : null,
		extension ? `.${extension}` : null,
		formatBytes(latest?.fileSize),
		latest?.gameVersions[0] ? `Bedrock ${latest.gameVersions[0]}` : null,
	].filter(Boolean)

	return (
		<section className="border-b bg-surface-sunken">
			<div className="flex flex-col gap-5 px-8 pt-5 pb-8">
				<BackLink section={section} />
				<div className="flex flex-wrap items-center gap-6">
					<div className="tile-bevel grid size-32 shrink-0 place-items-center overflow-hidden rounded-md bg-stone text-white">
						{project.iconUrl ? (
							<img
								alt=""
								className="size-full object-cover"
								draggable={false}
								src={project.iconUrl}
							/>
						) : (
							<HugeiconsIcon
								aria-hidden
								className="size-14"
								icon={
									section === 'resource-packs'
										? PaintBrush01Icon
										: CubeIcon
								}
							/>
						)}
					</div>
					<div className="flex min-w-0 flex-[1_1_24rem] flex-col gap-2.5">
						<p className="eyebrow">{TYPE_LABELS[section]}</p>
						<h1 className="font-bold text-[clamp(2rem,4vw,3.25rem)] leading-none">
							{project.name}
						</h1>
						{project.summary ? (
							<p
								className="max-w-2xl text-[17px] text-muted-foreground"
								data-selectable
							>
								{project.summary}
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
							<span className="inline-flex items-center gap-1.5">
								<HugeiconsIcon
									aria-hidden
									className="size-4"
									icon={Download01Icon}
								/>
								<span className="font-mono text-foreground">
									{project.stats.downloads.toLocaleString()}
								</span>
								downloads
							</span>
							<RatingLabel
								averageRating={project.stats.averageRating}
								className="text-sm"
								reviewCount={project.stats.reviews}
							/>
							{project.updatedAt ? (
								<span className="inline-flex items-center gap-1.5">
									<HugeiconsIcon
										aria-hidden
										className="size-4"
										icon={Clock01Icon}
									/>
									Updated {formatRelative(project.updatedAt)}
								</span>
							) : null}
						</div>
					</div>
					<div className="flex w-full flex-col gap-2.5 xl:w-72">
						<div className="flex gap-2">
							<InstallButton
								className="min-w-0 flex-1"
								id={project.id}
								installedVersion={installedVersion}
								name={project.name}
								release={latest}
								section={section}
								versionId={target?.id ?? null}
							/>
							<SaveButton
								id={project.id}
								name={project.name}
								section={section}
							/>
							<Tooltip>
								<TooltipTrigger
									render={
										<Button
											aria-label="Open on BedrockNexus"
											onClick={() =>
												openExternal(project.url)
											}
											size="icon-xl"
											variant="outline"
										/>
									}
								>
									<HugeiconsIcon icon={LinkSquare02Icon} />
								</TooltipTrigger>
								<TooltipContent>
									Open on BedrockNexus
								</TooltipContent>
							</Tooltip>
						</div>
						{releaseFacts.length > 0 ? (
							<p className="flex flex-wrap justify-center gap-x-3 font-mono text-muted-foreground text-xs">
								{releaseFacts.map((fact) => (
									<span key={fact}>{fact}</span>
								))}
							</p>
						) : null}
						<InstallToPicker
							className="justify-center self-center"
							onChange={onTargetChange}
							value={target}
						/>
						{installedVersion ? (
							<p className="text-center font-medium text-online text-sm">
								Installed{' '}
								{installedVersion === latest?.version
									? '(latest version)'
									: `v${installedVersion}`}
							</p>
						) : null}
					</div>
				</div>
			</div>
		</section>
	)
}

function TypeDetails({ project }: { project: ContentDetail }) {
	const metadata = project.metadata
	if (!metadata) {
		return null
	}
	if ('resolution' in metadata) {
		return (
			<SideCard title="Pack details">
				<div className="flex flex-col gap-2.5">
					<div className="flex items-start justify-between gap-3 text-sm">
						<span className="text-muted-foreground">
							Resolution
						</span>
						<span className="text-right font-medium">
							{metadata.resolution}
						</span>
					</div>
					{metadata.contentTypes.length > 0 ? (
						<div className="flex flex-wrap gap-1.5 border-t pt-3">
							{metadata.contentTypes.map((type) => (
								<Badge key={type} variant="secondary">
									{PACK_CONTENT_LABELS[type] ?? type}
								</Badge>
							))}
						</div>
					) : null}
				</div>
			</SideCard>
		)
	}
	const rows = [
		[
			'Behavior pack',
			metadata.behaviorPackIncluded ? 'Included' : 'Not included',
		],
		[
			'Resource pack',
			metadata.resourcePackIncluded ? 'Included' : 'Not included',
		],
		[
			'Experiments',
			metadata.experimentalFeaturesRequired ? 'Required' : 'Not required',
		],
	]
	return (
		<SideCard title="Addon details">
			<div className="flex flex-col gap-2.5">
				{rows.map(([label, value]) => (
					<div
						className="flex items-start justify-between gap-3 text-sm"
						key={label}
					>
						<span className="text-muted-foreground">{label}</span>
						<span className="text-right font-medium">{value}</span>
					</div>
				))}
				{metadata.dependencies.length > 0 ? (
					<div className="flex flex-col gap-2 border-t pt-3">
						<p className="font-medium text-sm">Dependencies</p>
						<div className="flex flex-wrap gap-1.5">
							{metadata.dependencies.map((dependency) => {
								const url = dependency.url
								return url ? (
									<Badge
										className="cursor-pointer hover:border-ember"
										key={`${dependency.name}-${url}`}
										onClick={() => openExternal(url)}
										variant="outline"
									>
										{dependency.name}
									</Badge>
								) : (
									<Badge
										key={dependency.name}
										variant="outline"
									>
										{dependency.name}
									</Badge>
								)
							})}
						</div>
					</div>
				) : null}
			</div>
		</SideCard>
	)
}

function Sidebar({
	project,
	latest,
}: {
	project: ContentDetail
	latest: ContentRelease | undefined
}) {
	const gameVersions = latest?.gameVersions ?? project.gameVersions
	const license = project.licenseCustom || project.license
	return (
		<aside className="flex min-w-0 flex-col gap-4">
			<SideCard title="Compatibility">
				{gameVersions.length > 0 ? (
					<div className="flex flex-wrap gap-1.5">
						{gameVersions.map((version) => (
							<TagChip key={version}>Bedrock {version}</TagChip>
						))}
					</div>
				) : (
					<p className="text-muted-foreground text-sm">
						No compatibility info yet
					</p>
				)}
			</SideCard>

			<TypeDetails project={project} />

			{project.categories.length > 0 ? (
				<SideCard title="Categories">
					<div className="flex flex-wrap gap-1.5">
						{project.categories.map((category) => (
							<TagChip key={category.slug}>
								{category.name}
							</TagChip>
						))}
					</div>
				</SideCard>
			) : null}

			{project.tags.length > 0 ? (
				<SideCard title="Tags">
					<div className="flex flex-wrap gap-1.5">
						{project.tags.map((tag) => (
							<TagChip key={tag}>{tag}</TagChip>
						))}
					</div>
				</SideCard>
			) : null}

			<ExternalLinks
				links={[
					{
						label: 'Source code',
						href: project.links.source,
						icon: SourceCodeIcon,
					},
					{
						label: 'Issue tracker',
						href: project.links.issues,
						icon: Bug01Icon,
					},
					{
						label: 'Website',
						href: project.links.website,
						icon: GlobeIcon,
					},
					{
						label: 'Wiki',
						href: project.links.wiki,
						icon: BookOpen01Icon,
					},
					{
						label: 'Discord',
						href: project.links.discord,
						icon: DiscordIcon,
					},
					{
						label: 'Support the creator',
						href: project.links.donation,
						icon: FavouriteIcon,
					},
				]}
			/>

			<SideCard title="Details">
				<dl>
					<KeyValue label="License">
						{license || 'Not specified'}
					</KeyValue>
					{project.publishedAt ? (
						<KeyValue label="Published">
							{dateFormat.format(new Date(project.publishedAt))}
						</KeyValue>
					) : null}
					{project.updatedAt ? (
						<KeyValue label="Updated">
							{dateFormat.format(new Date(project.updatedAt))}
						</KeyValue>
					) : null}
				</dl>
			</SideCard>

			<OwnerCard owner={project.owner} />
		</aside>
	)
}

export function ProjectPage() {
	const { section, id } = projectRoute.useParams()
	const { tab } = projectRoute.useSearch()
	const navigate = useNavigate({ from: projectRoute.fullPath })
	const detail = useQuery(contentDetailQuery(section, id))
	const releases = useQuery(contentReleasesQuery(section, id))
	const gallery = useQuery(contentGalleryQuery(section, id))
	const reviews = useQuery({
		...contentReviewsQuery(section, id),
		enabled: tab === 'reviews',
	})
	const versions = useVersions()
	const selected = useSelectedVersion()
	const [targetId, setTargetId] = useState<string | null>(null)
	const target =
		versions.data?.versions.find((version) => version.id === targetId) ??
		selected
	const installedVersion = useInstalledVersion(id, target?.id ?? null)

	if (detail.isPending) {
		return <DetailSkeleton section={section} />
	}

	if (detail.isError) {
		return (
			<DetailMissing
				action={<BackLink section={section} />}
				description={detail.error.message}
				title={
					isMissing(detail.error)
						? `${TYPE_LABELS[section]} not found`
						: 'Couldn’t open this page'
				}
			/>
		)
	}

	const project = detail.data
	const latest = releases.data?.[0]
	const setTab = (next: ProjectTab) =>
		navigate({ search: { tab: next }, replace: true })

	const content = (() => {
		switch (tab) {
			case 'gallery':
				return (
					<GalleryGrid
						emptyDescription="The creator has not added screenshots yet."
						emptyTitle="No gallery images"
						items={gallery.data}
					/>
				)
			case 'versions':
				return (
					<ReleaseList
						id={project.id}
						installedVersion={installedVersion}
						name={project.name}
						releases={releases.data}
						section={section}
						versionId={target?.id ?? null}
					/>
				)
			case 'reviews':
				return (
					<Reviews
						name={project.name}
						pageUrl={`${project.url}/reviews`}
						reviews={reviews.data?.data}
						summary={reviews.data?.summary}
					/>
				)
			default:
				return (
					<div className="max-w-3xl">
						<Markdown>
							{project.description || project.summary}
						</Markdown>
					</div>
				)
		}
	})()

	return (
		<div>
			<Hero
				installedVersion={installedVersion}
				latest={latest}
				onTargetChange={setTargetId}
				project={project}
				section={section}
				target={target}
			/>
			<div className="grid gap-7 px-8 pt-7 pb-14 xl:grid-cols-[minmax(0,1fr)_18rem]">
				<div className="flex min-w-0 flex-col gap-6">
					<DetailTabs<ProjectTab>
						active={tab}
						label={`${TYPE_LABELS[section]} sections`}
						onChange={setTab}
						tabs={[
							{ value: 'description', label: 'Description' },
							{
								value: 'gallery',
								label: 'Gallery',
								count: gallery.data?.length,
							},
							{
								value: 'versions',
								label: 'Versions',
								count: releases.data?.length,
							},
							{
								value: 'reviews',
								label: 'Reviews',
								count: project.stats.reviews,
							},
						]}
					/>
					{content}
				</div>
				<Sidebar latest={latest} project={project} />
			</div>
		</div>
	)
}

import {
	ArrowLeft02Icon,
	Download04Icon,
	LinkSquare02Icon,
	StarIcon,
	UserGroupIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { SaveButton } from '@/components/account/save-button'
import { InstallButton } from '@/components/install-button'
import { Markdown } from '@/components/markdown'
import { ProjectIcon } from '@/components/project-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useInstalledVersion } from '@/hooks/use-installed'
import { SECTION_LABELS } from '@/lib/api/client'
import { contentDetailQuery, contentReleasesQuery } from '@/lib/api/queries'
import { formatBytes, formatCount, formatRelative } from '@/lib/format'
import { openExternal } from '@/lib/open'
import { projectRoute } from '@/router'

export function ProjectPage() {
	const { section, id } = projectRoute.useParams()
	const detail = useQuery(contentDetailQuery(section, id))
	const releases = useQuery(contentReleasesQuery(section, id))
	const installedVersion = useInstalledVersion(id)

	const back = (
		<Link
			className="inline-flex items-center gap-1.5 text-muted-foreground text-sm hover:text-foreground"
			params={{ section }}
			to="/browse/$section"
		>
			<HugeiconsIcon className="size-4" icon={ArrowLeft02Icon} />
			{SECTION_LABELS[section]}
		</Link>
	)

	if (detail.isPending) {
		return (
			<div className="flex flex-col gap-4 px-8 py-6">
				{back}
				<Skeleton className="h-40" />
				<Skeleton className="h-72" />
			</div>
		)
	}

	if (detail.isError) {
		return (
			<div className="px-8 py-6">
				{back}
				<Empty>
					<EmptyHeader>
						<EmptyTitle>Couldn't load this project</EmptyTitle>
						<EmptyDescription>
							{detail.error.message}
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			</div>
		)
	}

	const project = detail.data
	const latest = releases.data?.[0]

	return (
		<div>
			<div className="relative h-44 border-ember border-b-[3px]">
				{project.bannerUrl ? (
					<img
						alt=""
						className="size-full object-cover"
						draggable={false}
						src={project.bannerUrl}
					/>
				) : (
					<div aria-hidden className="strata absolute inset-0" />
				)}
			</div>

			<div className="flex flex-col gap-6 px-8 pb-10">
				<div className="flex flex-wrap items-end gap-5">
					<ProjectIcon
						className="-mt-12 size-24 text-4xl"
						name={project.name}
						src={project.iconUrl}
					/>
					<div className="flex min-w-0 flex-[1_1_18rem] flex-col gap-1.5 pt-3">
						{back}
						<h1 className="font-bold text-3xl leading-tight">
							{project.name}
						</h1>
						<p className="text-muted-foreground">
							{project.summary}
						</p>
					</div>
					<div className="flex items-center gap-2">
						<InstallButton
							id={project.id}
							installedVersion={installedVersion}
							name={project.name}
							release={latest}
							section={section}
						/>
						<SaveButton
							id={project.id}
							name={project.name}
							section={section}
						/>
						<Button
							aria-label="Open on BedrockNexus"
							onClick={() => openExternal(project.url)}
							size="icon-xl"
							variant="outline"
						>
							<HugeiconsIcon icon={LinkSquare02Icon} />
						</Button>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-muted-foreground text-sm">
					<span className="inline-flex items-center gap-1.5">
						<HugeiconsIcon
							className="size-4"
							icon={Download04Icon}
						/>
						{formatCount(project.stats.downloads)} downloads
					</span>
					<span className="inline-flex items-center gap-1.5">
						<HugeiconsIcon
							className="size-4"
							icon={UserGroupIcon}
						/>
						{formatCount(project.stats.followers)} followers
					</span>
					{project.stats.reviews > 0 ? (
						<span className="inline-flex items-center gap-1.5">
							<HugeiconsIcon className="size-4" icon={StarIcon} />
							{project.stats.averageRating.toFixed(1)} (
							{project.stats.reviews})
						</span>
					) : null}
					{project.owner?.displayName ? (
						<span>by {project.owner.displayName}</span>
					) : null}
					{project.gameVersions.length > 0 ? (
						<span className="flex flex-wrap gap-1">
							{project.gameVersions.slice(0, 4).map((version) => (
								<Badge key={version} variant="secondary">
									{version}
								</Badge>
							))}
						</span>
					) : null}
				</div>

				<Tabs defaultValue="about">
					<TabsList>
						<TabsTrigger value="about">About</TabsTrigger>
						<TabsTrigger value="versions">
							Versions
							{releases.data ? ` (${releases.data.length})` : ''}
						</TabsTrigger>
					</TabsList>
					<TabsContent className="max-w-3xl pt-4" value="about">
						<Markdown>
							{project.description || project.summary}
						</Markdown>
					</TabsContent>
					<TabsContent className="pt-4" value="versions">
						<div className="flex flex-col divide-y rounded-lg border">
							{(releases.data ?? []).map((release) => (
								<div
									className="flex flex-wrap items-center gap-4 px-4 py-3"
									key={release.version}
								>
									<div className="flex min-w-0 flex-1 flex-col gap-0.5">
										<span className="flex items-center gap-2 font-medium">
											{release.version}
											{release.breakingChanges ? (
												<Badge variant="destructive">
													Breaking
												</Badge>
											) : null}
										</span>
										<span className="text-muted-foreground text-xs">
											{[
												formatRelative(
													release.publishedAt,
												),
												release.gameVersions.join(
													', ',
												) || null,
												formatBytes(release.fileSize),
											]
												.filter(Boolean)
												.join(' · ')}
										</span>
									</div>
									<InstallButton
										id={project.id}
										installedVersion={installedVersion}
										name={project.name}
										release={release}
										section={section}
										size="default"
										variant="outline"
									/>
								</div>
							))}
						</div>
					</TabsContent>
				</Tabs>
			</div>
		</div>
	)
}

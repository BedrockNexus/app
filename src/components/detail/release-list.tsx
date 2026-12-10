import { ArrowDown01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useState } from 'react'
import { FilterSelect } from '@/components/filter-select'
import { InstallButton } from '@/components/install-button'
import { Markdown } from '@/components/markdown'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import type { ContentRelease, ContentSection } from '@/lib/api/client'
import { formatBytes, formatCount } from '@/lib/format'
import { cn } from '@/lib/utils'

const dateFormat = new Intl.DateTimeFormat('en', {
	day: 'numeric',
	month: 'short',
	year: 'numeric',
})

function formatDate(iso: string | null) {
	return iso ? dateFormat.format(new Date(iso)) : null
}

/**
 * The website's version history (hub components/detail/release-history.tsx):
 * a game version filter, one row per release with its changelog folded
 * away, and an Install button where the website has Download.
 */
export function ReleaseList({
	section,
	id,
	name,
	releases,
	installedVersion,
	versionId,
}: {
	section: ContentSection
	id: string
	name: string
	releases: ContentRelease[] | undefined
	installedVersion: string | null
	/** The game version to install into; the one picked next to Play by default. */
	versionId?: string | null
}) {
	const [gameVersion, setGameVersion] = useState<string | null>(null)
	const [expanded, setExpanded] = useState<string | null>(null)

	if (releases === undefined) {
		return <Skeleton className="h-64 w-full" />
	}
	if (releases.length === 0) {
		return (
			<p className="rounded-md border border-dashed p-8 text-center text-muted-foreground">
				No public versions are available.
			</p>
		)
	}

	const gameVersions = [
		...new Set(releases.flatMap((release) => release.gameVersions)),
	]
	const filtered = gameVersion
		? releases.filter((release) =>
				release.gameVersions.includes(gameVersion),
			)
		: releases

	return (
		<div className="flex flex-col gap-4">
			<div className="flex flex-wrap items-center gap-3">
				<FilterSelect
					anyLabel="All game versions"
					className="min-w-44"
					label="Game version"
					onChange={setGameVersion}
					options={gameVersions.map((value) => ({
						value,
						label: value,
					}))}
					value={gameVersion}
				/>
				<span className="text-muted-foreground text-sm" role="status">
					{filtered.length}{' '}
					{filtered.length === 1 ? 'version' : 'versions'}
				</span>
			</div>

			{filtered.length === 0 ? (
				<p className="rounded-md border border-dashed p-8 text-center text-muted-foreground">
					No versions match this game version.
				</p>
			) : (
				<div className="overflow-hidden rounded-md border bg-card">
					<div className="grid grid-cols-[2.5rem_minmax(0,1.2fr)_minmax(0,1.5fr)_minmax(0,1fr)_auto] items-center gap-x-4 border-b bg-muted/40 px-3 py-2.5 font-medium text-muted-foreground text-xs">
						<span aria-hidden />
						<span>Version</span>
						<span>Game version</span>
						<span>Published</span>
						<span className="w-36 text-right">Install</span>
					</div>
					{filtered.map((release) => {
						const open = expanded === release.version
						const facts = [
							`${formatCount(release.downloads)} downloads`,
							formatBytes(release.fileSize),
						].filter(Boolean)
						return (
							<div
								className="border-b last:border-b-0"
								key={release.version}
							>
								<div className="grid grid-cols-[2.5rem_minmax(0,1.2fr)_minmax(0,1.5fr)_minmax(0,1fr)_auto] items-center gap-x-4 px-3 py-4">
									<Button
										aria-expanded={open}
										aria-label={`Toggle changelog for version ${release.version}`}
										onClick={() =>
											setExpanded(
												open ? null : release.version,
											)
										}
										size="icon-sm"
										variant="ghost"
									>
										<HugeiconsIcon
											aria-hidden
											className={cn(
												'size-4 transition-transform',
												open && 'rotate-180',
											)}
											icon={ArrowDown01Icon}
										/>
									</Button>
									<div className="flex min-w-0 flex-col gap-1">
										<span className="flex flex-wrap items-center gap-2">
											<span className="truncate font-mono font-semibold">
												{release.version}
											</span>
											{release.version ===
											releases[0]?.version ? (
												<Badge variant="secondary">
													Latest
												</Badge>
											) : null}
											{release.breakingChanges ? (
												<Badge variant="destructive">
													Breaking
												</Badge>
											) : null}
										</span>
										<span className="text-muted-foreground text-xs">
											{facts.join(' · ')}
										</span>
									</div>
									<div className="flex flex-wrap gap-1">
										{release.gameVersions.length ? (
											release.gameVersions.map(
												(value) => (
													<Badge
														key={value}
														variant="outline"
													>
														{value}
													</Badge>
												),
											)
										) : (
											<span className="text-muted-foreground text-sm">
												Not specified
											</span>
										)}
									</div>
									<span className="text-muted-foreground text-sm">
										{formatDate(release.publishedAt)}
									</span>
									<InstallButton
										className="w-36"
										id={id}
										installedVersion={installedVersion}
										name={name}
										release={release}
										section={section}
										size="default"
										variant="outline"
										versionId={versionId}
									/>
								</div>
								{open ? (
									<div className="border-t bg-surface-sunken/50 px-6 py-4">
										{release.changelog.trim() ? (
											<Markdown>
												{release.changelog}
											</Markdown>
										) : (
											<p className="text-muted-foreground text-sm">
												No changelog was provided for
												this release.
											</p>
										)}
									</div>
								) : null}
							</div>
						)
					})}
				</div>
			)}
		</div>
	)
}

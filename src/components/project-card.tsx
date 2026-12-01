import {
	Download04Icon,
	Tick02Icon,
	UserGroupIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { Link } from '@tanstack/react-router'
import type { ContentSection, ContentSummary } from '@/lib/api/client'
import { formatCount, formatRelative } from '@/lib/format'
import { cn } from '@/lib/utils'

export function ProjectIcon({
	src,
	name,
	className,
}: {
	src: string | null
	name: string
	className?: string
}) {
	return (
		<div
			className={cn(
				'tile-bevel flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-stone font-display font-bold text-muted-foreground',
				className,
			)}
		>
			{src ? (
				<img
					alt=""
					className="size-full object-cover"
					draggable={false}
					loading="lazy"
					src={src}
				/>
			) : (
				name.slice(0, 1).toUpperCase()
			)}
		</div>
	)
}

export function ProjectCard({
	section,
	item,
	installed = false,
}: {
	section: ContentSection
	item: ContentSummary
	/** Installed in the version picked next to Play. */
	installed?: boolean
}) {
	const categories = item.categories.slice(0, 2)
	return (
		<Link
			className="group flex gap-4 rounded-lg border bg-card p-4 transition-colors hover:border-input hover:bg-accent/40"
			params={{ section, id: item.id }}
			to="/browse/$section/$id"
		>
			<ProjectIcon
				className="size-16 text-2xl"
				name={item.name}
				src={item.iconUrl}
			/>
			<div className="flex min-w-0 flex-1 flex-col gap-1">
				<h3 className="truncate font-semibold text-base leading-tight group-hover:text-primary">
					{item.name}
				</h3>
				<p className="line-clamp-2 text-muted-foreground text-sm">
					{item.summary}
				</p>
				<div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pt-1.5 text-muted-foreground text-xs">
					<span className="inline-flex items-center gap-1">
						<HugeiconsIcon
							className="size-3.5"
							icon={Download04Icon}
						/>
						{formatCount(item.stats.downloads)}
					</span>
					<span className="inline-flex items-center gap-1">
						<HugeiconsIcon
							className="size-3.5"
							icon={UserGroupIcon}
						/>
						{formatCount(item.stats.followers)}
					</span>
					{item.latestVersionAt ? (
						<span>
							Updated {formatRelative(item.latestVersionAt)}
						</span>
					) : null}
					{categories.map((category) => (
						<span
							className="rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground"
							key={category.slug}
						>
							{category.name}
						</span>
					))}
					{installed ? (
						<span className="ml-auto inline-flex items-center gap-1 font-semibold text-online">
							<HugeiconsIcon
								className="size-3.5"
								icon={Tick02Icon}
							/>
							Installed
						</span>
					) : null}
				</div>
			</div>
		</Link>
	)
}

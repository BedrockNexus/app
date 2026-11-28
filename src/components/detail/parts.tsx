import {
	ArrowUpRight01Icon,
	StarIcon,
	UserGroupIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import type { ComponentProps, ReactNode } from 'react'
import { ProjectIcon } from '@/components/project-card'
import { type Schemas, SITE_URL } from '@/lib/api/client'
import { openExternal } from '@/lib/open'
import { cn } from '@/lib/utils'

/**
 * The building blocks of the website's detail pages (hub
 * components/detail/detail-parts.tsx), so add-on, pack and server pages
 * look the same in the app as on bedrocknexus.com.
 */

export type IconType = NonNullable<ComponentProps<typeof HugeiconsIcon>['icon']>

export interface DetailTab<T extends string> {
	value: T
	label: string
	count?: number
}

/** The website's tab strip. Tabs switch in place instead of being links. */
export function DetailTabs<T extends string>({
	tabs,
	active,
	onChange,
	label,
}: {
	tabs: DetailTab<T>[]
	active: T
	onChange: (value: T) => void
	label: string
}) {
	return (
		<nav
			aria-label={label}
			className="flex flex-wrap gap-x-7 gap-y-1 border-b"
		>
			{tabs.map((tab) => {
				const isActive = tab.value === active
				return (
					<button
						aria-current={isActive ? 'page' : undefined}
						className={cn(
							'-mb-px inline-flex min-h-12 items-center gap-1.5 border-b-[3px] px-1 font-bold font-display text-[15px] uppercase tracking-wide transition-colors',
							isActive
								? 'border-primary text-foreground'
								: 'border-transparent text-muted-foreground hover:text-foreground',
						)}
						key={tab.value}
						onClick={() => onChange(tab.value)}
						type="button"
					>
						{tab.label}
						{tab.count ? (
							<span className="rounded-sm bg-muted px-1.5 font-mono text-muted-foreground text-xs">
								{tab.count}
							</span>
						) : null}
					</button>
				)
			})}
		</nav>
	)
}

/** Sidebar card with a small uppercase heading. */
export function SideCard({
	title,
	children,
	className,
}: {
	title: string
	children: ReactNode
	className?: string
}) {
	return (
		<section
			className={cn(
				'flex flex-col gap-3 rounded-md border bg-card p-5',
				className,
			)}
		>
			<h2 className="font-bold font-display text-[13px] text-muted-foreground uppercase tracking-[0.1em]">
				{title}
			</h2>
			{children}
		</section>
	)
}

export function KeyValue({
	label,
	children,
	mono = false,
}: {
	label: string
	children: ReactNode
	mono?: boolean
}) {
	return (
		<div className="flex justify-between gap-3 border-b border-dashed py-1.5 text-sm last:border-b-0">
			<dt className="text-muted-foreground">{label}</dt>
			<dd
				className={cn(
					'min-w-0 truncate text-right',
					mono ? 'font-mono text-[13px]' : 'font-medium',
				)}
			>
				{children}
			</dd>
		</div>
	)
}

/** A link out of the app; it opens in the browser. */
export function ExternalLinkRow({
	href,
	label,
	icon,
}: {
	href: string
	label: string
	icon: IconType
}) {
	return (
		<button
			className="flex min-h-11 items-center gap-2.5 rounded-sm border bg-background px-3 text-left font-medium transition-colors hover:border-ember"
			onClick={() => openExternal(href)}
			type="button"
		>
			<HugeiconsIcon aria-hidden className="size-4.5" icon={icon} />
			<span className="flex-1">{label}</span>
			<HugeiconsIcon
				aria-hidden
				className="size-3.5 text-muted-foreground"
				icon={ArrowUpRight01Icon}
			/>
		</button>
	)
}

export function ExternalLinks({
	links,
}: {
	links: { label: string; href: string | null; icon: IconType }[]
}) {
	const present = links.flatMap((link) =>
		link.href ? [{ ...link, href: ensureHttpUrl(link.href) }] : [],
	)
	if (present.length === 0) {
		return null
	}
	return (
		<SideCard title="Links">
			<div className="flex flex-col gap-2">
				{present.map((link) => (
					<ExternalLinkRow
						href={link.href}
						icon={link.icon}
						key={link.label}
						label={link.label}
					/>
				))}
			</div>
		</SideCard>
	)
}

export function ensureHttpUrl(url: string) {
	return url.startsWith('http://') || url.startsWith('https://')
		? url
		: `https://${url}`
}

export function TagChip({ children }: { children: ReactNode }) {
	return (
		<span className="inline-flex h-6 items-center rounded-sm bg-muted px-2 font-medium text-muted-foreground text-xs">
			{children}
		</span>
	)
}

export function RatingLabel({
	averageRating,
	reviewCount,
	className,
}: {
	averageRating: number
	reviewCount: number
	className?: string
}) {
	return (
		<span
			className={cn(
				'inline-flex items-center gap-1.5 text-[13px] text-muted-foreground',
				className,
			)}
		>
			<HugeiconsIcon
				aria-hidden
				className="size-3.5 fill-primary text-primary"
				icon={StarIcon}
			/>
			{reviewCount > 0 ? (
				<>
					<span className="font-semibold text-foreground">
						{averageRating.toFixed(1)}
					</span>
					<span>
						· {reviewCount} review{reviewCount === 1 ? '' : 's'}
					</span>
				</>
			) : (
				<span>No reviews yet</span>
			)}
		</span>
	)
}

export function ServerStatusLabel({
	online,
	className,
}: {
	online: boolean | null | undefined
	className?: string
}) {
	if (online === true) {
		return (
			<span
				className={cn(
					'inline-flex items-center gap-1.5 font-semibold text-[13px] text-online',
					className,
				)}
			>
				<span className="size-2 rounded-[2px] bg-online" />
				Online
			</span>
		)
	}
	return (
		<span
			className={cn(
				'inline-flex items-center gap-1.5 font-semibold text-[13px] text-offline',
				className,
			)}
		>
			<span className="size-2 rounded-[2px] border-2 border-offline" />
			{online === false ? 'Offline' : 'Not checked yet'}
		</span>
	)
}

export function PlayerCount({
	online,
	players,
	maxPlayers,
	className,
}: {
	online: boolean | null | undefined
	players: number
	maxPlayers: number | null | undefined
	className?: string
}) {
	const text = online
		? `${players.toLocaleString()}${maxPlayers ? `/${maxPlayers.toLocaleString()}` : ''}`
		: '-'
	return (
		<span
			className={cn(
				'inline-flex items-center gap-1.5 font-mono text-[13px] text-muted-foreground',
				className,
			)}
		>
			<HugeiconsIcon
				aria-hidden
				className="size-3.5"
				icon={UserGroupIcon}
			/>
			<span className="sr-only">Players:</span>
			{text}
		</span>
	)
}

type Owner = Schemas['Owner']

export function ownerUrl(owner: Owner) {
	if (!owner.slug) {
		return null
	}
	return owner.type === 'organization'
		? `${SITE_URL}/organizations/${encodeURIComponent(owner.slug)}`
		: `${SITE_URL}/user/${encodeURIComponent(owner.slug)}`
}

/** The creator card; it opens their profile on the website. */
export function OwnerCard({ owner }: { owner: Owner | null }) {
	if (!owner?.displayName) {
		return null
	}
	const url = ownerUrl(owner)
	return (
		<SideCard title="Creator">
			<button
				className="group -m-1.5 flex min-w-0 items-center gap-3 rounded-md p-1.5 text-left transition-colors hover:bg-muted disabled:pointer-events-none"
				disabled={!url}
				onClick={() => url && openExternal(url)}
				type="button"
			>
				<ProjectIcon
					className="size-10 rounded-full text-base"
					name={owner.displayName}
					src={owner.imageUrl}
				/>
				<span className="flex min-w-0 flex-col">
					<span className="truncate font-semibold group-hover:underline">
						{owner.displayName}
					</span>
					<span className="truncate text-muted-foreground text-sm">
						{owner.type === 'user'
							? `@${owner.slug}`
							: 'Organization'}
					</span>
				</span>
			</button>
		</SideCard>
	)
}

/** Shown when a detail page could not load or the listing is gone. */
export function DetailMissing({
	title,
	description,
	action,
}: {
	title: string
	description: string
	action: ReactNode
}) {
	return (
		<div className="mx-auto flex max-w-xl flex-col items-center gap-3 px-8 py-20 text-center">
			<h1 className="font-bold text-3xl">{title}</h1>
			<p className="text-muted-foreground">{description}</p>
			{action}
		</div>
	)
}

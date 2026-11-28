import { LinkSquare02Icon, StarIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { ProjectIcon } from '@/components/project-card'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import type { Review, ReviewSummary } from '@/lib/api/client'
import { formatRelative } from '@/lib/format'
import { openExternal } from '@/lib/open'
import { cn } from '@/lib/utils'

const STARS = [1, 2, 3, 4, 5] as const

function Stars({ value, className }: { value: number; className?: string }) {
	return (
		<span
			aria-label={`${value.toFixed(1)} out of 5`}
			className={cn('inline-flex items-center gap-0.5', className)}
			role="img"
		>
			{STARS.map((star) => (
				<HugeiconsIcon
					aria-hidden
					className={cn(
						'size-4 text-primary',
						star <= Math.round(value)
							? 'fill-primary'
							: 'fill-transparent',
					)}
					icon={StarIcon}
					key={star}
				/>
			))}
		</span>
	)
}

function Summary({ summary }: { summary: ReviewSummary }) {
	return (
		<div className="flex items-center gap-6 rounded-md border bg-card p-5">
			<div className="flex flex-col items-center gap-1 text-center">
				<span className="font-bold text-4xl">
					{summary.averageRating.toFixed(1)}
				</span>
				<Stars value={summary.averageRating} />
				<span className="text-muted-foreground text-sm">
					{summary.total} review{summary.total === 1 ? '' : 's'}
				</span>
			</div>
			<div className="flex flex-1 flex-col gap-1">
				{[5, 4, 3, 2, 1].map((stars) => {
					const count = summary.distribution[String(stars)] ?? 0
					return (
						<div className="flex items-center gap-2" key={stars}>
							<span className="w-3 text-sm">{stars}</span>
							<HugeiconsIcon
								aria-hidden
								className="size-3 fill-primary text-primary"
								icon={StarIcon}
							/>
							<Progress
								className="h-2 flex-1"
								value={
									summary.total
										? (count / summary.total) * 100
										: 0
								}
							/>
							<span className="w-8 text-right text-muted-foreground text-xs">
								{count}
							</span>
						</div>
					)
				})}
			</div>
		</div>
	)
}

function ReviewCard({ review }: { review: Review }) {
	const name = review.author?.displayName ?? 'Anonymous'
	const profile = review.author?.url
	return (
		<article className="flex flex-col gap-3 rounded-md border p-4">
			<div className="flex items-center justify-between gap-3">
				<div className="flex min-w-0 items-center gap-3">
					<ProjectIcon
						className="size-8 rounded-full text-xs"
						name={name}
						src={review.author?.imageUrl ?? null}
					/>
					<div className="flex min-w-0 flex-col">
						{profile ? (
							<button
								className="truncate text-left font-medium text-sm hover:underline"
								onClick={() => openExternal(profile)}
								type="button"
							>
								{name}
							</button>
						) : (
							<span className="truncate font-medium text-sm">
								{name}
							</span>
						)}
						<span className="text-muted-foreground text-xs">
							{formatRelative(review.createdAt)}
							{review.edited ? ' (edited)' : ''}
						</span>
					</div>
				</div>
				<Stars value={review.rating} />
			</div>
			{review.content ? (
				<p
					className="whitespace-pre-wrap text-muted-foreground text-sm"
					data-selectable
				>
					{review.content}
				</p>
			) : null}
			{review.reply ? (
				<div className="flex flex-col gap-1 border-primary border-l-2 pl-3">
					<span className="font-medium text-xs">
						Reply from the creator
					</span>
					<p
						className="whitespace-pre-wrap text-muted-foreground text-sm"
						data-selectable
					>
						{review.reply.content}
					</p>
				</div>
			) : null}
		</article>
	)
}

/**
 * Reviews are read-only in the app; writing one happens on the website,
 * where the review form and its rules live.
 */
export function Reviews({
	reviews,
	summary,
	name,
	pageUrl,
}: {
	reviews: Review[] | undefined
	summary: ReviewSummary | undefined
	name: string
	/** The listing's reviews page on the website. */
	pageUrl: string
}) {
	const write = (
		<Button onClick={() => openExternal(pageUrl)} variant="outline">
			<HugeiconsIcon icon={LinkSquare02Icon} />
			Write a review on BedrockNexus
		</Button>
	)

	if (reviews === undefined || summary === undefined) {
		return (
			<div className="flex flex-col gap-4">
				<Skeleton className="h-36" />
				<Skeleton className="h-28" />
			</div>
		)
	}

	if (reviews.length === 0) {
		return (
			<Empty className="flex-none border border-border/70 border-dashed py-14">
				<EmptyHeader>
					<EmptyTitle>No reviews yet</EmptyTitle>
					<EmptyDescription>
						Be the first to review {name}.
					</EmptyDescription>
				</EmptyHeader>
				{write}
			</Empty>
		)
	}

	return (
		<div className="flex flex-col gap-4">
			<Summary summary={summary} />
			<div className="flex justify-end">{write}</div>
			{reviews.map((review) => (
				<ReviewCard
					key={`${review.createdAt}-${review.author?.displayName}`}
					review={review}
				/>
			))}
		</div>
	)
}

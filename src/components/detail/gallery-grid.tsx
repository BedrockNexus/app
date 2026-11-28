import { useState } from 'react'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import type { GalleryImage } from '@/lib/api/client'

/** Screenshots in two columns, like the website. Click one to see it larger. */
export function GalleryGrid({
	items,
	emptyTitle,
	emptyDescription,
}: {
	items: GalleryImage[] | undefined
	emptyTitle: string
	emptyDescription: string
}) {
	const [open, setOpen] = useState<GalleryImage | null>(null)

	if (items === undefined) {
		return (
			<div className="grid gap-4 sm:grid-cols-2">
				{['one', 'two', 'three', 'four'].map((key) => (
					<div
						className="aspect-video animate-pulse rounded-md bg-muted"
						key={key}
					/>
				))}
			</div>
		)
	}

	if (items.length === 0) {
		return (
			<Empty className="flex-none border border-border/70 border-dashed py-14">
				<EmptyHeader>
					<EmptyTitle>{emptyTitle}</EmptyTitle>
					<EmptyDescription>{emptyDescription}</EmptyDescription>
				</EmptyHeader>
			</Empty>
		)
	}

	return (
		<>
			<div className="grid gap-4 sm:grid-cols-2">
				{items.map((item) => (
					<figure
						className="overflow-hidden rounded-md border bg-card"
						key={item.url}
					>
						<button
							className="block aspect-video w-full cursor-zoom-in"
							onClick={() => setOpen(item)}
							type="button"
						>
							<img
								alt={item.caption ?? ''}
								className="size-full object-cover"
								draggable={false}
								loading="lazy"
								src={item.url}
							/>
						</button>
						{item.caption ? (
							<figcaption className="border-t px-3 py-2 text-muted-foreground text-sm">
								{item.caption}
							</figcaption>
						) : null}
					</figure>
				))}
			</div>
			<Dialog
				onOpenChange={(next) => {
					if (!next) {
						setOpen(null)
					}
				}}
				open={open !== null}
			>
				<DialogContent className="gap-3 p-3 sm:max-w-5xl">
					<DialogTitle className="sr-only">
						{open?.caption ?? 'Screenshot'}
					</DialogTitle>
					{open ? (
						<>
							<img
								alt={open.caption ?? ''}
								className="max-h-[75vh] w-full rounded-sm object-contain"
								draggable={false}
								src={open.url}
							/>
							{open.caption ? (
								<p className="px-1 text-muted-foreground text-sm">
									{open.caption}
								</p>
							) : null}
						</>
					) : null}
				</DialogContent>
			</Dialog>
		</>
	)
}

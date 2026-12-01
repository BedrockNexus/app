import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { Cancel01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import type * as React from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** A panel that slides in from the right, over the page. */
function Sheet(props: DialogPrimitive.Root.Props) {
	return <DialogPrimitive.Root data-slot="sheet" {...props} />
}

function SheetContent({
	className,
	children,
	...props
}: DialogPrimitive.Popup.Props) {
	return (
		<DialogPrimitive.Portal>
			<DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-black/60 duration-150 data-closed:animate-out data-closed:fade-out-0 data-open:animate-in data-open:fade-in-0" />
			<DialogPrimitive.Popup
				className={cn(
					'fixed inset-y-0 right-0 z-50 flex w-[380px] max-w-full flex-col border-l border-input bg-sidebar text-sm shadow-[-24px_0_48px_rgba(0,0,0,0.45)] outline-none duration-200 data-closed:animate-out data-closed:slide-out-to-right data-open:animate-in data-open:slide-in-from-right',
					className,
				)}
				data-slot="sheet-content"
				{...props}
			>
				{children}
			</DialogPrimitive.Popup>
		</DialogPrimitive.Portal>
	)
}

function SheetHeader({ className, children, ...props }: React.ComponentProps<'div'>) {
	return (
		<div
			className={cn('flex items-center gap-2.5 px-5 pt-5 pb-3.5', className)}
			{...props}
		>
			{children}
			<DialogPrimitive.Close
				render={
					<Button
						aria-label="Close"
						size="icon"
						variant="outline"
					/>
				}
			>
				<HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
			</DialogPrimitive.Close>
		</div>
	)
}

function SheetTitle({ className, ...props }: DialogPrimitive.Title.Props) {
	return (
		<DialogPrimitive.Title
			className={cn('flex-1 font-bold font-display text-xl', className)}
			{...props}
		/>
	)
}

export { Sheet, SheetContent, SheetHeader, SheetTitle }

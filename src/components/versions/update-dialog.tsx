import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { ProgressBar } from '@/components/version-progress'
import { useUpdateVersion } from '@/hooks/use-game-updates'
import { useVersionAction, useVersionProgress } from '@/hooks/use-versions'
import { cn } from '@/lib/utils'
import {
	cancelVersionInstall,
	setKeepVersion,
	type VersionProgress,
	type VersionUpdate,
	versionLabel,
} from '@/lib/versions'

const toLabel = (update: VersionUpdate) =>
	versionLabel({ edition: update.edition, version: update.toVersion })
const fromLabel = (update: VersionUpdate) =>
	versionLabel({ edition: update.edition, version: update.fromVersion })

function progressText(progress: VersionProgress) {
	if (progress.stage === 'downloading') {
		return progress.total
			? `Downloading · ${Math.round((progress.received / progress.total) * 100)}%`
			: 'Downloading…'
	}
	return progress.detail ?? 'Installing…'
}

/** "Release 1.26.70 is out", with Update and Keep, for a version's card. */
export function GameUpdateNotice({
	update,
	className,
}: {
	update: VersionUpdate
	className?: string
}) {
	const [open, setOpen] = useState(false)
	const action = useVersionAction()
	const progress = useVersionProgress().find((p) => p.id === update.toId)
	return (
		<div
			className={cn(
				'flex flex-wrap items-center gap-3 rounded-md border border-primary/25 bg-primary/5 px-3 py-2.5',
				className,
			)}
		>
			<span className="flex min-w-48 flex-1 flex-col gap-1">
				<span className="font-semibold text-sm">
					{toLabel(update)} is out
				</span>
				{progress ? (
					<>
						<ProgressBar className="max-w-64" progress={progress} />
						<span className="text-muted-foreground text-xs">
							{progressText(progress)}
						</span>
					</>
				) : (
					<span className="text-muted-foreground text-xs">
						{update.downloaded
							? 'Downloaded and ready to install. '
							: ''}
						Your worlds and setups move over with it.
					</span>
				)}
			</span>
			{progress ? null : (
				<>
					<Button
						disabled={action.isPending}
						onClick={() =>
							action.mutate({
								run: () => setKeepVersion(update.fromId, true),
								done: () =>
									`${fromLabel(update)} stays as it is. Undo from its menu.`,
								failed: 'Couldn’t change that',
							})
						}
						size="sm"
						variant="ghost"
					>
						Keep {update.fromVersion}
					</Button>
					<Button onClick={() => setOpen(true)} size="sm">
						Update
					</Button>
				</>
			)}
			{open ? (
				<UpdateDialog onOpenChange={setOpen} open update={update} />
			) : null}
		</div>
	)
}

export function UpdateDialog({
	update,
	open,
	onOpenChange,
}: {
	update: VersionUpdate
	open: boolean
	onOpenChange: (open: boolean) => void
}) {
	const [keepOld, setKeepOld] = useState(false)
	const run = useUpdateVersion()
	const progress = useVersionProgress().find((p) => p.id === update.toId)
	const working = run.isPending || Boolean(progress)
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Update to {toLabel(update)}</DialogTitle>
					<DialogDescription>
						{update.downloaded
							? `${toLabel(update)} is downloaded. `
							: `Downloads ${toLabel(update)} from Microsoft. `}
						Then your worlds, setups and default move over from{' '}
						{update.fromVersion}. Windows asks for permission to
						install it.
					</DialogDescription>
				</DialogHeader>
				{progress ? (
					<div className="flex flex-col gap-2">
						<ProgressBar progress={progress} />
						<span className="text-muted-foreground text-sm">
							{progressText(progress)}
						</span>
					</div>
				) : (
					<label
						className="flex cursor-pointer items-center gap-4 rounded-lg border bg-card px-4 py-3"
						htmlFor="keep-old-version"
					>
						<span className="flex min-w-0 flex-1 flex-col">
							<span className="font-medium">
								Keep {fromLabel(update)} too
							</span>
							<span className="text-muted-foreground text-sm">
								It keeps a copy of its worlds as they are now
								and gets no more updates.
							</span>
						</span>
						<Switch
							checked={keepOld}
							disabled={working}
							id="keep-old-version"
							onCheckedChange={setKeepOld}
						/>
					</label>
				)}
				<DialogFooter>
					{progress?.stage === 'downloading' ? (
						<Button
							onClick={() => cancelVersionInstall(update.toId)}
							variant="outline"
						>
							Stop download
						</Button>
					) : (
						<Button
							onClick={() => onOpenChange(false)}
							variant="outline"
						>
							{working ? 'Hide' : 'Cancel'}
						</Button>
					)}
					<Button
						disabled={working}
						onClick={() =>
							run.mutate(
								{ update, keepOld },
								{ onSuccess: () => onOpenChange(false) },
							)
						}
					>
						{working ? 'Updating…' : 'Update'}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

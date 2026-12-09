import { useNavigate } from '@tanstack/react-router'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { setSelectedVersion, useVersionAction } from '@/hooks/use-versions'
import {
	createSetup,
	deleteSetup,
	renameSetup,
	type VersionInfo,
	versionLabel,
} from '@/lib/versions'

const EMPTY = 'empty'

const plural = (count: number, word: string) =>
	`${count} ${word}${count === 1 ? '' : 's'}`

/** Adds a setup to a version: empty, or starting with another's worlds. */
export function AddSetupDialog({
	version,
	versions,
	open,
	onOpenChange,
}: {
	/** The version's Main row. */
	version: VersionInfo
	versions: VersionInfo[]
	open: boolean
	onOpenChange: (open: boolean) => void
}) {
	const navigate = useNavigate()
	const action = useVersionAction()
	const [name, setName] = useState('')
	const [from, setFrom] = useState<string>(EMPTY)
	const sources = versions.filter(
		(v) => v.edition === version.edition && v.worlds > 0,
	)
	const items = [
		{ value: EMPTY, label: 'Nothing: a fresh start' },
		...sources.map((v) => ({
			value: v.id,
			label: `A copy of ${versionLabel(v)}'s worlds (${plural(v.worlds, 'world')})`,
		})),
	]
	const submit = () =>
		action.mutate(
			{
				run: () =>
					createSetup(
						version.baseId,
						name,
						from === EMPTY ? null : from,
					),
				done: () => `Added ${name.trim()} to ${versionLabel(version)}`,
				failed: 'Couldn’t add the setup',
			},
			{
				onSuccess: (id) => {
					onOpenChange(false)
					setSelectedVersion(id as string)
					navigate({
						to: '/versions/$id',
						params: { id: id as string },
						search: { tab: 'content' },
					})
				},
			},
		)
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						Add a setup to {versionLabel(version)}
					</DialogTitle>
					<DialogDescription>
						A setup has its own worlds, packs and game options, so
						you can keep modded, creator or a sibling’s worlds apart
						from your main ones.
					</DialogDescription>
				</DialogHeader>
				<form
					className="flex flex-col gap-4"
					id="add-setup"
					onSubmit={(event) => {
						event.preventDefault()
						if (name.trim()) submit()
					}}
				>
					<div className="flex flex-col gap-2">
						<Label htmlFor="setup-name">Name</Label>
						<Input
							autoFocus
							id="setup-name"
							maxLength={40}
							onChange={(event) => setName(event.target.value)}
							placeholder="Modded, Creator testing, Sam’s worlds…"
							value={name}
						/>
					</div>
					<div className="flex flex-col gap-2">
						<Label>Start with</Label>
						<Select
							items={items}
							onValueChange={(value) => setFrom(value as string)}
							value={from}
						>
							<SelectTrigger
								aria-label="Start with"
								className="w-full"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{items.map((item) => (
									<SelectItem
										key={item.value}
										value={item.value}
									>
										{item.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
						<p className="text-muted-foreground text-xs">
							Worlds are copied, never moved. Packs and options
							start fresh.
						</p>
					</div>
				</form>
				<DialogFooter>
					<Button
						onClick={() => onOpenChange(false)}
						variant="outline"
					>
						Cancel
					</Button>
					<Button
						disabled={!name.trim() || action.isPending}
						form="add-setup"
						type="submit"
					>
						{action.isPending ? 'Adding…' : 'Add setup'}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

export function RenameSetupDialog({
	setup,
	open,
	onOpenChange,
}: {
	setup: VersionInfo
	open: boolean
	onOpenChange: (open: boolean) => void
}) {
	const action = useVersionAction()
	const [name, setName] = useState(setup.setupName ?? '')
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Rename {setup.setupName}</DialogTitle>
				</DialogHeader>
				<form
					id="rename-setup"
					onSubmit={(event) => {
						event.preventDefault()
						if (!name.trim()) return
						action.mutate(
							{
								run: () => renameSetup(setup.id, name),
								done: () => `Renamed to ${name.trim()}`,
								failed: 'Couldn’t rename the setup',
							},
							{ onSuccess: () => onOpenChange(false) },
						)
					}}
				>
					<Input
						aria-label="Name"
						autoFocus
						maxLength={40}
						onChange={(event) => setName(event.target.value)}
						value={name}
					/>
				</form>
				<DialogFooter>
					<Button
						onClick={() => onOpenChange(false)}
						variant="outline"
					>
						Cancel
					</Button>
					<Button
						disabled={!name.trim() || action.isPending}
						form="rename-setup"
						type="submit"
					>
						Rename
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

export function DeleteSetupDialog({
	setup,
	open,
	onOpenChange,
	onDeleted,
}: {
	setup: VersionInfo
	open: boolean
	onOpenChange: (open: boolean) => void
	onDeleted?: () => void
}) {
	const action = useVersionAction()
	const [backup, setBackup] = useState(setup.worlds > 0)
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Delete {versionLabel(setup)}?</DialogTitle>
					<DialogDescription>
						This deletes its {plural(setup.worlds, 'world')},{' '}
						{plural(setup.packs, 'pack')} and options. The game
						version and your other setups stay.
					</DialogDescription>
				</DialogHeader>
				{setup.worlds > 0 ? (
					<label
						className="flex items-center gap-3"
						htmlFor="backup-setup"
					>
						<Switch
							checked={backup}
							id="backup-setup"
							onCheckedChange={setBackup}
						/>
						<span>Back up its worlds to Documents first</span>
					</label>
				) : null}
				<DialogFooter>
					<Button
						onClick={() => onOpenChange(false)}
						variant="outline"
					>
						Cancel
					</Button>
					<Button
						disabled={action.isPending}
						onClick={() =>
							action.mutate(
								{
									run: () => deleteSetup(setup.id, backup),
									done: (path) =>
										path
											? `Deleted ${setup.setupName}. Its worlds are backed up to ${path}`
											: `Deleted ${setup.setupName}`,
									failed: 'Couldn’t delete the setup',
								},
								{
									onSuccess: () => {
										onOpenChange(false)
										onDeleted?.()
									},
								},
							)
						}
						variant="destructive"
					>
						{action.isPending ? 'Deleting…' : 'Delete setup'}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

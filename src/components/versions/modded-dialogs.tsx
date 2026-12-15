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
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { ProgressBar } from '@/components/version-progress'
import {
	type LoaderUpdate,
	useCreateModded,
	useLoaders,
	useModdedVersions,
	useUpdateModded,
} from '@/hooks/use-modded'
import {
	useVersionAction,
	useVersionProgress,
	useVersions,
} from '@/hooks/use-versions'
import {
	automaticName,
	deleteModded,
	type ModdedVersionInfo,
	newerThan,
	renameModded,
} from '@/lib/modded'
import { openExternal } from '@/lib/open'
import { cancelVersionInstall, supports, versionLabel } from '@/lib/versions'

const EMPTY = 'empty'
const LEVI_URL = 'https://github.com/LiteLDev/LeviLamina'
const LEVI_TERMS_URL =
	'https://github.com/LiteLDev/LeviLamina/blob/main/EULA.en.md'

const plural = (count: number, word: string) =>
	`${count} ${word}${count === 1 ? '' : 's'}`

function TextLink({ href, children }: { href: string; children: string }) {
	return (
		<button
			className="text-highlight hover:underline"
			onClick={() => openExternal(href)}
			type="button"
		>
			{children}
		</button>
	)
}

/** Makes a modded version from a LeviLamina release. */
export function CreateModdedDialog({
	onOpenChange,
	gameVersion,
}: {
	onOpenChange: (open: boolean) => void
	/** Start on the release for this game version, e.g. the one a mod needs. */
	gameVersion?: string | null
}) {
	const loaders = useLoaders()
	const versions = useVersions()
	const modded = useModdedVersions()
	const progress = useVersionProgress()
	const create = useCreateModded()
	const [pickedLoader, setPickedLoader] = useState<string | null>(null)
	const [typedName, setTypedName] = useState<string | null>(null)
	const [from, setFrom] = useState<string>(EMPTY)

	const release =
		loaders.data?.find((item) => item.version === pickedLoader) ??
		(gameVersion
			? loaders.data?.find((item) =>
					supports([gameVersion], { version: item.gameVersion }),
				)
			: undefined) ??
		loaders.data?.[0] ??
		null
	const taken = (name: string) =>
		modded.some(
			(item) => item.modded.name.toLowerCase() === name.toLowerCase(),
		)
	const automatic = release
		? automaticName(release.gameVersion, release.version)
		: ''
	let suggested = automatic
	for (let n = 2; taken(suggested); n++) {
		suggested = `${automatic} (${n})`
	}
	const name = typedName ?? suggested
	const rows = versions.data?.versions ?? []
	const linked = rows.some(
		(row) =>
			row.packageVersion === release?.packageVersion &&
			row.edition === 'release',
	)
	// Worlds saved by a newer game don't open in an older one.
	const sources = rows.filter(
		(row) =>
			row.edition === 'release' &&
			row.worlds > 0 &&
			release &&
			!newerThan(row.packageVersion, release.packageVersion),
	)
	const worlds = [
		{ value: EMPTY, label: 'Nothing: a fresh start' },
		...sources.map((row) => ({
			value: row.id,
			label: `A copy of ${versionLabel(row)}'s worlds (${plural(row.worlds, 'world')})`,
		})),
	]
	const owned = versions.data?.editions.find(
		(item) => item.edition === 'release',
	)?.owned
	const busy = progress.length > 0

	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Create a modded version</DialogTitle>
					<DialogDescription>
						A separate copy of Minecraft with the LeviLamina mod
						loader in it. It keeps its own worlds, so mods never
						touch your normal ones.
					</DialogDescription>
				</DialogHeader>
				{loaders.isPending ? (
					<Skeleton className="h-52" />
				) : loaders.isError || !release ? (
					<div className="flex flex-col items-start gap-3 rounded-lg border px-4 py-4">
						<p className="text-sm">
							Couldn’t load the LeviLamina releases.{' '}
							<span className="text-muted-foreground">
								{String(loaders.error ?? '')}
							</span>
						</p>
						<Button
							onClick={() => loaders.refetch()}
							size="sm"
							variant="outline"
						>
							Try again
						</Button>
					</div>
				) : (
					<form
						className="flex flex-col gap-4"
						id="create-modded"
						onSubmit={(event) => {
							event.preventDefault()
							if (!name.trim() || busy) return
							create.mutate({
								name: name.trim(),
								loaderVersion: release.version,
								copyFrom: from === EMPTY ? null : from,
							})
							onOpenChange(false)
						}}
					>
						<div className="flex flex-col gap-2">
							<Label>Minecraft version</Label>
							<Select
								items={(loaders.data ?? []).map((item) => ({
									value: item.version,
									label: `${item.gameVersion} · LeviLamina ${item.version}`,
								}))}
								onValueChange={(value) => {
									setPickedLoader(value as string)
									setFrom(EMPTY)
								}}
								value={release.version}
							>
								<SelectTrigger
									aria-label="Minecraft version"
									className="w-full"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{(loaders.data ?? []).map((item) => (
										<SelectItem
											key={item.version}
											value={item.version}
										>
											{item.gameVersion} · LeviLamina{' '}
											{item.version}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<p className="text-muted-foreground text-xs">
								{linked
									? 'You already have this version, so its files are shared and take little extra space.'
									: 'Downloads this version from Microsoft first (about 2 GB). Windows asks for permission to install it.'}
							</p>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor="modded-name">Name</Label>
							<Input
								id="modded-name"
								maxLength={40}
								onChange={(event) =>
									setTypedName(event.target.value)
								}
								value={name}
							/>
						</div>
						<div className="flex flex-col gap-2">
							<Label>Start with</Label>
							<Select
								items={worlds}
								onValueChange={(value) =>
									setFrom(value as string)
								}
								value={from}
							>
								<SelectTrigger
									aria-label="Start with"
									className="w-full"
								>
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{worlds.map((item) => (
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
								Worlds are copied, never moved. Worlds from
								newer versions can’t be opened in this one.
							</p>
						</div>
						<p className="rounded-md border bg-sidebar px-3 py-2.5 text-muted-foreground text-xs leading-relaxed">
							Mods are programs that run on your PC, and some
							servers kick modded players.{' '}
							<TextLink href={LEVI_URL}>LeviLamina</TextLink> is
							made by LiteLDev and downloaded from them, under{' '}
							<TextLink href={LEVI_TERMS_URL}>
								their terms
							</TextLink>
							. It sends its own crash reports to its makers.
							BedrockNexus isn’t an official LeviMC product.
						</p>
						{owned === false && !linked ? (
							<p className="text-destructive text-sm">
								Install Minecraft from the Microsoft Store once
								first, so Windows has your license.
							</p>
						) : busy ? (
							<p className="text-sm">
								Another version is installing. Wait for it to
								finish.
							</p>
						) : null}
					</form>
				)}
				<DialogFooter>
					<Button
						onClick={() => onOpenChange(false)}
						variant="outline"
					>
						Cancel
					</Button>
					<Button
						disabled={
							!release ||
							!name.trim() ||
							busy ||
							(owned === false && !linked)
						}
						form="create-modded"
						type="submit"
					>
						Create
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

export function RenameModdedDialog({
	version,
	onOpenChange,
}: {
	version: ModdedVersionInfo
	onOpenChange: (open: boolean) => void
}) {
	const action = useVersionAction()
	const [name, setName] = useState(version.modded.name)
	const automatic = automaticName(
		version.version,
		version.modded.loaderVersion,
	)
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Rename {version.modded.name}</DialogTitle>
				</DialogHeader>
				<form
					id="rename-modded"
					onSubmit={(event) => {
						event.preventDefault()
						action.mutate(
							{
								run: () => renameModded(version.id, name),
								done: () =>
									`Renamed to ${name.trim() || automatic}`,
								failed: 'Couldn’t rename it',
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
						placeholder={automatic}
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
						disabled={action.isPending}
						form="rename-modded"
						type="submit"
					>
						Rename
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

export function DeleteModdedDialog({
	version,
	onOpenChange,
	onDeleted,
}: {
	version: ModdedVersionInfo
	onOpenChange: (open: boolean) => void
	onDeleted?: () => void
}) {
	const action = useVersionAction()
	const [backup, setBackup] = useState(version.worlds > 0)
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Delete {version.modded.name}?</DialogTitle>
					<DialogDescription>
						This deletes its {plural(version.worlds, 'world')},{' '}
						{plural(version.modded.mods, 'mod')} and settings. Your
						other versions stay as they are.
					</DialogDescription>
				</DialogHeader>
				{version.worlds > 0 ? (
					<label
						className="flex items-center gap-3"
						htmlFor="backup-modded"
					>
						<Switch
							checked={backup}
							id="backup-modded"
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
									run: () => deleteModded(version.id, backup),
									done: (path) =>
										path
											? `Deleted ${version.modded.name}. Its worlds are backed up to ${path}`
											: `Deleted ${version.modded.name}`,
									failed: 'Couldn’t delete it',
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
						{action.isPending ? 'Deleting…' : 'Delete'}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

/** Moves LeviLamina, the game and the mods to a newer version together. */
export function UpdateModdedDialog({
	version,
	update,
	onOpenChange,
}: {
	version: ModdedVersionInfo
	update: LoaderUpdate
	onOpenChange: (open: boolean) => void
}) {
	const run = useUpdateModded()
	const progress = useVersionProgress().find((item) => item.id === version.id)
	const working = run.isPending || Boolean(progress)
	const { release, sameGame, mods, unknown } = update
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						Update {version.modded.name} to LeviLamina{' '}
						{release.version}
					</DialogTitle>
					<DialogDescription>
						{sameGame
							? 'Only the mod loader changes. Your worlds, mods and Minecraft version stay.'
							: `It moves from Minecraft ${version.version} to ${release.gameVersion}, and its worlds and mods move with it. Worlds opened in the newer version can’t go back, so back them up first if you might want to.`}
					</DialogDescription>
				</DialogHeader>
				{progress ? (
					<div className="flex flex-col gap-2">
						<ProgressBar progress={progress} />
						<span className="text-muted-foreground text-sm">
							{progress.detail ?? 'Downloading…'}
						</span>
					</div>
				) : (
					<>
						{mods.length ? (
							<ul className="flex max-h-56 flex-col divide-y overflow-y-auto rounded-lg border bg-card">
								{mods.map(({ mod, release: next }) => (
									<li
										className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
										key={mod.folder}
									>
										<span className="truncate font-medium">
											{mod.name}
										</span>
										<span className="font-mono text-muted-foreground text-xs">
											{mod.version} → {next.version}
										</span>
									</li>
								))}
							</ul>
						) : null}
						{unknown.length ? (
							<p className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
								{unknown.join(', ')}{' '}
								{unknown.length === 1 ? 'was' : 'were'} added
								from a file, so check{' '}
								{unknown.length === 1
									? 'it works'
									: 'they work'}{' '}
								with {release.gameVersion}. If the game won’t
								start, start it without mods.
							</p>
						) : null}
					</>
				)}
				<DialogFooter>
					<Button
						onClick={() =>
							progress?.stage === 'downloading'
								? cancelVersionInstall(version.id)
								: onOpenChange(false)
						}
						variant="outline"
					>
						{progress?.stage === 'downloading'
							? 'Stop download'
							: working
								? 'Hide'
								: 'Cancel'}
					</Button>
					<Button
						disabled={working}
						onClick={() =>
							run.mutate(
								{ version, update },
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

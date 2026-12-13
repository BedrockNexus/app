import {
	Alert02Icon,
	Delete02Icon,
	Folder01Icon,
	MoreHorizontalIcon,
	RefreshIcon,
	Settings02Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog'
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { UpdateModdedDialog } from '@/components/versions/modded-dialogs'
import {
	type ModUpdate,
	useInstalledMods,
	useInstallMod,
	useModAction,
	useModdedUpdates,
	useRepairModded,
} from '@/hooks/use-modded'
import { usePlay, useVersionProgress, useVersions } from '@/hooks/use-versions'
import {
	type InstalledMod,
	installModFile,
	type ModdedVersionInfo,
	openModFolder,
	pickModFiles,
	readModConfig,
	removeMod,
	setModEnabled,
	writeModConfig,
} from '@/lib/modded'
import { fileName } from '@/lib/native'
import { cn } from '@/lib/utils'

/** Edits one of a mod's settings files. */
function ConfigDialog({
	version,
	mod,
	onClose,
}: {
	version: ModdedVersionInfo
	mod: InstalledMod
	onClose: () => void
}) {
	const [file, setFile] = useState(mod.configs[0] ?? '')
	const [text, setText] = useState<string | null>(null)
	const action = useModAction(version.id)
	const saved = useQuery({
		queryKey: ['mods', 'config', version.id, mod.folder, file],
		queryFn: () => readModConfig(version.id, mod.folder, file),
		staleTime: 0,
		gcTime: 0,
	})
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new file starts unedited
	useEffect(() => setText(null), [file])
	const changed = text !== null && text !== saved.data
	return (
		<Dialog onOpenChange={(open) => !open && onClose()} open>
			<DialogContent className="sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>{mod.name} settings</DialogTitle>
					<DialogDescription>
						These are the mod’s own files. It reads them the next
						time the game starts.
					</DialogDescription>
				</DialogHeader>
				{mod.configs.length > 1 ? (
					<div className="flex flex-wrap gap-1.5">
						{mod.configs.map((name) => (
							<button
								aria-pressed={name === file}
								className={cn(
									'h-8 rounded-md border px-2.5 font-mono text-xs',
									name === file
										? 'border-primary bg-primary/10'
										: 'border-input text-muted-foreground hover:text-foreground',
								)}
								disabled={changed}
								key={name}
								onClick={() => setFile(name)}
								type="button"
							>
								{name}
							</button>
						))}
					</div>
				) : null}
				{saved.isPending ? (
					<Skeleton className="h-80" />
				) : saved.isError ? (
					<p className="text-destructive text-sm">
						{String(saved.error)}
					</p>
				) : (
					<Textarea
						aria-label={file}
						className="field-sizing-fixed h-80 resize-none font-mono text-xs"
						onChange={(event) => setText(event.target.value)}
						spellCheck={false}
						value={text ?? saved.data}
					/>
				)}
				<DialogFooter>
					<Button onClick={onClose} variant="outline">
						{changed ? 'Cancel' : 'Close'}
					</Button>
					<Button
						disabled={!changed || action.isPending}
						onClick={() =>
							action.mutate(
								{
									run: () =>
										writeModConfig(
											version.id,
											mod.folder,
											file,
											text ?? '',
										),
									done: `Saved ${file}`,
									failed: `Couldn’t save ${file}`,
								},
								{
									onSuccess: async () => {
										await saved.refetch()
										setText(null)
									},
								},
							)
						}
					>
						Save
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

function RemoveModDialog({
	version,
	mod,
	onClose,
}: {
	version: ModdedVersionInfo
	mod: InstalledMod
	onClose: () => void
}) {
	const action = useModAction(version.id)
	return (
		<Dialog onOpenChange={(open) => !open && onClose()} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Remove {mod.name}?</DialogTitle>
					<DialogDescription>
						This deletes the mod with its settings and data. Turn it
						off instead to keep them. Worlds that use things it adds
						may lose them.
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button onClick={onClose} variant="outline">
						Cancel
					</Button>
					<Button
						disabled={action.isPending}
						onClick={() =>
							action.mutate(
								{
									run: () =>
										removeMod(version.id, mod.folder),
									done: `Removed ${mod.name}`,
									failed: `Couldn’t remove ${mod.name}`,
								},
								{ onSuccess: onClose },
							)
						}
						variant="destructive"
					>
						Remove mod
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

function ModRow({
	version,
	mod,
	update,
	running,
	first,
}: {
	version: ModdedVersionInfo
	mod: InstalledMod
	update: ModUpdate | undefined
	running: boolean
	first: boolean
}) {
	const action = useModAction(version.id)
	const install = useInstallMod()
	const [dialog, setDialog] = useState<'config' | 'remove' | null>(null)
	const source = mod.source
	return (
		<div
			className={cn(
				'flex flex-wrap items-center gap-3 px-4 py-3',
				!first && 'border-t',
				!mod.enabled && 'text-muted-foreground',
			)}
		>
			<span className="flex min-w-56 flex-1 flex-col gap-0.5">
				<span className="flex flex-wrap items-baseline gap-2">
					{source ? (
						<Link
							className="font-semibold hover:text-primary"
							params={{ id: source.id }}
							to="/mods/$id"
						>
							{mod.name}
						</Link>
					) : (
						<span className="font-semibold">{mod.name}</span>
					)}
					<span className="font-mono text-muted-foreground text-xs">
						{mod.version}
					</span>
					{source ? null : (
						<span className="rounded-sm bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground">
							Added from file
						</span>
					)}
				</span>
				{mod.description || mod.author ? (
					<span className="line-clamp-1 text-muted-foreground text-xs">
						{[
							mod.author ? `by ${mod.author}` : null,
							mod.description,
						]
							.filter(Boolean)
							.join(' · ')}
					</span>
				) : null}
				{mod.enabled && mod.missing.length ? (
					<span className="flex items-center gap-1.5 text-amber-300 text-xs">
						<HugeiconsIcon
							className="size-3.5"
							icon={Alert02Icon}
						/>
						Needs {mod.missing.join(', ')}, so it won’t load yet
					</span>
				) : null}
			</span>
			{update && source ? (
				<Button
					disabled={running || install.isPending}
					onClick={() =>
						install.mutate({
							target: version,
							id: source.id,
							name: mod.name,
							release: update.release,
						})
					}
					size="sm"
					variant="outline"
				>
					<HugeiconsIcon icon={RefreshIcon} />
					{install.isPending
						? 'Updating…'
						: `Update to ${update.release.version}`}
				</Button>
			) : null}
			<Switch
				aria-label={`${mod.name} on`}
				checked={mod.enabled}
				disabled={running || action.isPending}
				onCheckedChange={(on) =>
					action.mutate({
						run: () => setModEnabled(version.id, mod.folder, on),
						done: null,
						failed: `Couldn’t turn ${mod.name} ${on ? 'on' : 'off'}`,
					})
				}
			/>
			<DropdownMenu>
				<DropdownMenuTrigger
					render={
						<Button
							aria-label={`More for ${mod.name}`}
							size="icon-sm"
							variant="ghost"
						/>
					}
				>
					<HugeiconsIcon icon={MoreHorizontalIcon} />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-52">
					<DropdownMenuItem
						disabled={!mod.configs.length || running}
						onClick={() => setDialog('config')}
					>
						<HugeiconsIcon icon={Settings02Icon} />
						{mod.configs.length ? 'Settings…' : 'No settings files'}
					</DropdownMenuItem>
					<DropdownMenuItem
						onClick={() =>
							openModFolder(version.id, mod.folder).catch(
								(error) => toast.error(String(error)),
							)
						}
					>
						<HugeiconsIcon icon={Folder01Icon} />
						Open its folder
					</DropdownMenuItem>
					<DropdownMenuSeparator />
					<DropdownMenuItem
						disabled={running}
						onClick={() => setDialog('remove')}
						variant="destructive"
					>
						<HugeiconsIcon icon={Delete02Icon} />
						Remove…
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			{dialog === 'config' ? (
				<ConfigDialog
					mod={mod}
					onClose={() => setDialog(null)}
					version={version}
				/>
			) : null}
			{dialog === 'remove' ? (
				<RemoveModDialog
					mod={mod}
					onClose={() => setDialog(null)}
					version={version}
				/>
			) : null}
		</div>
	)
}

/** "LeviLamina 26.70.1 is out", or what it's waiting for. */
export function LoaderNotice({ version }: { version: ModdedVersionInfo }) {
	const mods = useInstalledMods(version.id)
	const { loader } = useModdedUpdates(version, mods.data)
	const [open, setOpen] = useState(false)
	if (!loader || version.modded.needsRepair) return null
	const { release, sameGame, waiting } = loader
	return (
		<div className="flex flex-wrap items-center gap-3 rounded-md border border-primary/25 bg-primary/5 px-3 py-2.5">
			<span className="flex min-w-48 flex-1 flex-col gap-0.5">
				<span className="font-semibold text-sm">
					LeviLamina {release.version} is out
					{sameGame ? '' : ` for Minecraft ${release.gameVersion}`}
				</span>
				<span className="text-muted-foreground text-xs">
					{waiting.length
						? `Waiting for ${waiting.join(', ')} to support ${release.gameVersion}. Turn ${waiting.length === 1 ? 'it' : 'them'} off to update without ${waiting.length === 1 ? 'it' : 'them'}.`
						: sameGame
							? 'Your Minecraft version, worlds and mods stay as they are.'
							: 'Your worlds and mods move over with it.'}
				</span>
			</span>
			{waiting.length ? null : (
				<Button onClick={() => setOpen(true)} size="sm">
					Update
				</Button>
			)}
			{open ? (
				<UpdateModdedDialog
					onOpenChange={setOpen}
					update={loader}
					version={version}
				/>
			) : null}
		</div>
	)
}

/** Shown when the mod loader was taken out of the game's files. */
export function RepairNotice({ version }: { version: ModdedVersionInfo }) {
	const repair = useRepairModded()
	const progress = useVersionProgress().find((item) => item.id === version.id)
	if (!version.modded.needsRepair) return null
	return (
		<div className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5">
			<span className="flex min-w-48 flex-1 flex-col gap-0.5">
				<span className="font-semibold text-sm">
					Its mod loader is missing
				</span>
				<span className="text-muted-foreground text-xs">
					{progress?.detail ??
						'An antivirus may have removed it. Repairing puts it back; worlds and mods stay.'}
				</span>
			</span>
			<Button
				disabled={repair.isPending || Boolean(progress)}
				onClick={() => repair.mutate(version)}
				size="sm"
			>
				{repair.isPending ? 'Repairing…' : 'Repair'}
			</Button>
		</div>
	)
}

export function ModsTab({ version }: { version: ModdedVersionInfo }) {
	const mods = useInstalledMods(version.id)
	const versions = useVersions()
	const running = Boolean(versions.data?.running)
	const { updates } = useModdedUpdates(version, mods.data)
	const action = useModAction(version.id)
	const play = usePlay()
	const list = mods.data ?? []

	const addFiles = async () => {
		for (const path of await pickModFiles()) {
			await action
				.mutateAsync({
					run: () => installModFile(version.id, path),
					done: `Added ${fileName(path)}`,
					failed: `Couldn’t add ${fileName(path)}`,
				})
				.catch(() => null)
		}
	}

	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center gap-3">
				<p className="min-w-60 flex-1 text-muted-foreground text-sm">
					{running
						? 'Close Minecraft to change mods.'
						: 'Mods are programs, so only add ones you trust. Changes apply the next time you play.'}
				</p>
				{list.some((mod) => mod.enabled) ? (
					<Button
						disabled={running || play.isPending}
						onClick={() =>
							play.mutate({ ...version, safeMode: true })
						}
						size="sm"
						variant="ghost"
					>
						Play once without mods
					</Button>
				) : null}
				<Button
					disabled={running || action.isPending}
					onClick={addFiles}
					size="sm"
					variant="outline"
				>
					Add from file
				</Button>
				<Button
					nativeButton={false}
					render={<Link to="/mods" />}
					size="sm"
				>
					Find mods
				</Button>
			</div>
			{mods.isPending ? (
				<Skeleton className="h-40" />
			) : mods.isError ? (
				<p className="text-destructive text-sm">{String(mods.error)}</p>
			) : list.length === 0 ? (
				<Empty className="border">
					<EmptyHeader>
						<EmptyTitle>No mods yet</EmptyTitle>
						<EmptyDescription>
							Find LeviLamina mods for Minecraft {version.version}{' '}
							on BedrockNexus, or add a mod’s .zip from this PC.
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			) : (
				<div className="overflow-hidden rounded-lg border bg-card">
					{list.map((mod, index) => (
						<ModRow
							first={index === 0}
							key={mod.folder}
							mod={mod}
							running={running}
							update={updates.find(
								(item) => item.mod.folder === mod.folder,
							)}
							version={version}
						/>
					))}
				</div>
			)}
		</div>
	)
}

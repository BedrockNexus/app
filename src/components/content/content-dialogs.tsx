import { ArrowDown01Icon, FileAddIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { ProjectIcon } from '@/components/project-card'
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
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { ImportDialog } from '@/components/versions/import-dialog'
import { CreateModdedDialog } from '@/components/versions/modded-dialogs'
import {
	OpenSharedSetupDialog,
	ShareSetupDialog,
} from '@/components/versions/share-dialogs'
import { installedQueryKey } from '@/hooks/use-install'
import { useInstalledPacks } from '@/hooks/use-installed'
import {
	useSelectedVersion,
	useVersions,
	versionsQueryKey,
} from '@/hooks/use-versions'
import { installModFile, isModded, isModFile } from '@/lib/modded'
import {
	fileKind,
	fileName,
	installFile,
	isTauri,
	onFileDrop,
	type PackKind,
	pickContentFiles,
	setPackGlobal,
} from '@/lib/native'
import { isSharedSetup, pickSharedSetup } from '@/lib/transfer'
import { cn } from '@/lib/utils'
import {
	importTemplate,
	importWorld,
	listWorlds,
	removeWorldPack,
	setWorldPack,
	type VersionInfo,
	versionLabel,
} from '@/lib/versions'

/** A pack that can be added to worlds: behavior and resource packs. */
export interface WorldPack {
	uuid: string
	name: string
	kind: PackKind
	path: string
}

const errorText = (error: unknown) =>
	error instanceof Error ? error.message : String(error)

// --- One place to open these dialogs from anywhere ---------------------------

type Open =
	| { type: 'add-to-world'; versionId: string; packs: WorldPack[] }
	| { type: 'add-from-file'; paths: string[]; versionId: string | null }
	| { type: 'world-packs'; versionId: string; folder: string }
	| { type: 'share'; version: VersionInfo }
	| { type: 'open-shared'; path: string }
	| { type: 'import' }
	| null

let current: Open = null
const listeners = new Set<() => void>()
function set(next: Open) {
	current = next
	for (const listener of listeners) listener()
}

/** Asks which worlds should use these packs. */
export function openAddToWorld(versionId: string, packs: WorldPack[]) {
	const usable = packs.filter((pack) => pack.kind !== 'skin')
	if (usable.length) {
		set({ type: 'add-to-world', versionId, packs: usable })
	}
}

/** Turns packs on and off in one world. */
export function openWorldPacks(versionId: string, folder: string) {
	set({ type: 'world-packs', versionId, folder })
}

/** Saves a version or setup as a file to send to someone. */
export function openShare(version: VersionInfo) {
	set({ type: 'share', version })
}

/** Asks for a shared setup file, then shows what's in it. */
export async function openSharedSetup() {
	const path = await pickSharedSetup()
	if (path) set({ type: 'open-shared', path })
}

/** Copies worlds, packs and mods from another launcher. */
export function openImport() {
	set({ type: 'import' })
}

/** Adds files from this PC; with no paths it asks for them first. */
export async function openAddFromFile(
	versionId: string | null,
	paths?: string[],
) {
	const files = paths ?? (await pickContentFiles())
	if (files.length) {
		set({ type: 'add-from-file', paths: files, versionId })
	}
}

/** Renders whichever dialog is open, and takes files dropped on the window. */
export function ContentDialogsHost() {
	const open = useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		() => current,
	)
	const dragging = useFileDrop()
	return (
		<>
			{dragging ? <DropOverlay /> : null}
			{open?.type === 'add-to-world' ? (
				<AddToWorldDialog
					key={`${open.versionId}-${open.packs.map((p) => p.path).join()}`}
					onClose={() => set(null)}
					packs={open.packs}
					versionId={open.versionId}
				/>
			) : null}
			{open?.type === 'world-packs' ? (
				<WorldPacksDialog
					folder={open.folder}
					key={`${open.versionId}-${open.folder}`}
					onClose={() => set(null)}
					versionId={open.versionId}
				/>
			) : null}
			{open?.type === 'share' ? (
				<ShareSetupDialog
					key={open.version.id}
					onClose={() => set(null)}
					version={open.version}
				/>
			) : null}
			{open?.type === 'open-shared' ? (
				<OpenSharedSetupDialog
					key={open.path}
					onClose={() => set(null)}
					path={open.path}
				/>
			) : null}
			{open?.type === 'import' ? (
				<ImportDialog onClose={() => set(null)} />
			) : null}
			{open?.type === 'add-from-file' ? (
				<AddFromFileDialog
					defaultVersionId={open.versionId}
					key={open.paths.join()}
					onClose={() => set(null)}
					paths={open.paths}
				/>
			) : null}
		</>
	)
}

function useFileDrop() {
	const [dragging, setDragging] = useState(false)
	useEffect(() => {
		if (!isTauri()) return
		const stop = onFileDrop((event) => {
			if (event.type === 'over') {
				setDragging(true)
				return
			}
			setDragging(false)
			if (event.type !== 'drop') return
			const shared = event.paths.find(isSharedSetup)
			if (shared) {
				set({ type: 'open-shared', path: shared })
			} else if (event.paths.length) {
				set({
					type: 'add-from-file',
					paths: event.paths,
					versionId: null,
				})
			}
		})
		return () => {
			stop.then((unlisten) => unlisten())
		}
	}, [])
	return dragging
}

function DropOverlay() {
	return (
		<div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-background/80 p-8 backdrop-blur-sm">
			<div className="flex flex-col items-center gap-3 rounded-xl border-2 border-primary border-dashed bg-card px-12 py-10 text-center">
				<HugeiconsIcon
					className="size-10 text-primary"
					icon={FileAddIcon}
				/>
				<span className="font-display font-semibold text-xl">
					Drop to add to Minecraft
				</span>
				<span className="text-muted-foreground text-sm">
					.mcpack, .mcaddon, .mcworld, .mctemplate, .zip or a shared
					setup
				</span>
			</div>
		</div>
	)
}

// --- Where content goes -------------------------------------------------------

/** "Installs to Release 1.26.70 ▾": picks the version, setup or modded version. */
export function InstallToPicker({
	value,
	onChange,
	className,
}: {
	value: VersionInfo | null
	onChange: (id: string) => void
	className?: string
}) {
	const versions = useVersions()
	const list = versions.data?.versions ?? []
	if (!value || list.length < 2) {
		return value ? (
			<span className={cn('text-muted-foreground text-xs', className)}>
				Installs to {versionLabel(value)}
			</span>
		) : null
	}
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				className={cn(
					'inline-flex items-center gap-1 self-start text-muted-foreground text-xs hover:text-foreground',
					className,
				)}
			>
				Installs to{' '}
				<span className="font-semibold text-foreground">
					{versionLabel(value)}
				</span>
				<HugeiconsIcon className="size-3.5" icon={ArrowDown01Icon} />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-72">
				{/* The label must be inside the group, or the menu crashes. */}
				<DropdownMenuRadioGroup
					onValueChange={(id) => onChange(id as string)}
					value={value.id}
				>
					<DropdownMenuLabel>Install to</DropdownMenuLabel>
					{list.map((version) => (
						<DropdownMenuRadioItem
							key={version.id}
							value={version.id}
						>
							{versionLabel(version)}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	)
}

function TargetSelect({
	value,
	onChange,
	versions,
}: {
	value: string | null
	onChange: (id: string) => void
	versions: VersionInfo[]
}) {
	if (!versions.length || !value) return null
	return (
		<Select
			items={versions.map((v) => ({
				value: v.id,
				label: versionLabel(v),
			}))}
			onValueChange={(id) => onChange(id as string)}
			value={value}
		>
			<SelectTrigger aria-label="Add to" className="w-full">
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{versions.map((v) => (
					<SelectItem key={v.id} value={v.id}>
						{versionLabel(v)}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	)
}

// --- Add from file ------------------------------------------------------------

const KIND_TEXT = {
	pack: 'Add-on or resource pack',
	world: 'World',
	template: 'World template',
	mod: 'LeviLamina mod',
} as const

function AddFromFileDialog({
	paths,
	defaultVersionId,
	onClose,
}: {
	paths: string[]
	defaultVersionId: string | null
	onClose: () => void
}) {
	const queryClient = useQueryClient()
	const versions = useVersions()
	const selected = useSelectedVersion()
	const list = versions.data?.versions ?? []
	const [picked, setPicked] = useState<string | null>(
		defaultVersionId ?? selected?.id ?? null,
	)
	const [busy, setBusy] = useState(false)
	// A .zip can be a pack or a mod, and mods only run in modded versions.
	const mods = useQuery({
		queryKey: ['mod-files', paths],
		queryFn: async () => {
			const zips = paths.filter((path) => /\.zip$/i.test(path))
			const are = await Promise.all(zips.map(isModFile))
			return zips.filter((_, index) => are[index])
		},
		enabled: isTauri(),
		staleTime: 0,
	})
	const files = paths.map((path) => ({
		path,
		kind: mods.data?.includes(path) ? ('mod' as const) : fileKind(path),
	}))
	const hasMods = files.some((file) => file.kind === 'mod')
	const choices = hasMods ? list.filter(isModded) : list
	const target = choices.some((v) => v.id === picked)
		? picked
		: (choices[0]?.id ?? null)
	const [creating, setCreating] = useState(false)
	const usable = files.filter(
		(file) => (file.kind === 'pack' && !hasMods) || (file.kind && target),
	)
	const targetVersion = list.find((v) => v.id === target) ?? null

	const add = async () => {
		setBusy(true)
		const packs: WorldPack[] = []
		let worlds = 0
		let templates = 0
		let added = 0
		for (const file of usable) {
			try {
				if (file.kind === 'world' && target) {
					await importWorld(target, file.path)
					worlds += 1
				} else if (file.kind === 'mod' && target) {
					await installModFile(target, file.path)
					added += 1
				} else if (file.kind === 'template' && target) {
					await importTemplate(target, file.path)
					templates += 1
				} else {
					const result = await installFile(file.path, target)
					packs.push(...result.packs)
				}
			} catch (error) {
				toast.error(`Couldn’t add ${fileName(file.path)}`, {
					description: errorText(error),
				})
			}
		}
		setBusy(false)
		queryClient.invalidateQueries({ queryKey: installedQueryKey })
		queryClient.invalidateQueries({ queryKey: ['worlds'] })
		queryClient.invalidateQueries({ queryKey: ['templates'] })
		queryClient.invalidateQueries({ queryKey: ['mods', 'installed'] })
		queryClient.invalidateQueries({ queryKey: versionsQueryKey })
		const where = targetVersion ? versionLabel(targetVersion) : 'Minecraft'
		if (worlds) {
			toast.success(
				`Added ${worlds === 1 ? 'a world' : `${worlds} worlds`} to ${where}`,
			)
		}
		if (added) {
			toast.success(
				`Added ${added === 1 ? 'a mod' : `${added} mods`} to ${where}`,
				{ description: 'Mods load the next time you play it.' },
			)
		}
		if (templates) {
			toast.success(
				`Added ${templates === 1 ? 'a world template' : `${templates} world templates`} to ${where}`,
				{
					description:
						'Make worlds from it on the Content tab, or under Create New in the game.',
				},
			)
		}
		if (packs.length) {
			toast.success(
				`Added ${packs.length === 1 ? packs[0].name : `${packs.length} packs`} to ${where}`,
			)
		}
		onClose()
		if (target && packs.some((pack) => pack.kind !== 'skin')) {
			openAddToWorld(target, packs)
		}
	}

	return (
		<Dialog onOpenChange={(open) => !open && !busy && onClose()} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						Add{' '}
						{files.length === 1
							? 'a file'
							: `${files.length} files`}{' '}
						from this PC
					</DialogTitle>
					<DialogDescription>
						Packs are checked the same way as downloads from
						BedrockNexus. Worlds are added as new worlds and
						templates as new world templates; nothing is replaced.
						{hasMods
							? ' Mods are programs, so only add ones you trust.'
							: ''}
					</DialogDescription>
				</DialogHeader>
				<div className="flex flex-col gap-4">
					<ul className="flex max-h-56 flex-col divide-y overflow-y-auto rounded-lg border bg-card">
						{files.map((file) => (
							<li
								className="flex flex-col gap-0.5 px-3 py-2"
								key={file.path}
							>
								<span className="truncate font-medium text-sm">
									{fileName(file.path)}
								</span>
								<span
									className={cn(
										'text-xs',
										file.kind &&
											(file.kind === 'pack' || target)
											? 'text-muted-foreground'
											: 'text-destructive',
									)}
								>
									{file.kind
										? KIND_TEXT[file.kind]
										: 'Not a Minecraft pack, world or template'}
								</span>
							</li>
						))}
					</ul>
					{choices.length ? (
						<div className="flex flex-col gap-2">
							<span className="font-medium text-sm">Add to</span>
							<TargetSelect
								onChange={setPicked}
								value={target}
								versions={choices}
							/>
						</div>
					) : hasMods ? (
						<div className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-3">
							<p className="min-w-52 flex-1 text-sm">
								Mods run in a modded version, a separate copy of
								Minecraft. Create one first, then add this file
								to it.
							</p>
							<Button onClick={() => setCreating(true)} size="sm">
								Create a modded version
							</Button>
						</div>
					) : null}
				</div>
				<DialogFooter>
					<Button disabled={busy} onClick={onClose} variant="outline">
						Cancel
					</Button>
					<Button
						disabled={
							busy ||
							!usable.length ||
							(isTauri() && mods.isPending)
						}
						onClick={add}
					>
						{busy
							? 'Adding…'
							: usable.length === files.length
								? 'Add'
								: `Add ${usable.length} of ${files.length}`}
					</Button>
				</DialogFooter>
				{creating ? (
					<CreateModdedDialog onOpenChange={setCreating} />
				) : null}
			</DialogContent>
		</Dialog>
	)
}

// --- Add to a world -----------------------------------------------------------

function AddToWorldDialog({
	versionId,
	packs,
	onClose,
}: {
	versionId: string
	packs: WorldPack[]
	onClose: () => void
}) {
	const queryClient = useQueryClient()
	const versions = useVersions()
	const version =
		versions.data?.versions.find((v) => v.id === versionId) ?? null
	const running = Boolean(versions.data?.running)
	const worlds = useQuery({
		queryKey: ['worlds', versionId],
		queryFn: () => listWorlds(versionId),
		enabled: isTauri(),
	})
	const installed = useInstalledPacks(versionId)
	const [busy, setBusy] = useState(false)
	// Behavior packs first: adding one also adds the packs it needs.
	const ordered = [...packs].sort(
		(a, b) => Number(a.kind !== 'behavior') - Number(b.kind !== 'behavior'),
	)
	const resourceOnly = packs.every((pack) => pack.kind === 'resource')
	const globalOn =
		resourceOnly &&
		packs.every(
			(pack) =>
				installed.data?.find((item) => item.uuid === pack.uuid)?.global,
		)

	const run = async (work: () => Promise<unknown>, failed: string) => {
		setBusy(true)
		try {
			await work()
		} catch (error) {
			toast.error(failed, { description: errorText(error) })
		}
		setBusy(false)
		queryClient.invalidateQueries({ queryKey: ['worlds', versionId] })
		queryClient.invalidateQueries({ queryKey: installedQueryKey })
	}

	const toggleWorld = (folder: string, on: boolean) =>
		run(async () => {
			for (const pack of on ? ordered : packs) {
				await setWorldPack(versionId, folder, pack.path, on)
			}
		}, 'Couldn’t change that world')

	const toggleGlobal = (on: boolean) =>
		run(async () => {
			for (const pack of packs) {
				await setPackGlobal(pack.path, on, versionId)
			}
		}, 'Couldn’t change the global packs')

	const title = packs.length === 1 ? packs[0].name : `${packs.length} packs`
	const list = worlds.data ?? []

	return (
		<Dialog onOpenChange={(open) => !open && onClose()} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						{resourceOnly
							? `Where to use ${title}`
							: `Add ${title} to a world`}
					</DialogTitle>
					<DialogDescription>
						{resourceOnly
							? 'Use it in every world, or turn it on in some.'
							: 'Add-ons only work in the worlds they’re turned on in.'}
						{version
							? ` These are the worlds in ${versionLabel(version)}.`
							: ''}
					</DialogDescription>
				</DialogHeader>
				{running ? (
					<p className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
						Close Minecraft first. It rewrites a world’s packs while
						it’s open.
					</p>
				) : null}
				<div className="flex flex-col gap-3">
					{resourceOnly ? (
						<label
							className="flex cursor-pointer items-center gap-4 rounded-lg border bg-card px-4 py-3"
							htmlFor="pack-global"
						>
							<span className="flex min-w-0 flex-1 flex-col">
								<span className="font-medium">
									Use in every world
								</span>
								<span className="text-muted-foreground text-sm">
									A global resource pack, on top of each
									world’s own packs.
								</span>
							</span>
							<Switch
								checked={globalOn}
								disabled={
									busy || running || installed.isPending
								}
								id="pack-global"
								onCheckedChange={toggleGlobal}
							/>
						</label>
					) : null}
					{worlds.isPending ? (
						<Skeleton className="h-32" />
					) : list.length === 0 ? (
						<p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground text-sm">
							There are no worlds here yet. Create one in
							Minecraft, then turn {title} on in its settings or
							come back here.
						</p>
					) : (
						<ul className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-lg border bg-card">
							{list.map((world) => {
								const on = packs.every((pack) =>
									world.packIds.includes(pack.uuid),
								)
								return (
									<li key={world.folder}>
										<label
											className="flex cursor-pointer items-center gap-3 px-3 py-2.5"
											htmlFor={`world-${world.folder}`}
										>
											<ProjectIcon
												className="size-9"
												name={world.name}
												src={world.icon}
											/>
											<span className="flex min-w-0 flex-1 flex-col">
												<span className="truncate font-medium">
													{world.name}
												</span>
												<span className="text-muted-foreground text-xs">
													{world.packs} pack
													{world.packs === 1
														? ''
														: 's'}{' '}
													on
												</span>
											</span>
											<Switch
												checked={on}
												disabled={busy || running}
												id={`world-${world.folder}`}
												onCheckedChange={(checked) =>
													toggleWorld(
														world.folder,
														checked,
													)
												}
											/>
										</label>
									</li>
								)
							})}
						</ul>
					)}
				</div>
				<DialogFooter>
					<Button onClick={onClose}>Done</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

// --- One world's packs --------------------------------------------------------

function WorldPacksDialog({
	versionId,
	folder,
	onClose,
}: {
	versionId: string
	folder: string
	onClose: () => void
}) {
	const queryClient = useQueryClient()
	const versions = useVersions()
	const running = Boolean(versions.data?.running)
	const worlds = useQuery({
		queryKey: ['worlds', versionId],
		queryFn: () => listWorlds(versionId),
		enabled: isTauri(),
	})
	const installed = useInstalledPacks(versionId)
	const [busy, setBusy] = useState(false)
	const world = worlds.data?.find((item) => item.folder === folder)
	const packs = (installed.data ?? []).filter((pack) => pack.kind !== 'skin')
	const known = new Set(packs.map((pack) => pack.uuid))
	const missing = (world?.packIds ?? []).filter(
		(id) => !known.has(id) && !world?.ownPackIds.includes(id),
	)

	const run = async (work: () => Promise<unknown>) => {
		setBusy(true)
		try {
			await work()
		} catch (error) {
			toast.error('Couldn’t change this world’s packs', {
				description: errorText(error),
			})
		}
		setBusy(false)
		queryClient.invalidateQueries({ queryKey: ['worlds', versionId] })
		queryClient.invalidateQueries({ queryKey: installedQueryKey })
	}

	const section = (kind: PackKind, title: string) => {
		const list = packs.filter((pack) => pack.kind === kind)
		if (!list.length) return null
		return (
			<div className="flex flex-col gap-1.5">
				<span className="font-medium text-muted-foreground text-xs">
					{title}
				</span>
				<ul className="flex flex-col divide-y rounded-lg border bg-card">
					{list.map((pack) => (
						<li key={pack.path}>
							<label
								className="flex cursor-pointer items-center gap-3 px-3 py-2"
								htmlFor={`wp-${pack.uuid}`}
							>
								<ProjectIcon
									className="size-8 text-sm"
									name={pack.name}
									src={pack.icon}
								/>
								<span className="flex min-w-0 flex-1 flex-col">
									<span className="truncate font-medium text-sm">
										{pack.name}
									</span>
									<span className="text-muted-foreground text-xs">
										v{pack.version}
									</span>
								</span>
								<Switch
									checked={Boolean(
										world?.packIds.includes(pack.uuid),
									)}
									disabled={busy || running || !world}
									id={`wp-${pack.uuid}`}
									onCheckedChange={(on) =>
										run(() =>
											setWorldPack(
												versionId,
												folder,
												pack.path,
												on,
											),
										)
									}
								/>
							</label>
						</li>
					))}
				</ul>
			</div>
		)
	}

	return (
		<Dialog onOpenChange={(open) => !open && onClose()} open>
			<DialogContent className="max-h-[85vh] overflow-y-auto">
				<DialogHeader>
					<DialogTitle>
						Packs in {world?.name ?? 'this world'}
					</DialogTitle>
					<DialogDescription>
						Turning on an add-on also turns on the packs it needs.
						The world picks these up the next time it opens.
					</DialogDescription>
				</DialogHeader>
				{running ? (
					<p className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
						Close Minecraft first. It rewrites a world’s packs while
						it’s open.
					</p>
				) : null}
				{worlds.isPending || installed.isPending ? (
					<Skeleton className="h-40" />
				) : !world ? (
					<p className="text-muted-foreground text-sm">
						That world isn’t there any more.
					</p>
				) : (
					<div className="flex flex-col gap-4">
						{missing.length ? (
							<div className="flex flex-col gap-1.5">
								<span className="font-medium text-destructive text-xs">
									Missing from this version
								</span>
								<ul className="flex flex-col divide-y rounded-lg border border-destructive/30 bg-card">
									{missing.map((id) => (
										<li
											className="flex items-center gap-3 px-3 py-2"
											key={id}
										>
											<span className="min-w-0 flex-1 truncate font-mono text-muted-foreground text-xs">
												{id}
											</span>
											<Button
												disabled={busy || running}
												onClick={() =>
													run(() =>
														removeWorldPack(
															versionId,
															folder,
															id,
														),
													)
												}
												size="sm"
												variant="ghost"
											>
												Remove
											</Button>
										</li>
									))}
								</ul>
								<span className="text-muted-foreground text-xs">
									The world asks for these packs but they
									aren’t installed here. Install them, or
									remove them from the world.
								</span>
							</div>
						) : null}
						{world.ownPackIds.length ? (
							<p className="text-muted-foreground text-xs">
								{world.ownPackIds.length === 1
									? '1 pack is'
									: `${world.ownPackIds.length} packs are`}{' '}
								stored inside the world itself and always come
								with it.
							</p>
						) : null}
						{section('behavior', 'Add-ons')}
						{section('resource', 'Resource packs')}
						{packs.length === 0 ? (
							<p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground text-sm">
								No packs are installed in this version yet.
							</p>
						) : null}
					</div>
				)}
				<DialogFooter>
					<Button onClick={onClose}>Done</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

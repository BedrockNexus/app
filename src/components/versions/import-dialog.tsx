import { FolderOpenIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import {
	type QueryClient,
	useQuery,
	useQueryClient,
} from '@tanstack/react-query'
import { useState } from 'react'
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
import { installedQueryKey } from '@/hooks/use-install'
import { useLoaders } from '@/hooks/use-modded'
import {
	ensureListening,
	setSelectedVersion,
	useSelectedVersion,
	useVersions,
	versionsQueryKey,
} from '@/hooks/use-versions'
import { formatBytes, formatRelative } from '@/lib/format'
import { createModded, isModded, newerThan } from '@/lib/modded'
import {
	getImportSources,
	type ImportSource,
	LAUNCHER_LABELS,
	pickImportFolder,
	runImport,
} from '@/lib/transfer'
import { cn } from '@/lib/utils'
import { supports, versionLabel } from '@/lib/versions'

const NEW_MODDED = 'new-modded'

const plural = (count: number, word: string) =>
	`${count} ${word}${count === 1 ? '' : 's'}`

const summary = (source: ImportSource) =>
	[
		source.version ? `Minecraft ${source.version}` : null,
		plural(source.worlds.length, 'world'),
		source.packs ? plural(source.packs, 'pack') : null,
		source.mods.length ? plural(source.mods.length, 'mod') : null,
	]
		.filter(Boolean)
		.join(' · ')

async function bring(
	queryClient: QueryClient,
	source: ImportSource,
	target: { id: string } | { name: string; loader: string },
	wanted: { worlds: string[]; allPacks: boolean; mods: boolean },
) {
	const toastId = toast.loading(`Bringing over ${source.name}…`, {
		description:
			'loader' in target
				? 'Making the modded version first. This can take a few minutes.'
				: undefined,
	})
	try {
		let id = 'id' in target ? target.id : null
		if (!id && 'loader' in target) {
			ensureListening()
			id = await createModded(
				target.name,
				target.loader,
				null,
				source.path,
			)
		}
		if (!id) return
		const done = await runImport(id, { path: source.path, ...wanted })
		setSelectedVersion(id)
		const parts = [
			done.worlds ? plural(done.worlds, 'world') : null,
			done.packs ? plural(done.packs, 'pack') : null,
			done.mods ? plural(done.mods, 'mod') : null,
		].filter(Boolean)
		toast.success(
			parts.length
				? `Brought over ${parts.join(', ')}`
				: 'Everything was already there',
			{
				id: toastId,
				description: 'It’s picked next to Play.',
			},
		)
	} catch (error) {
		toast.error(`Couldn’t bring over ${source.name}`, {
			id: toastId,
			description: String(error),
		})
	} finally {
		for (const queryKey of [
			versionsQueryKey,
			installedQueryKey,
			['worlds'],
			['mods', 'installed'],
		]) {
			queryClient.invalidateQueries({ queryKey })
		}
	}
}

/** Copies worlds, packs and mods from another launcher or a folder. */
export function ImportDialog({ onClose }: { onClose: () => void }) {
	const found = useQuery({
		queryKey: ['import-sources'],
		queryFn: getImportSources,
		staleTime: 0,
	})
	const [folders, setFolders] = useState<ImportSource[]>([])
	const [pickedPath, setPickedPath] = useState<string | null>(null)
	const [picking, setPicking] = useState(false)
	const sources = [...folders, ...(found.data ?? [])]
	const source = sources.find((item) => item.path === pickedPath) ?? null

	const pickFolder = async () => {
		setPicking(true)
		try {
			const folder = await pickImportFolder()
			if (!folder) return
			setFolders((list) => [
				folder,
				...list.filter((item) => item.path !== folder.path),
			])
			setPickedPath(folder.path)
		} catch (error) {
			toast.error('Nothing to bring over', { description: String(error) })
		} finally {
			setPicking(false)
		}
	}

	if (source) {
		return (
			<ImportFrom
				key={source.path}
				onBack={() => setPickedPath(null)}
				onClose={onClose}
				source={source}
			/>
		)
	}
	return (
		<Dialog onOpenChange={(open) => !open && onClose()} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Bring over from another launcher</DialogTitle>
					<DialogDescription>
						Worlds, packs and mods are copied. Nothing changes in
						the other launcher.
					</DialogDescription>
				</DialogHeader>
				{found.isPending ? (
					<Skeleton className="h-28" />
				) : sources.length ? (
					<ul className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-lg border bg-card">
						{sources.map((item) => (
							<li key={item.path}>
								<button
									className="flex w-full flex-col gap-0.5 px-3.5 py-3 text-left hover:bg-secondary"
									onClick={() => setPickedPath(item.path)}
									type="button"
								>
									<span className="font-semibold text-sm">
										{item.name}
									</span>
									<span className="text-muted-foreground text-xs">
										{LAUNCHER_LABELS[item.launcher]} ·{' '}
										{summary(item)}
									</span>
								</button>
							</li>
						))}
					</ul>
				) : (
					<p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground text-sm">
						No other launcher was found where they usually keep
						their files. If yours is somewhere else, pick its
						folder.
					</p>
				)}
				<DialogFooter>
					<Button onClick={onClose} variant="outline">
						Cancel
					</Button>
					<Button
						disabled={picking}
						onClick={pickFolder}
						variant={sources.length ? 'secondary' : 'default'}
					>
						<HugeiconsIcon icon={FolderOpenIcon} />
						{picking ? 'Looking for worlds…' : 'Pick a folder…'}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

function ImportFrom({
	source,
	onBack,
	onClose,
}: {
	source: ImportSource
	onBack: () => void
	onClose: () => void
}) {
	const queryClient = useQueryClient()
	const overview = useVersions().data
	const rows = overview?.versions ?? []
	const selected = useSelectedVersion()
	const hasMods = source.mods.length > 0
	const loaders = useLoaders(hasMods)
	const loader = hasMods
		? (loaders.data?.find(
				(item) =>
					source.version &&
					supports([source.version], { version: item.gameVersion }),
			) ?? null)
		: null
	const [pickedTarget, setPickedTarget] = useState<string | null>(null)
	const [worlds, setWorlds] = useState(
		source.worlds.map((world) => world.path),
	)
	const [allPacks, setAllPacks] = useState(source.worlds.length === 0)
	const [withMods, setWithMods] = useState(true)

	let moddedName = source.name.slice(0, 35)
	for (
		let n = 2;
		rows.some(
			(row) =>
				row.modded?.name.toLowerCase() === moddedName.toLowerCase(),
		);
		n++
	) {
		moddedName = `${source.name.slice(0, 35)} (${n})`
	}
	const items = [
		...(loader
			? [
					{
						value: NEW_MODDED,
						label: `A new modded version (${loader.gameVersion})`,
					},
				]
			: []),
		...rows.map((row) => ({ value: row.id, label: versionLabel(row) })),
	]
	const target =
		items.find((item) => item.value === pickedTarget)?.value ??
		(loader ? NEW_MODDED : null) ??
		(hasMods ? rows.find(isModded)?.id : null) ??
		selected?.id ??
		rows[0]?.id ??
		null
	const row = rows.find((item) => item.id === target) ?? null
	const modsFit = target === NEW_MODDED || isModded(row)
	const game = target === NEW_MODDED ? loader?.gameVersion : row?.version
	// Worlds saved by a newer game don't open in an older one.
	const tooOld =
		source.version && game && newerThan(source.version, game) && worlds[0]
	const running = Boolean(overview?.running)
	const nothing = !worlds.length && !allPacks && !(withMods && modsFit)

	return (
		<Dialog onOpenChange={(open) => !open && onClose()} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Bring over {source.name}</DialogTitle>
					<DialogDescription>
						{LAUNCHER_LABELS[source.launcher]} · {summary(source)}
					</DialogDescription>
				</DialogHeader>
				{hasMods && loaders.isPending ? (
					<Skeleton className="h-52" />
				) : (
					<div className="flex flex-col gap-4">
						{source.worlds.length ? (
							<ul className="flex max-h-60 flex-col divide-y overflow-y-auto rounded-lg border bg-card">
								{source.worlds.map((world) => (
									<li key={world.path}>
										<label
											className="flex items-center gap-3 px-3.5 py-2.5"
											htmlFor={world.path}
										>
											<ProjectIcon
												className="size-9 text-sm"
												name={world.name}
												src={world.icon}
											/>
											<span className="flex min-w-0 flex-1 flex-col">
												<span className="truncate font-medium text-sm">
													{world.name}
												</span>
												<span className="text-muted-foreground text-xs">
													{[
														formatBytes(world.size),
														world.modified
															? `played ${formatRelative(world.modified)}`
															: null,
													]
														.filter(Boolean)
														.join(' · ')}
												</span>
											</span>
											<Switch
												checked={worlds.includes(
													world.path,
												)}
												id={world.path}
												onCheckedChange={(on) =>
													setWorlds((list) =>
														on
															? [
																	...list,
																	world.path,
																]
															: list.filter(
																	(item) =>
																		item !==
																		world.path,
																),
													)
												}
											/>
										</label>
									</li>
								))}
							</ul>
						) : null}
						<div className="flex flex-col gap-2">
							<Label>Bring it into</Label>
							{items.length && target ? (
								<Select
									items={items}
									onValueChange={(value) =>
										setPickedTarget(value as string)
									}
									value={target}
								>
									<SelectTrigger
										aria-label="Bring it into"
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
							) : (
								<p className="text-destructive text-sm">
									Install a version of Minecraft first.
								</p>
							)}
							{target === NEW_MODDED ? (
								<p className="text-muted-foreground text-xs">
									Uses the game files already on this PC when
									they match Microsoft’s. Otherwise Minecraft
									is downloaded again.
								</p>
							) : null}
							{tooOld ? (
								<p className="text-amber-300 text-xs">
									These worlds were played in {source.version}
									. Minecraft {game} is older and may not open
									them.
								</p>
							) : null}
						</div>
						{source.packs ? (
							<label
								className="flex items-center gap-3 text-sm"
								htmlFor="import-packs"
							>
								<Switch
									checked={allPacks}
									id="import-packs"
									onCheckedChange={setAllPacks}
								/>
								<span className="flex flex-col">
									{source.packs === 1
										? 'Bring its pack'
										: `Bring all ${source.packs} packs`}
									<span className="text-muted-foreground text-xs">
										The ones your worlds use come along
										either way.
									</span>
								</span>
							</label>
						) : null}
						{hasMods ? (
							<label
								className={cn(
									'flex items-center gap-3 text-sm',
									!modsFit && 'text-muted-foreground',
								)}
								htmlFor="import-mods"
							>
								<Switch
									checked={withMods && modsFit}
									disabled={!modsFit}
									id="import-mods"
									onCheckedChange={setWithMods}
								/>
								<span className="flex flex-col">
									{source.mods.length === 1
										? 'Bring its mod and its settings'
										: `Bring its ${source.mods.length} mods and their settings`}
									<span className="text-muted-foreground text-xs">
										{modsFit
											? source.mods.join(', ')
											: 'Mods only run in a modded version.'}
									</span>
								</span>
							</label>
						) : null}
						{running ? (
							<p className="text-muted-foreground text-xs">
								Close Minecraft first.
							</p>
						) : null}
					</div>
				)}
				<DialogFooter>
					<Button onClick={onBack} variant="outline">
						Back
					</Button>
					<Button
						disabled={
							running ||
							!target ||
							nothing ||
							(hasMods && loaders.isPending)
						}
						onClick={() => {
							if (!target) return
							bring(
								queryClient,
								source,
								target === NEW_MODDED && loader
									? {
											name: moddedName,
											loader: loader.version,
										}
									: { id: target },
								{
									worlds,
									allPacks,
									mods: withMods && modsFit,
								},
							)
							onClose()
						}}
					>
						Bring over
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

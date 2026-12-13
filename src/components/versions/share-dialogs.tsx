import {
	type QueryClient,
	useQuery,
	useQueryClient,
} from '@tanstack/react-query'
import { useState } from 'react'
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
import { installedQueryKey } from '@/hooks/use-install'
import { useInstalledPacks } from '@/hooks/use-installed'
import { useInstalledMods } from '@/hooks/use-modded'
import { usePackLookup } from '@/hooks/use-updates'
import {
	ensureListening,
	setSelectedVersion,
	useSelectedVersion,
	useVersions,
	versionsQueryKey,
} from '@/hooks/use-versions'
import type { ContentSection } from '@/lib/api/client'
import { contentReleasesQuery, modReleasesQuery } from '@/lib/api/queries'
import { formatBytes } from '@/lib/format'
import {
	createModded,
	installMod,
	isModded,
	modRequest,
	setModEnabled,
} from '@/lib/modded'
import { installRelease, isTauri, setGlobalOrder } from '@/lib/native'
import {
	addFromSharedSetup,
	exportSetup,
	pickShareTarget,
	type Reference,
	readSharedSetup,
	type SharedSetup,
} from '@/lib/transfer'
import {
	createSetup,
	EDITION_LABELS,
	isMainSetup,
	listWorlds,
	supports,
	type VersionInfo,
	versionLabel,
} from '@/lib/versions'

const plural = (count: number, word: string) =>
	`${count} ${word}${count === 1 ? '' : 's'}`

const MAX_NAME = 40

const errorText = (error: unknown) =>
	error instanceof Error ? error.message : String(error)

/** "A, B and 3 more". */
function names(list: string[], shown = 4) {
	const more = list.length - shown
	return more > 0
		? `${list.slice(0, shown).join(', ')} and ${more} more`
		: list.join(', ')
}

// --- Sharing ------------------------------------------------------------------

/** Saves a version or setup as a file to send to someone. */
export function ShareSetupDialog({
	version,
	onClose,
}: {
	version: VersionInfo
	onClose: () => void
}) {
	const packs = useInstalledPacks(version.id)
	const lookup = usePackLookup(packs.data)
	const mods = useInstalledMods(isModded(version) ? version.id : null)
	const worlds = useQuery({
		queryKey: ['worlds', version.id],
		queryFn: () => listWorlds(version.id),
		enabled: isTauri(),
	})
	const running = Boolean(useVersions().data?.running)
	const [name, setName] = useState(
		(version.setupName ?? versionLabel(version)).slice(0, MAX_NAME),
	)
	const [picked, setPicked] = useState<string[]>([])
	const [busy, setBusy] = useState(false)

	const items = [...(lookup.packs ?? packs.data ?? []), ...(mods.data ?? [])]
	const inside = items.filter((item) => !item.source)
	const online = items.length - inside.length
	const pending =
		packs.isPending ||
		lookup.isPending ||
		worlds.isPending ||
		(isModded(version) && mods.isPending)

	const share = async () => {
		setBusy(true)
		try {
			const path = await pickShareTarget(name)
			if (!path) return
			await exportSetup(
				version.id,
				{
					name,
					worlds: picked,
					known: (lookup.packs ?? []).flatMap(({ uuid, source }) =>
						source
							? [
									{
										uuid,
										source: {
											section: source.section,
											id: source.id,
											version: source.version,
										},
									},
								]
							: [],
					),
				},
				path,
			)
			toast.success(`Saved ${name}`, {
				description: `Send ${path} to a friend. They open it from Versions in their app.`,
			})
			onClose()
		} catch (error) {
			toast.error('Couldn’t save the setup', {
				description: errorText(error),
			})
		} finally {
			setBusy(false)
		}
	}

	return (
		<Dialog onOpenChange={(open) => !open && !busy && onClose()} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Share {versionLabel(version)}</DialogTitle>
					<DialogDescription>
						Saves its packs{isModded(version) ? ' and mods' : ''} as
						one file. A friend opens it in BedrockNexus and gets the
						same setup.
					</DialogDescription>
				</DialogHeader>
				{pending ? (
					<Skeleton className="h-44" />
				) : (
					<div className="flex flex-col gap-4">
						<div className="flex flex-col gap-2">
							<Label htmlFor="share-name">Name</Label>
							<Input
								id="share-name"
								maxLength={MAX_NAME}
								onChange={(event) =>
									setName(event.target.value)
								}
								value={name}
							/>
						</div>
						<ul className="flex flex-col gap-1.5 rounded-lg border bg-card px-3.5 py-3 text-sm">
							{items.length === 0 ? (
								<li className="text-muted-foreground">
									Nothing is installed here yet.
								</li>
							) : null}
							{online ? (
								<li>
									{online} from BedrockNexus{' '}
									<span className="text-muted-foreground">
										download again for your friend
									</span>
								</li>
							) : null}
							{inside.length ? (
								<li>
									{names(inside.map((item) => item.name))}{' '}
									<span className="text-muted-foreground">
										{inside.length === 1 ? 'goes' : 'go'} in
										the file. Only share what you’re allowed
										to pass on.
									</span>
								</li>
							) : null}
							{isModded(version) ? (
								<li className="text-muted-foreground">
									Your mods’ settings stay with you.
								</li>
							) : null}
						</ul>
						{worlds.data?.length ? (
							<div className="flex flex-col gap-2">
								<span className="font-medium text-sm">
									Worlds to include
								</span>
								<ul className="flex max-h-48 flex-col divide-y overflow-y-auto rounded-lg border bg-card">
									{worlds.data.map((world) => (
										<li key={world.folder}>
											<label
												className="flex items-center gap-3 px-3.5 py-2.5"
												htmlFor={`share-${world.folder}`}
											>
												<span className="flex min-w-0 flex-1 flex-col">
													<span className="truncate font-medium text-sm">
														{world.name}
													</span>
													<span className="text-muted-foreground text-xs">
														{formatBytes(
															world.size,
														)}
													</span>
												</span>
												<Switch
													checked={picked.includes(
														world.folder,
													)}
													disabled={running}
													id={`share-${world.folder}`}
													onCheckedChange={(on) =>
														setPicked((list) =>
															on
																? [
																		...list,
																		world.folder,
																	]
																: list.filter(
																		(
																			item,
																		) =>
																			item !==
																			world.folder,
																	),
														)
													}
												/>
											</label>
										</li>
									))}
								</ul>
								{running ? (
									<p className="text-muted-foreground text-xs">
										Close Minecraft to include worlds.
									</p>
								) : null}
							</div>
						) : null}
					</div>
				)}
				<DialogFooter>
					<Button disabled={busy} onClick={onClose} variant="outline">
						Cancel
					</Button>
					<Button
						disabled={busy || pending || !name.trim()}
						onClick={share}
					>
						{busy ? 'Saving…' : 'Save file…'}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

// --- Opening one --------------------------------------------------------------

const REFERENCE_ID = /^[A-Za-z0-9_-]{1,64}$/

async function installPack(
	queryClient: QueryClient,
	id: string,
	name: string,
	source: Reference,
) {
	const section = (['addons', 'resource-packs'] as ContentSection[]).find(
		(item) => item === source.section,
	)
	if (!section || !REFERENCE_ID.test(source.id)) {
		throw new Error('Unknown listing')
	}
	const releases = await queryClient.fetchQuery(
		contentReleasesQuery(section, source.id),
	)
	const release = releases.find((item) => item.version === source.version)
	if (!release?.downloadUrl) throw new Error('Not available any more')
	await installRelease(
		{
			section,
			id: source.id,
			name,
			version: release.version,
			downloadUrl: release.downloadUrl,
			sha256: release.sha256 ?? null,
		},
		id,
	)
}

async function installSharedMod(
	queryClient: QueryClient,
	id: string,
	source: Reference,
	enabled: boolean,
) {
	if (!REFERENCE_ID.test(source.id)) throw new Error('Unknown listing')
	const releases = await queryClient.fetchQuery(modReleasesQuery(source.id))
	const release = releases.find((item) => item.version === source.version)
	const request = release ? modRequest(source.id, release) : null
	if (!request) throw new Error('Not available any more')
	const folder = await installMod(id, request)
	if (!enabled) await setModEnabled(id, folder, false)
}

/** Makes the setup, then fills it. Keeps going when one thing is missing,
 * and says at the end what it was. */
async function openSetup(
	queryClient: QueryClient,
	path: string,
	shared: SharedSetup,
	name: string,
	versionId: string | null,
	worlds: boolean,
) {
	const toastId = toast.loading(`Setting up ${name}…`, {
		description: shared.loader
			? 'Making the modded version. This can take a few minutes.'
			: undefined,
	})
	const step = (text: string) =>
		toast.loading(`Setting up ${name}…`, {
			id: toastId,
			description: text,
		})
	let id: string | null = null
	try {
		ensureListening()
		id = shared.loader
			? await createModded(name, shared.loader, null)
			: await createSetup(versionId as string, name, null)
		step('Adding what’s in the file')
		const added = await addFromSharedSetup(id, path, worlds)
		const failed = [...added.failed]

		// An add-on is often two packs from one release.
		const seen = new Set<string>()
		const packs = shared.packs.filter(({ source }) => {
			if (!source) return false
			const key = `${source.section}/${source.id}/${source.version}`
			return seen.has(key) ? false : seen.add(key)
		})
		const online = [...packs, ...shared.mods.filter((mod) => mod.source)]
		for (const [index, item] of online.entries()) {
			step(`${item.name} (${index + 1} of ${online.length})`)
			try {
				const source = item.source as Reference
				if ('enabled' in item) {
					await installSharedMod(
						queryClient,
						id,
						source,
						item.enabled,
					)
				} else {
					await installPack(queryClient, id, item.name, source)
				}
			} catch {
				failed.push(item.name)
			}
		}
		if (shared.globalPacks.length) {
			try {
				await setGlobalOrder(shared.globalPacks, id)
			} catch {
				failed.push('turning on its global resource packs')
			}
		}
		setSelectedVersion(id)
		if (failed.length) {
			toast.warning(`${name} is ready, with something missing`, {
				id: toastId,
				description: `Couldn’t add: ${names(failed, 6)}.`,
				duration: 15_000,
			})
		} else {
			toast.success(`${name} is ready`, {
				id: toastId,
				description: 'It’s picked next to Play.',
			})
		}
	} catch (error) {
		toast.error(
			id ? `Couldn’t finish ${name}` : `Couldn’t set up ${name}`,
			{ id: toastId, description: errorText(error) },
		)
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

/** Shows what's in a shared file and makes a setup from it. */
export function OpenSharedSetupDialog({
	path,
	onClose,
}: {
	path: string
	onClose: () => void
}) {
	const queryClient = useQueryClient()
	const file = useQuery({
		queryKey: ['shared-setup', path],
		queryFn: () => readSharedSetup(path),
		retry: false,
		staleTime: 0,
	})
	const overview = useVersions().data
	const rows = overview?.versions ?? []
	const selected = useSelectedVersion()
	const [typedName, setTypedName] = useState<string | null>(null)
	const [pickedBase, setPickedBase] = useState<string | null>(null)
	const [worlds, setWorlds] = useState(true)
	const shared = file.data

	const bases = rows.filter(
		(row) => isMainSetup(row) && row.edition === shared?.edition,
	)
	const base =
		bases.find((row) => row.id === pickedBase) ??
		bases.find((row) => shared && supports([shared.version], row)) ??
		bases.find((row) => row.id === selected?.baseId) ??
		bases[0] ??
		null
	const taken = (name: string) => {
		const lower = name.trim().toLowerCase()
		return shared?.loader
			? rows.some((row) => row.modded?.name.toLowerCase() === lower)
			: lower === 'main' ||
					rows.some(
						(row) =>
							row.baseId === base?.id &&
							row.setupName?.toLowerCase() === lower,
					)
	}
	const wanted = (shared?.name.trim() || 'Shared setup').slice(0, MAX_NAME)
	let suggested = wanted
	for (let n = 2; taken(suggested); n++) {
		suggested = `${wanted.slice(0, MAX_NAME - 5)} (${n})`
	}
	const name = typedName ?? suggested
	const insideMods = shared?.mods.filter((mod) => !mod.source) ?? []
	const running = Boolean(overview?.running)
	const otherGame =
		shared && base && !shared.loader && !supports([shared.version], base)

	return (
		<Dialog onOpenChange={(open) => !open && onClose()} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						{shared
							? `Set up ${shared.name || 'this'}?`
							: 'Open a shared setup'}
					</DialogTitle>
					<DialogDescription>
						{!shared
							? 'Reading the file.'
							: shared.loader
								? `A modded version with LeviLamina ${shared.loader} on Minecraft ${shared.version}. Your other versions stay as they are.`
								: `Made on ${EDITION_LABELS[shared.edition]} ${shared.version}. It becomes a new setup with its own worlds; yours stay as they are.`}
					</DialogDescription>
				</DialogHeader>
				{file.isPending ? (
					<Skeleton className="h-44" />
				) : !shared ? (
					<p className="text-destructive text-sm">
						{errorText(file.error)}
					</p>
				) : (
					<div className="flex flex-col gap-4">
						<ul className="flex flex-col gap-1.5 rounded-lg border bg-card px-3.5 py-3 text-sm">
							{shared.packs.length ? (
								<li>
									<span className="font-medium">
										{plural(shared.packs.length, 'pack')}:
									</span>{' '}
									<span className="text-muted-foreground">
										{names(
											shared.packs.map((p) => p.name),
											6,
										)}
									</span>
								</li>
							) : null}
							{shared.mods.length ? (
								<li>
									<span className="font-medium">
										{plural(shared.mods.length, 'mod')}:
									</span>{' '}
									<span className="text-muted-foreground">
										{names(
											shared.mods.map((m) => m.name),
											6,
										)}
									</span>
								</li>
							) : null}
							{shared.worlds.length ? (
								<li>
									<span className="font-medium">
										{plural(shared.worlds.length, 'world')}:
									</span>{' '}
									<span className="text-muted-foreground">
										{names(
											shared.worlds.map((w) => w.name),
											6,
										)}
									</span>
								</li>
							) : null}
							{shared.packs.length +
								shared.mods.length +
								shared.worlds.length ===
							0 ? (
								<li className="text-muted-foreground">
									It has no packs, mods or worlds.
								</li>
							) : null}
						</ul>
						{insideMods.length ? (
							<p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-3 text-sm">
								{names(insideMods.map((mod) => mod.name))}{' '}
								{insideMods.length === 1 ? 'comes' : 'come'}{' '}
								from the file, not from BedrockNexus. Mods are
								programs that can do anything on your PC, so
								only continue if you trust who sent it.
							</p>
						) : null}
						<div className="flex flex-col gap-2">
							<Label htmlFor="shared-name">Name</Label>
							<Input
								id="shared-name"
								maxLength={MAX_NAME}
								onChange={(event) =>
									setTypedName(event.target.value)
								}
								value={name}
							/>
							{typedName !== null && taken(name) ? (
								<p className="text-destructive text-xs">
									You already have one called {name.trim()}.
								</p>
							) : null}
						</div>
						{shared.loader ? null : base ? (
							<div className="flex flex-col gap-2">
								<Label>Add it to</Label>
								<Select
									items={bases.map((row) => ({
										value: row.id,
										label: versionLabel(row),
									}))}
									onValueChange={(id) =>
										setPickedBase(id as string)
									}
									value={base.id}
								>
									<SelectTrigger
										aria-label="Add it to"
										className="w-full"
									>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{bases.map((row) => (
											<SelectItem
												key={row.id}
												value={row.id}
											>
												{versionLabel(row)}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
								{otherGame ? (
									<p className="text-amber-300 text-xs">
										It was made on {shared.version}, so some
										of it may not work here. You can get
										that version under Get more versions.
									</p>
								) : null}
							</div>
						) : (
							<p className="text-destructive text-sm">
								Install a{' '}
								{EDITION_LABELS[shared.edition].toLowerCase()}{' '}
								version of Minecraft first, then open this file
								again.
							</p>
						)}
						{shared.worlds.length ? (
							<label
								className="flex items-center gap-3 text-sm"
								htmlFor="shared-worlds"
							>
								<Switch
									checked={worlds}
									id="shared-worlds"
									onCheckedChange={setWorlds}
								/>
								{shared.worlds.length === 1
									? 'Add its world'
									: `Add its ${shared.worlds.length} worlds`}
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
					<Button onClick={onClose} variant="outline">
						{shared ? 'Cancel' : 'Close'}
					</Button>
					{shared ? (
						<Button
							disabled={
								running ||
								!name.trim() ||
								taken(name) ||
								(!shared.loader && !base)
							}
							onClick={() => {
								openSetup(
									queryClient,
									path,
									shared,
									name.trim(),
									base?.id ?? null,
									worlds,
								)
								onClose()
							}}
						>
							Set it up
						</Button>
					) : null}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

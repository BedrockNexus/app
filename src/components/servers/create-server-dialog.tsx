import { Tick02Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useMemo, useState } from 'react'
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
import { Progress } from '@/components/ui/progress'
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { localServersQueryKey } from '@/hooks/use-local-servers'
import { useSelectedVersion, useVersions } from '@/hooks/use-versions'
import { formatBytes } from '@/lib/format'
import { openExternal } from '@/lib/open'
import {
	type CreateProgress,
	type CreateServerRequest,
	createServer,
	findServerVersion,
	latestServerVersions,
	onCreateProgress,
} from '@/lib/servers'
import { cn } from '@/lib/utils'
import {
	EDITION_LABELS,
	type Edition,
	isMainSetup,
	listWorlds,
	versionLabel,
} from '@/lib/versions'

type Step = 'software' | 'settings' | 'world'
const STEPS: { id: Step; label: string }[] = [
	{ id: 'software', label: 'Software' },
	{ id: 'settings', label: 'Settings' },
	{ id: 'world', label: 'World' },
]

const SOFTWARE = [
	{
		id: 'bds',
		name: 'Bedrock Dedicated Server',
		by: 'Mojang',
		note: 'The official server. Vanilla gameplay, add-ons, and the exact game version.',
		ready: true,
	},
	{
		id: 'axolotl',
		name: 'axolotl-pm',
		by: 'PocketMine-MP fork',
		note: 'Plugins from BedrockNexus. Needs PHP, which the app will set up.',
		ready: false,
	},
	{
		id: 'pnx',
		name: 'PowerNukkitX',
		by: 'Nukkit family',
		note: 'Java plugins and many vanilla features. Needs Java.',
		ready: false,
	},
] as const

const EULA = 'https://www.minecraft.net/eula'
const PRIVACY = 'https://go.microsoft.com/fwlink/?LinkId=521839'

/** What the server is built from: a latest build, or a game version here. */
type VersionChoice =
	| { kind: 'latest'; edition: Edition }
	| { kind: 'game'; edition: Edition; version: string }

const choiceKey = (choice: VersionChoice) =>
	choice.kind === 'latest'
		? `latest:${choice.edition}`
		: `game:${choice.edition}:${choice.version}`

function Field({
	label,
	htmlFor,
	children,
	hint,
}: {
	label: string
	htmlFor?: string
	children: React.ReactNode
	hint?: string
}) {
	return (
		<div className="flex flex-col gap-2">
			<Label htmlFor={htmlFor}>{label}</Label>
			{children}
			{hint ? (
				<p className="text-muted-foreground text-xs">{hint}</p>
			) : null}
		</div>
	)
}

function SimpleSelect<T extends string>({
	label,
	value,
	options,
	onChange,
}: {
	label: string
	value: T
	options: { value: T; label: string }[]
	onChange: (value: T) => void
}) {
	return (
		<Select
			items={options}
			onValueChange={(next) => onChange(next as T)}
			value={value}
		>
			<SelectTrigger aria-label={label} className="w-full">
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map((option) => (
					<SelectItem key={option.value} value={option.value}>
						{option.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	)
}

function SwitchRow({
	id,
	label,
	hint,
	checked,
	onChange,
}: {
	id: string
	label: string
	hint: string
	checked: boolean
	onChange: (checked: boolean) => void
}) {
	return (
		<label className="flex items-start gap-3" htmlFor={id}>
			<Switch checked={checked} id={id} onCheckedChange={onChange} />
			<span className="flex flex-col gap-0.5">
				<span className="font-medium text-sm">{label}</span>
				<span className="text-muted-foreground text-xs">{hint}</span>
			</span>
		</label>
	)
}

export function CreateServerDialog({
	open,
	onOpenChange,
}: {
	open: boolean
	onOpenChange: (open: boolean) => void
}) {
	const navigate = useNavigate()
	const queryClient = useQueryClient()
	const ids = useId()
	const versions = useVersions()
	const selected = useSelectedVersion()
	const latest = useQuery({
		queryKey: ['server-latest'],
		queryFn: latestServerVersions,
		staleTime: 30 * 60 * 1000,
	})

	const [step, setStep] = useState<Step>('software')
	const [name, setName] = useState('My server')
	const [gamemode, setGamemode] =
		useState<CreateServerRequest['gamemode']>('survival')
	const [difficulty, setDifficulty] =
		useState<CreateServerRequest['difficulty']>('normal')
	const [maxPlayers, setMaxPlayers] = useState('10')
	const [allowCheats, setAllowCheats] = useState(false)
	const [allowList, setAllowList] = useState(false)
	const [worldKind, setWorldKind] = useState<'new' | 'copy'>('new')
	const [seed, setSeed] = useState('')
	const [worldSetup, setWorldSetup] = useState<string | null>(null)
	const [worldFolder, setWorldFolder] = useState<string | null>(null)
	const [agreed, setAgreed] = useState(false)
	const [progress, setProgress] = useState<CreateProgress | null>(null)

	// Versions installed here, so "Play on this server" works right away.
	const rows = versions.data?.versions ?? []
	const choices = useMemo(() => {
		const games = new Map<string, VersionChoice>()
		for (const row of rows.filter(isMainSetup)) {
			const choice: VersionChoice = {
				kind: 'game',
				edition: row.edition,
				version: row.version,
			}
			games.set(choiceKey(choice), choice)
		}
		const list: { choice: VersionChoice; label: string }[] = [
			...[...games.values()].map((choice) => ({
				choice,
				label: `Same as your ${EDITION_LABELS[choice.edition]} ${choice.kind === 'game' ? choice.version : ''}`,
			})),
			{
				choice: { kind: 'latest', edition: 'release' },
				label: `Latest release${latest.data ? ` (${latest.data.release})` : ''}`,
			},
			{
				choice: { kind: 'latest', edition: 'preview' },
				label: `Latest preview${latest.data ? ` (${latest.data.preview})` : ''}`,
			},
		]
		return list
	}, [rows, latest.data])
	const [versionKey, setVersionKey] = useState<string | null>(null)
	useEffect(() => {
		if (versionKey || choices.length === 0) return
		const preferred = selected
			? `game:${selected.edition}:${selected.version}`
			: null
		setVersionKey(
			choices.find((item) => choiceKey(item.choice) === preferred)
				? preferred
				: choiceKey(choices[0].choice),
		)
	}, [choices, selected, versionKey])
	const version = choices.find(
		(item) => choiceKey(item.choice) === versionKey,
	)?.choice

	const sources = rows.filter(
		(row) =>
			row.worlds > 0 && (!version || row.edition === version.edition),
	)
	const worlds = useQuery({
		queryKey: ['worlds', worldSetup],
		queryFn: () => listWorlds(worldSetup as string),
		enabled: Boolean(worldSetup) && worldKind === 'copy',
	})
	// Start the pickers on the first setup and world, not empty.
	useEffect(() => {
		if (worldKind !== 'copy') return
		if (!worldSetup || !sources.some((row) => row.id === worldSetup)) {
			setWorldSetup(sources[0]?.id ?? null)
			setWorldFolder(null)
		}
	}, [worldKind, worldSetup, sources])
	useEffect(() => {
		if (!worldFolder && worlds.data?.[0])
			setWorldFolder(worlds.data[0].folder)
	}, [worldFolder, worlds.data])

	useEffect(() => {
		if (!open) return
		const stop = onCreateProgress((event) => {
			if (event.id === ids) setProgress(event)
		})
		return () => {
			stop.then((unlisten) => unlisten())
		}
	}, [open, ids])

	const create = useMutation({
		mutationFn: async () => {
			if (!version) throw new Error('Pick a version.')
			let build: string | null
			if (version.kind === 'latest') {
				const found = latest.data ?? (await latestServerVersions())
				build = found[version.edition]
			} else {
				setProgress({
					id: ids,
					stage: 'downloading',
					received: 0,
					total: null,
				})
				build = await findServerVersion(
					version.edition,
					version.version,
				)
				if (!build) {
					throw new Error(
						`Mojang doesn’t offer a server for ${EDITION_LABELS[version.edition]} ${version.version} any more. Pick the latest instead.`,
					)
				}
			}
			return createServer(ids, {
				name,
				edition: version.edition,
				version: build,
				gamemode,
				difficulty,
				maxPlayers: Number(maxPlayers) || 10,
				allowCheats,
				allowList,
				seed: worldKind === 'new' && seed.trim() ? seed.trim() : null,
				world:
					worldKind === 'copy' && worldSetup && worldFolder
						? { setup: worldSetup, folder: worldFolder }
						: null,
			})
		},
		onSuccess: (server) => {
			toast.success(`${server.name} is ready`, {
				description: 'Start it, then play on it.',
			})
			queryClient.invalidateQueries({ queryKey: localServersQueryKey })
			onOpenChange(false)
			navigate({
				to: '/my-servers/$id',
				params: { id: server.id },
				search: { tab: 'console' },
			})
		},
		onError: (error) => {
			setProgress(null)
			toast.error('Couldn’t create the server', {
				description:
					error instanceof Error ? error.message : String(error),
			})
		},
	})

	const index = STEPS.findIndex((item) => item.id === step)
	const players = Number(maxPlayers)
	const settingsValid =
		name.trim().length > 0 &&
		Boolean(version) &&
		Number.isInteger(players) &&
		players >= 1 &&
		players <= 200
	const worldValid = worldKind === 'new' || Boolean(worldSetup && worldFolder)

	return (
		<Dialog
			onOpenChange={(next) => !create.isPending && onOpenChange(next)}
			open={open}
		>
			<DialogContent className="sm:max-w-[600px]">
				<DialogHeader>
					<DialogTitle>Create a server</DialogTitle>
					<DialogDescription>
						It runs on this PC. You and friends on the same network
						can join it.
					</DialogDescription>
				</DialogHeader>
				<ol className="flex items-center gap-2 text-sm">
					{STEPS.map((item, position) => (
						<li className="flex items-center gap-2" key={item.id}>
							<span
								className={cn(
									'grid size-6 place-items-center rounded-md font-mono text-xs',
									position < index
										? 'bg-online/15 text-online'
										: position === index
											? 'bg-primary text-primary-foreground'
											: 'bg-secondary text-muted-foreground',
								)}
							>
								{position < index ? (
									<HugeiconsIcon
										className="size-3.5"
										icon={Tick02Icon}
										strokeWidth={3}
									/>
								) : (
									position + 1
								)}
							</span>
							<span
								className={cn(
									position === index
										? 'font-semibold'
										: 'text-muted-foreground',
								)}
							>
								{item.label}
							</span>
							{position < STEPS.length - 1 ? (
								<span className="mx-1 h-px w-6 bg-border" />
							) : null}
						</li>
					))}
				</ol>

				{create.isPending ? (
					<div className="flex flex-col gap-3 py-4">
						<span className="font-medium">
							{progress?.stage === 'installing'
								? 'Setting up the server…'
								: progress?.total
									? `Downloading the server · ${formatBytes(progress.received)} of ${formatBytes(progress.total)}`
									: 'Finding the server download…'}
						</span>
						<Progress
							value={
								progress?.stage === 'installing'
									? 100
									: progress?.total
										? (progress.received / progress.total) *
											100
										: null
							}
						/>
						<p className="text-muted-foreground text-xs">
							Downloads come straight from minecraft.net and are
							kept, so the next server of this version is instant.
						</p>
					</div>
				) : step === 'software' ? (
					<div className="flex flex-col gap-2">
						{SOFTWARE.map((item) => (
							<div
								className={cn(
									'flex items-start gap-3 rounded-lg border p-3.5',
									item.ready
										? 'border-primary/50 bg-primary/5'
										: 'opacity-60',
								)}
								key={item.id}
							>
								<span
									className={cn(
										'mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border',
										item.ready && 'border-primary',
									)}
								>
									{item.ready ? (
										<span className="size-2 rounded-full bg-primary" />
									) : null}
								</span>
								<span className="flex flex-1 flex-col gap-0.5">
									<span className="flex items-center gap-2 font-semibold">
										{item.name}
										<span className="font-normal text-muted-foreground text-xs">
											{item.by}
										</span>
										{item.ready ? null : (
											<span className="rounded-sm bg-secondary px-1.5 font-semibold text-[11px] text-muted-foreground">
												Coming later
											</span>
										)}
									</span>
									<span className="text-muted-foreground text-sm">
										{item.note}
									</span>
								</span>
							</div>
						))}
					</div>
				) : step === 'settings' ? (
					<div className="grid grid-cols-2 gap-4">
						<div className="col-span-2">
							<Field htmlFor={`${ids}-name`} label="Name">
								<Input
									id={`${ids}-name`}
									maxLength={40}
									onChange={(event) =>
										setName(event.target.value)
									}
									value={name}
								/>
							</Field>
						</div>
						<div className="col-span-2">
							<Field
								hint="The server only lets in players on exactly this game version."
								label="Version"
							>
								<SimpleSelect
									label="Version"
									onChange={setVersionKey}
									options={choices.map((item) => ({
										value: choiceKey(item.choice),
										label: item.label,
									}))}
									value={versionKey ?? ''}
								/>
							</Field>
						</div>
						<Field label="Game mode">
							<SimpleSelect
								label="Game mode"
								onChange={setGamemode}
								options={[
									{ value: 'survival', label: 'Survival' },
									{ value: 'creative', label: 'Creative' },
									{ value: 'adventure', label: 'Adventure' },
								]}
								value={gamemode}
							/>
						</Field>
						<Field label="Difficulty">
							<SimpleSelect
								label="Difficulty"
								onChange={setDifficulty}
								options={[
									{ value: 'peaceful', label: 'Peaceful' },
									{ value: 'easy', label: 'Easy' },
									{ value: 'normal', label: 'Normal' },
									{ value: 'hard', label: 'Hard' },
								]}
								value={difficulty}
							/>
						</Field>
						<Field htmlFor={`${ids}-players`} label="Max players">
							<Input
								id={`${ids}-players`}
								inputMode="numeric"
								max={200}
								min={1}
								onChange={(event) =>
									setMaxPlayers(event.target.value)
								}
								type="number"
								value={maxPlayers}
							/>
						</Field>
						<div className="col-span-2 flex flex-col gap-3 pt-1">
							<SwitchRow
								checked={allowCheats}
								hint="Commands like /give and /time for operators."
								id={`${ids}-cheats`}
								label="Allow cheats"
								onChange={setAllowCheats}
							/>
							<SwitchRow
								checked={allowList}
								hint="Only players you add can join. Add them from the Players tab."
								id={`${ids}-allow`}
								label="Allowlist"
								onChange={setAllowList}
							/>
						</div>
					</div>
				) : (
					<div className="flex flex-col gap-4">
						<div className="grid grid-cols-2 gap-2">
							{(
								[
									[
										'new',
										'A new world',
										'Generated from a seed.',
									],
									[
										'copy',
										'A world from a setup',
										'A copy; the original stays.',
									],
								] as const
							).map(([kind, title, note]) => (
								<button
									className={cn(
										'flex flex-col gap-0.5 rounded-lg border p-3.5 text-left transition-colors',
										worldKind === kind
											? 'border-primary/50 bg-primary/5'
											: 'hover:border-input',
									)}
									key={kind}
									onClick={() => setWorldKind(kind)}
									type="button"
								>
									<span className="font-semibold">
										{title}
									</span>
									<span className="text-muted-foreground text-sm">
										{note}
									</span>
								</button>
							))}
						</div>
						{worldKind === 'new' ? (
							<Field
								hint="Leave empty for a random world."
								htmlFor={`${ids}-seed`}
								label="Seed"
							>
								<Input
									id={`${ids}-seed`}
									maxLength={60}
									onChange={(event) =>
										setSeed(event.target.value)
									}
									placeholder="Random"
									value={seed}
								/>
							</Field>
						) : sources.length === 0 ? (
							<p className="text-muted-foreground text-sm">
								None of your{' '}
								{version
									? EDITION_LABELS[
											version.edition
										].toLowerCase()
									: ''}{' '}
								setups has a world yet.
							</p>
						) : (
							<>
								<Field label="From">
									<SimpleSelect
										label="Setup"
										onChange={(value) => {
											setWorldSetup(value)
											setWorldFolder(null)
										}}
										options={sources.map((row) => ({
											value: row.id,
											label: `${versionLabel(row)} · ${row.worlds} world${row.worlds === 1 ? '' : 's'}`,
										}))}
										value={worldSetup ?? ''}
									/>
								</Field>
								{worldSetup ? (
									<Field label="World">
										<SimpleSelect
											label="World"
											onChange={setWorldFolder}
											options={(worlds.data ?? []).map(
												(world) => ({
													value: world.folder,
													label: world.name,
												}),
											)}
											value={worldFolder ?? ''}
										/>
									</Field>
								) : null}
							</>
						)}
						<label
							className="flex items-start gap-3 rounded-lg border p-3"
							htmlFor={`${ids}-eula`}
						>
							<Switch
								checked={agreed}
								id={`${ids}-eula`}
								onCheckedChange={setAgreed}
							/>
							<span className="text-sm">
								I agree to the{' '}
								<button
									className="text-highlight hover:underline"
									onClick={(event) => {
										event.preventDefault()
										openExternal(EULA)
									}}
									type="button"
								>
									Minecraft End User License Agreement
								</button>{' '}
								and{' '}
								<button
									className="text-highlight hover:underline"
									onClick={(event) => {
										event.preventDefault()
										openExternal(PRIVACY)
									}}
									type="button"
								>
									Privacy Policy
								</button>
								, which Mojang requires to download its server.
							</span>
						</label>
					</div>
				)}

				<DialogFooter>
					{index > 0 && !create.isPending ? (
						<Button
							className="mr-auto"
							onClick={() => setStep(STEPS[index - 1].id)}
							variant="ghost"
						>
							Back
						</Button>
					) : null}
					<Button
						disabled={create.isPending}
						onClick={() => onOpenChange(false)}
						variant="outline"
					>
						Cancel
					</Button>
					{step === 'world' ? (
						<Button
							disabled={
								!agreed || !worldValid || create.isPending
							}
							onClick={() => create.mutate()}
						>
							{create.isPending ? 'Creating…' : 'Create server'}
						</Button>
					) : (
						<Button
							disabled={step === 'settings' && !settingsValid}
							onClick={() => setStep(STEPS[index + 1].id)}
						>
							Next
						</Button>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

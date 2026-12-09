import {
	ArrowRight01Icon,
	Copy01Icon,
	Folder01Icon,
	MoreHorizontalIcon,
	RefreshIcon,
	StopIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
	neededGame,
	PlayOnServer,
	SOFTWARE_LABELS,
	StatusBadge,
} from '@/components/servers/parts'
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
import {
	useLocalIp,
	useLocalServers,
	useServerAction,
	useServerConsole,
} from '@/hooks/use-local-servers'
import { showVersionError } from '@/hooks/use-versions'
import { formatBytes, formatRelative } from '@/lib/format'
import { isTauri, revealPath } from '@/lib/native'
import {
	backupServer,
	type ConsoleLine,
	deleteServer,
	deleteServerBackup,
	getServer,
	type LocalServer,
	openServerFolder,
	restoreServer,
	type ServerBackup,
	sendCommand,
	serverBackups,
	serverSettings,
	setServerSettings,
	startServer,
	stopServer,
} from '@/lib/servers'
import { cn } from '@/lib/utils'
import { type LocalServerTab, localServerRoute } from '@/router'

// --- Console -----------------------------------------------------------------

function lineClass(line: ConsoleLine) {
	if (line.kind === 'cmd') return 'text-highlight'
	if (line.kind === 'app') return 'text-muted-foreground italic'
	const head = line.text.slice(0, 60)
	if (head.includes('ERROR')) return 'text-destructive'
	if (head.includes('WARN')) return 'text-amber-300'
	return 'text-secondary-foreground'
}

function ConsoleTab({ server }: { server: LocalServer }) {
	const lines = useServerConsole(server.id)
	const [input, setInput] = useState('')
	const [history, setHistory] = useState<string[]>([])
	const [cursor, setCursor] = useState<number | null>(null)
	const box = useRef<HTMLDivElement>(null)
	const stick = useRef(true)
	const live = server.status === 'starting' || server.status === 'running'
	const send = useMutation({
		mutationFn: (line: string) => sendCommand(server.id, line),
		onError: (error) => showVersionError(error, 'Couldn’t send that'),
	})

	// Follow new lines, unless the reader scrolled up to look at old ones.
	useLayoutEffect(() => {
		const node = box.current
		if (node && stick.current) node.scrollTop = node.scrollHeight
	})

	const submit = () => {
		const line = input.trim()
		if (!line) return
		send.mutate(line.replace(/^\//, ''))
		setHistory((old) =>
			[...old.filter((item) => item !== line), line].slice(-50),
		)
		setCursor(null)
		setInput('')
	}

	return (
		<div className="flex flex-col gap-2.5">
			<div
				className="h-[480px] overflow-auto rounded-lg border bg-sidebar p-3 font-mono text-[12px] leading-relaxed"
				onScroll={(event) => {
					const node = event.currentTarget
					stick.current =
						node.scrollHeight - node.scrollTop - node.clientHeight <
						40
				}}
				ref={box}
			>
				{lines.isPending ? (
					<Skeleton className="h-full" />
				) : (lines.data ?? []).length === 0 ? (
					<p className="text-muted-foreground">
						Start the server to see its console here.
					</p>
				) : (
					(lines.data ?? []).map((line, index) => (
						<div
							className={cn(
								'whitespace-pre-wrap break-all',
								lineClass(line),
							)}
							// Lines repeat, so the position is the key.
							// biome-ignore lint/suspicious/noArrayIndexKey: see above
							key={index}
						>
							{line.text}
						</div>
					))
				)}
			</div>
			<form
				className="flex gap-2"
				onSubmit={(event) => {
					event.preventDefault()
					submit()
				}}
			>
				<Input
					aria-label="Command"
					className="font-mono"
					disabled={!live}
					onChange={(event) => setInput(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === 'ArrowUp' && history.length > 0) {
							event.preventDefault()
							const next =
								cursor === null
									? history.length - 1
									: Math.max(0, cursor - 1)
							setCursor(next)
							setInput(history[next] ?? '')
						} else if (
							event.key === 'ArrowDown' &&
							cursor !== null
						) {
							event.preventDefault()
							const next = cursor + 1
							if (next >= history.length) {
								setCursor(null)
								setInput('')
							} else {
								setCursor(next)
								setInput(history[next] ?? '')
							}
						}
					}}
					placeholder={
						live
							? 'Type a command, like time set day or say Hello'
							: 'Start the server to type commands'
					}
					value={input}
				/>
				<Button disabled={!live || !input.trim()} type="submit">
					Send
				</Button>
			</form>
		</div>
	)
}

// --- Players -----------------------------------------------------------------

const GAMERTAG = /^[A-Za-z0-9 ]{1,16}(#\d{1,4})?$/

function PlayersTab({ server }: { server: LocalServer }) {
	const running = server.status === 'running'
	const [name, setName] = useState('')
	const run = useMutation({
		mutationFn: ({ line }: { line: string; done: string }) =>
			sendCommand(server.id, line),
		onSuccess: (_, { done }) => toast.success(done),
		onError: (error) => showVersionError(error, 'Couldn’t do that'),
	})
	const quoted = (value: string) => `"${value.replace(/"/g, '')}"`
	const valid = GAMERTAG.test(name.trim())
	return (
		<div className="flex flex-col gap-5">
			<section className="flex flex-col gap-2.5">
				<h2 className="font-display font-semibold text-lg">
					Online now · {server.players.length} of {server.maxPlayers}
				</h2>
				{!running ? (
					<p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground text-sm">
						Start the server to see who’s playing.
					</p>
				) : server.players.length === 0 ? (
					<p className="rounded-lg border border-dashed px-4 py-5 text-muted-foreground text-sm">
						Nobody’s on yet.
					</p>
				) : (
					<div className="overflow-hidden rounded-lg border bg-card">
						{server.players.map((player, index) => (
							<div
								className={cn(
									'flex flex-wrap items-center gap-3 px-4 py-3',
									index > 0 && 'border-t',
								)}
								key={`${player.name}-${player.xuid}`}
							>
								<span className="grid size-9 place-items-center rounded-md bg-secondary font-semibold">
									{player.name.slice(0, 1).toUpperCase()}
								</span>
								<span className="flex flex-1 flex-col">
									<span className="font-semibold">
										{player.name}
									</span>
									<span className="text-muted-foreground text-xs">
										joined {formatRelative(player.joinedAt)}
									</span>
								</span>
								<Button
									onClick={() =>
										run.mutate({
											line: `op ${quoted(player.name)}`,
											done: `${player.name} is an operator`,
										})
									}
									size="sm"
									variant="outline"
								>
									Make operator
								</Button>
								<Button
									onClick={() =>
										run.mutate({
											line: `deop ${quoted(player.name)}`,
											done: `${player.name} is no longer an operator`,
										})
									}
									size="sm"
									variant="ghost"
								>
									Remove operator
								</Button>
								<Button
									onClick={() =>
										run.mutate({
											line: `kick ${quoted(player.name)}`,
											done: `Kicked ${player.name}`,
										})
									}
									size="sm"
									variant="ghost"
								>
									Kick
								</Button>
							</div>
						))}
					</div>
				)}
			</section>
			<section className="flex flex-col gap-2.5">
				<h2 className="font-display font-semibold text-lg">
					Allowlist
				</h2>
				<p className="text-muted-foreground text-sm">
					When the allowlist is on (in Settings), only these players
					can join. Add or remove them by gamertag while the server
					runs.
				</p>
				<form
					className="flex max-w-lg gap-2"
					onSubmit={(event) => {
						event.preventDefault()
						if (!valid) return
						run.mutate({
							line: `allowlist add ${quoted(name.trim())}`,
							done: `Added ${name.trim()} to the allowlist`,
						})
						setName('')
					}}
				>
					<Input
						aria-label="Gamertag"
						disabled={!running}
						onChange={(event) => setName(event.target.value)}
						placeholder="Gamertag"
						value={name}
					/>
					<Button disabled={!running || !valid} type="submit">
						Add
					</Button>
					<Button
						disabled={!running || !valid}
						onClick={() => {
							run.mutate({
								line: `allowlist remove ${quoted(name.trim())}`,
								done: `Removed ${name.trim()} from the allowlist`,
							})
							setName('')
						}}
						type="button"
						variant="outline"
					>
						Remove
					</Button>
				</form>
			</section>
		</div>
	)
}

// --- Settings ----------------------------------------------------------------

type FieldDef =
	| { key: string; label: string; kind: 'text'; hint?: string }
	| {
			key: string
			label: string
			kind: 'number'
			min: number
			max: number
			hint?: string
	  }
	| { key: string; label: string; kind: 'bool'; hint?: string }
	| {
			key: string
			label: string
			kind: 'select'
			options: [string, string][]
			hint?: string
	  }

const FIELDS: { group: string; fields: FieldDef[] }[] = [
	{
		group: 'Game',
		fields: [
			{
				key: 'server-name',
				label: 'Name',
				kind: 'text',
				hint: 'Shown in the LAN list.',
			},
			{
				key: 'gamemode',
				label: 'Game mode',
				kind: 'select',
				options: [
					['survival', 'Survival'],
					['creative', 'Creative'],
					['adventure', 'Adventure'],
				],
			},
			{
				key: 'difficulty',
				label: 'Difficulty',
				kind: 'select',
				options: [
					['peaceful', 'Peaceful'],
					['easy', 'Easy'],
					['normal', 'Normal'],
					['hard', 'Hard'],
				],
			},
			{
				key: 'force-gamemode',
				label: 'Force the game mode on everyone',
				kind: 'bool',
			},
			{ key: 'allow-cheats', label: 'Allow cheats', kind: 'bool' },
		],
	},
	{
		group: 'Players',
		fields: [
			{
				key: 'max-players',
				label: 'Max players',
				kind: 'number',
				min: 1,
				max: 200,
			},
			{
				key: 'default-player-permission-level',
				label: 'New players join as',
				kind: 'select',
				options: [
					['visitor', 'Visitor'],
					['member', 'Member'],
					['operator', 'Operator'],
				],
			},
			{
				key: 'allow-list',
				label: 'Allowlist',
				kind: 'bool',
				hint: 'Only players on the allowlist can join.',
			},
			{
				key: 'player-idle-timeout',
				label: 'Kick idle players after (minutes, 0 = never)',
				kind: 'number',
				min: 0,
				max: 1440,
			},
			{
				key: 'texturepack-required',
				label: 'Players must accept the world’s resource packs',
				kind: 'bool',
			},
		],
	},
	{
		group: 'Network and performance',
		fields: [
			{
				key: 'server-port',
				label: 'Port',
				kind: 'number',
				min: 1024,
				max: 65535,
				hint: 'The next port up is used for IPv6.',
			},
			{
				key: 'enable-lan-visibility',
				label: 'Show in the LAN list on this network',
				kind: 'bool',
			},
			{
				key: 'view-distance',
				label: 'View distance (chunks)',
				kind: 'number',
				min: 5,
				max: 96,
			},
			{
				key: 'tick-distance',
				label: 'Simulation distance (chunks)',
				kind: 'number',
				min: 4,
				max: 12,
			},
			{
				key: 'content-log-file-enabled',
				label: 'Write a content log file',
				kind: 'bool',
				hint: 'For finding add-on errors.',
			},
		],
	},
]

function SettingsTab({ server }: { server: LocalServer }) {
	const ids = useId()
	const queryClient = useQueryClient()
	const settings = useQuery({
		queryKey: ['server-settings', server.id],
		queryFn: () => serverSettings(server.id),
	})
	const [form, setForm] = useState<Record<string, string> | null>(null)
	useEffect(() => {
		if (settings.data && !form) setForm(Object.fromEntries(settings.data))
	}, [settings.data, form])
	const original = Object.fromEntries(settings.data ?? [])
	const changes = form
		? Object.entries(form).filter(([key, value]) => original[key] !== value)
		: []
	const save = useMutation({
		mutationFn: () => {
			const next = changes.map(([key, value]) => [key, value]) as [
				string,
				string,
			][]
			const port = next.find(([key]) => key === 'server-port')
			if (port) next.push(['server-portv6', String(Number(port[1]) + 1)])
			return setServerSettings(server.id, next)
		},
		onSuccess: () => {
			toast.success('Settings saved', {
				description:
					server.status === 'stopped'
						? undefined
						: 'They take effect the next time the server starts.',
			})
			queryClient.invalidateQueries({
				queryKey: ['server-settings', server.id],
			})
			queryClient.invalidateQueries({ queryKey: ['local-servers'] })
			setForm(null)
		},
		onError: (error) =>
			showVersionError(error, 'Couldn’t save the settings'),
	})

	if (settings.isPending || !form) return <Skeleton className="h-80" />
	const set = (key: string, value: string) =>
		setForm({ ...form, [key]: value })

	return (
		<form
			className="flex max-w-3xl flex-col gap-6"
			onSubmit={(event) => {
				event.preventDefault()
				save.mutate()
			}}
		>
			{FIELDS.map((group) => (
				<fieldset className="flex flex-col gap-4" key={group.group}>
					<legend className="pb-3 font-display font-semibold text-lg">
						{group.group}
					</legend>
					{group.fields.map((field) => {
						const id = `${ids}-${field.key}`
						const value = form[field.key] ?? ''
						if (field.kind === 'bool') {
							return (
								<label
									className="flex items-start gap-3"
									htmlFor={id}
									key={field.key}
								>
									<Switch
										checked={value === 'true'}
										id={id}
										onCheckedChange={(on) =>
											set(
												field.key,
												on ? 'true' : 'false',
											)
										}
									/>
									<span className="flex flex-col gap-0.5">
										<span className="font-medium text-sm">
											{field.label}
										</span>
										{field.hint ? (
											<span className="text-muted-foreground text-xs">
												{field.hint}
											</span>
										) : null}
									</span>
								</label>
							)
						}
						return (
							<div
								className="grid grid-cols-[minmax(0,260px)_minmax(0,320px)] items-center gap-4"
								key={field.key}
							>
								<span className="flex flex-col gap-0.5">
									<Label htmlFor={id}>{field.label}</Label>
									{field.hint ? (
										<span className="text-muted-foreground text-xs">
											{field.hint}
										</span>
									) : null}
								</span>
								{field.kind === 'select' ? (
									<Select
										items={field.options.map(([v, l]) => ({
											value: v,
											label: l,
										}))}
										onValueChange={(next) =>
											set(field.key, next as string)
										}
										value={value}
									>
										<SelectTrigger
											aria-label={field.label}
											className="w-full"
											id={id}
										>
											<SelectValue />
										</SelectTrigger>
										<SelectContent>
											{field.options.map(([v, l]) => (
												<SelectItem key={v} value={v}>
													{l}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								) : (
									<Input
										id={id}
										max={
											field.kind === 'number'
												? field.max
												: undefined
										}
										maxLength={
											field.kind === 'text'
												? 40
												: undefined
										}
										min={
											field.kind === 'number'
												? field.min
												: undefined
										}
										onChange={(event) =>
											set(field.key, event.target.value)
										}
										type={
											field.kind === 'number'
												? 'number'
												: 'text'
										}
										value={value}
									/>
								)}
							</div>
						)
					})}
				</fieldset>
			))}
			<div className="sticky bottom-0 flex items-center gap-3 border-t bg-background py-3">
				<Button
					disabled={changes.length === 0 || save.isPending}
					type="submit"
				>
					{save.isPending ? 'Saving…' : 'Save settings'}
				</Button>
				<Button
					disabled={changes.length === 0}
					onClick={() =>
						setForm(Object.fromEntries(settings.data ?? []))
					}
					type="button"
					variant="ghost"
				>
					Undo changes
				</Button>
				{server.status !== 'stopped' ? (
					<span className="text-muted-foreground text-sm">
						Changes take effect the next time the server starts.
					</span>
				) : null}
			</div>
		</form>
	)
}

// --- Backups -----------------------------------------------------------------

function RestoreDialog({
	server,
	backup,
	onOpenChange,
}: {
	server: LocalServer
	backup: ServerBackup
	onOpenChange: (open: boolean) => void
}) {
	const queryClient = useQueryClient()
	const action = useServerAction()
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Restore this backup?</DialogTitle>
					<DialogDescription>
						{server.name}’s world goes back to how it was
						{backup.created
							? ` ${formatRelative(backup.created)}`
							: ''}
						. Anything built since is lost, unless you back it up
						first.
					</DialogDescription>
				</DialogHeader>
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
									run: () =>
										restoreServer(server.id, backup.name),
									done: () => 'The world is restored',
									failed: 'Couldn’t restore the backup',
								},
								{
									onSuccess: () => {
										queryClient.invalidateQueries({
											queryKey: [
												'server-backups',
												server.id,
											],
										})
										onOpenChange(false)
									},
								},
							)
						}
						variant="destructive"
					>
						Restore
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

function BackupsTab({ server }: { server: LocalServer }) {
	const queryClient = useQueryClient()
	const backups = useQuery({
		queryKey: ['server-backups', server.id],
		queryFn: () => serverBackups(server.id),
	})
	const action = useServerAction()
	const [restoring, setRestoring] = useState<ServerBackup | null>(null)
	const stopped = server.status === 'stopped'
	const refresh = () =>
		queryClient.invalidateQueries({
			queryKey: ['server-backups', server.id],
		})
	const list = backups.data ?? []
	return (
		<div className="flex flex-col gap-3">
			<div className="flex flex-wrap items-center gap-3">
				<p className="flex-1 text-muted-foreground text-sm">
					{stopped
						? `Backups of “${server.levelName}” are zipped into the server’s folder.`
						: 'Stop the server to back up or restore its world, so nothing is half saved.'}
				</p>
				<Button
					disabled={!stopped || action.isPending}
					onClick={() =>
						action.mutate(
							{
								run: () => backupServer(server.id),
								done: () => 'World backed up',
								failed: 'Couldn’t back up the world',
							},
							{ onSuccess: refresh },
						)
					}
				>
					Back up now
				</Button>
			</div>
			{backups.isPending ? (
				<Skeleton className="h-32" />
			) : list.length === 0 ? (
				<Empty className="border">
					<EmptyHeader>
						<EmptyTitle>No backups yet</EmptyTitle>
						<EmptyDescription>
							Back up before big changes, like updating the server
							or trying a new add-on.
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			) : (
				<div className="overflow-hidden rounded-lg border bg-card">
					{list.map((backup, index) => (
						<div
							className={cn(
								'flex flex-wrap items-center gap-3 px-4 py-3',
								index > 0 && 'border-t',
							)}
							key={backup.name}
						>
							<span className="flex flex-1 flex-col">
								<span className="font-semibold">
									{backup.created
										? new Date(
												backup.created,
											).toLocaleString(undefined, {
												dateStyle: 'medium',
												timeStyle: 'short',
											})
										: backup.name}
								</span>
								<span className="text-muted-foreground text-xs">
									{[formatBytes(backup.size), backup.name]
										.filter(Boolean)
										.join(' · ')}
								</span>
							</span>
							<Button
								disabled={!stopped}
								onClick={() => setRestoring(backup)}
								size="sm"
								variant="outline"
							>
								Restore
							</Button>
							<Button
								onClick={() => revealPath(backup.path)}
								size="sm"
								variant="ghost"
							>
								<HugeiconsIcon icon={Folder01Icon} />
								Show
							</Button>
							<Button
								onClick={() =>
									action.mutate(
										{
											run: () =>
												deleteServerBackup(
													server.id,
													backup.name,
												),
											done: () => 'Backup deleted',
											failed: 'Couldn’t delete the backup',
										},
										{ onSuccess: refresh },
									)
								}
								size="sm"
								variant="ghost"
							>
								Delete
							</Button>
						</div>
					))}
				</div>
			)}
			{restoring ? (
				<RestoreDialog
					backup={restoring}
					onOpenChange={() => setRestoring(null)}
					server={server}
				/>
			) : null}
		</div>
	)
}

// --- The page ----------------------------------------------------------------

function DeleteServerDialog({
	server,
	onOpenChange,
}: {
	server: LocalServer
	onOpenChange: (open: boolean) => void
}) {
	const navigate = useNavigate()
	const action = useServerAction()
	return (
		<Dialog onOpenChange={onOpenChange} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Delete {server.name}?</DialogTitle>
					<DialogDescription>
						This deletes the server, its world and its backups from
						this PC. Copy a backup somewhere else first if you want
						to keep the world.
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button
						onClick={() => onOpenChange(false)}
						variant="outline"
					>
						Cancel
					</Button>
					<Button
						disabled={
							action.isPending || server.status !== 'stopped'
						}
						onClick={() =>
							action.mutate(
								{
									run: () => deleteServer(server.id),
									done: () => `Deleted ${server.name}`,
									failed: 'Couldn’t delete the server',
								},
								{
									onSuccess: () => {
										onOpenChange(false)
										navigate({ to: '/my-servers' })
									},
								},
							)
						}
						variant="destructive"
					>
						{server.status === 'stopped'
							? 'Delete server'
							: 'Stop it first'}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

function SideCard({
	title,
	children,
}: {
	title: string
	children: React.ReactNode
}) {
	return (
		<section className="flex flex-col gap-2.5 rounded-lg border bg-card p-4">
			<h2 className="font-display font-semibold text-base">{title}</h2>
			{children}
		</section>
	)
}

function JoinCard({ server }: { server: LocalServer }) {
	const ip = useLocalIp()
	const address = ip.data ? `${ip.data}:${server.port}` : null
	return (
		<SideCard title="How to join">
			<div className="flex flex-col gap-1 text-[13px]">
				<span className="font-semibold">On this PC</span>
				<span className="text-secondary-foreground">
					Play on this server opens {neededGame(server)} and joins.
				</span>
			</div>
			<div className="flex flex-col gap-1 text-[13px]">
				<span className="font-semibold">On the same Wi-Fi</span>
				<span className="text-secondary-foreground">
					It shows in Minecraft’s Friends tab under LAN games, or add
					a server with this address:
				</span>
				{address ? (
					<button
						className="flex items-center justify-between gap-2 rounded-md border bg-sidebar px-2.5 py-1.5 font-mono text-xs hover:border-input"
						onClick={() => {
							navigator.clipboard.writeText(address)
							toast.success('Address copied')
						}}
						type="button"
					>
						{address}
						<HugeiconsIcon className="size-3.5" icon={Copy01Icon} />
					</button>
				) : null}
			</div>
			<div className="flex flex-col gap-1 text-[13px]">
				<span className="font-semibold">From anywhere else</span>
				<span className="text-secondary-foreground">
					Forward UDP port {server.port} on your router for now.
					Joining without that is planned.
				</span>
			</div>
		</SideCard>
	)
}

const TABS: { id: LocalServerTab; label: string }[] = [
	{ id: 'console', label: 'Console' },
	{ id: 'players', label: 'Players' },
	{ id: 'settings', label: 'Settings' },
	{ id: 'backups', label: 'Backups' },
]

export function LocalServerPage() {
	const { id } = localServerRoute.useParams()
	const { tab } = localServerRoute.useSearch()
	const navigate = useNavigate({ from: localServerRoute.fullPath })
	const servers = useLocalServers()
	const action = useServerAction()
	const [deleting, setDeleting] = useState(false)
	const server = servers.data?.find((item) => item.id === id)

	if (!isTauri()) {
		return (
			<div className="px-8 py-10">
				<Empty>
					<EmptyHeader>
						<EmptyTitle>Open the desktop app</EmptyTitle>
						<EmptyDescription>
							Servers run on your PC, so only the BedrockNexus app
							can show them.
						</EmptyDescription>
					</EmptyHeader>
				</Empty>
			</div>
		)
	}
	if (servers.isPending) {
		return (
			<div className="px-8 pt-2 pb-10">
				<Skeleton className="h-80" />
			</div>
		)
	}
	if (!server) {
		return (
			<div className="px-8 py-10">
				<Empty className="border">
					<EmptyHeader>
						<EmptyTitle>This server isn’t here any more</EmptyTitle>
					</EmptyHeader>
					<Button
						nativeButton={false}
						render={<Link to="/my-servers" />}
						variant="outline"
					>
						Back to My servers
					</Button>
				</Empty>
			</div>
		)
	}

	const live = server.status !== 'stopped'
	return (
		<div className="flex flex-wrap content-start gap-6 px-8 pt-2 pb-10">
			<header className="flex basis-full flex-col gap-4">
				<nav
					aria-label="Breadcrumb"
					className="flex items-center gap-1.5 text-muted-foreground text-sm"
				>
					<Link className="hover:text-foreground" to="/my-servers">
						My servers
					</Link>
					<HugeiconsIcon
						className="size-3.5"
						icon={ArrowRight01Icon}
					/>
					<span>{server.name}</span>
				</nav>
				<div className="flex flex-wrap items-end gap-4">
					<div className="flex min-w-80 flex-1 flex-col gap-1.5">
						<span className="flex items-center gap-2">
							<span className="font-mono text-[12px] text-highlight tracking-[0.06em]">
								{SOFTWARE_LABELS[server.software].toUpperCase()}{' '}
								{server.version}
							</span>
							<StatusBadge status={server.status} />
						</span>
						<h1 className="font-bold font-display text-[34px] leading-none">
							{server.name}
						</h1>
						<p className="text-muted-foreground">
							{[
								`for ${neededGame(server)}`,
								`port ${server.port}`,
								server.status === 'running'
									? `${server.players.length} of ${server.maxPlayers} players`
									: `${server.maxPlayers} players max`,
								server.startedAt && live
									? `up since ${formatRelative(server.startedAt)}`
									: null,
							]
								.filter(Boolean)
								.join(' · ')}
						</p>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<PlayOnServer server={server} size="lg" />
						{live ? (
							<>
								<Button
									disabled={
										server.status === 'stopping' ||
										action.isPending
									}
									onClick={() =>
										action.mutate({
											run: () => stopServer(server.id),
											failed: 'Couldn’t stop the server',
										})
									}
									size="lg"
									variant="outline"
								>
									<HugeiconsIcon icon={StopIcon} />
									{server.status === 'stopping'
										? 'Stopping…'
										: 'Stop'}
								</Button>
								<Button
									aria-label="Restart"
									disabled={
										server.status !== 'running' ||
										action.isPending
									}
									onClick={() =>
										action.mutate({
											run: async () => {
												await stopServer(server.id)
												// Start again once it has saved and stopped.
												for (
													let tries = 0;
													tries < 100;
													tries++
												) {
													await new Promise((done) =>
														setTimeout(done, 300),
													)
													const info =
														await getServer(
															server.id,
														)
													if (
														info.status ===
														'stopped'
													)
														break
												}
												await startServer(server.id)
											},
											done: () =>
												`Restarted ${server.name}`,
											failed: 'Couldn’t restart the server',
										})
									}
									size="icon-lg"
									title="Restart"
									variant="outline"
								>
									<HugeiconsIcon icon={RefreshIcon} />
								</Button>
							</>
						) : (
							<Button
								disabled={action.isPending}
								onClick={() =>
									action.mutate({
										run: () => startServer(server.id),
										failed: 'Couldn’t start the server',
									})
								}
								size="lg"
							>
								Start
							</Button>
						)}
						<DropdownMenu>
							<DropdownMenuTrigger
								render={
									<Button
										aria-label={`More for ${server.name}`}
										size="icon-lg"
										variant="outline"
									/>
								}
							>
								<HugeiconsIcon icon={MoreHorizontalIcon} />
							</DropdownMenuTrigger>
							<DropdownMenuContent align="end" className="w-56">
								<DropdownMenuItem
									onClick={() => openServerFolder(server.id)}
								>
									Open its folder
								</DropdownMenuItem>
								<DropdownMenuSeparator />
								<DropdownMenuItem
									onClick={() => setDeleting(true)}
									variant="destructive"
								>
									Delete server…
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					</div>
				</div>
			</header>

			<div className="flex min-w-[520px] flex-[999_1_560px] flex-col gap-4">
				<div
					aria-label={server.name}
					className="flex items-center gap-1 border-b"
					role="tablist"
				>
					{TABS.map((item) => (
						<button
							aria-selected={tab === item.id}
							className={cn(
								'-mb-px flex items-center gap-2 border-b-2 px-3.5 py-2.5 font-semibold transition-colors',
								tab === item.id
									? 'border-primary text-foreground'
									: 'border-transparent text-muted-foreground hover:text-foreground',
							)}
							key={item.id}
							onClick={() =>
								navigate({ search: { tab: item.id } })
							}
							role="tab"
							type="button"
						>
							{item.label}
							{item.id === 'players' &&
							server.status === 'running' ? (
								<span className="rounded-sm bg-secondary px-1.5 font-mono text-[11px] text-muted-foreground">
									{server.players.length}
								</span>
							) : null}
						</button>
					))}
				</div>
				{tab === 'console' ? (
					<ConsoleTab server={server} />
				) : tab === 'players' ? (
					<PlayersTab server={server} />
				) : tab === 'settings' ? (
					<SettingsTab server={server} />
				) : (
					<BackupsTab server={server} />
				)}
			</div>

			<aside className="flex max-w-[340px] flex-[1_1_280px] flex-col gap-4">
				<JoinCard server={server} />
				<SideCard title="Software">
					<dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px]">
						<dt className="text-muted-foreground">Server</dt>
						<dd>{SOFTWARE_LABELS[server.software]}</dd>
						<dt className="text-muted-foreground">Build</dt>
						<dd className="font-mono">{server.version}</dd>
						<dt className="text-muted-foreground">Players need</dt>
						<dd>{neededGame(server)}</dd>
						<dt className="text-muted-foreground">World</dt>
						<dd>{server.levelName}</dd>
					</dl>
					<button
						className="self-start border-0 bg-transparent p-0 text-[13px] text-highlight hover:underline"
						onClick={() => openServerFolder(server.id)}
						type="button"
					>
						Open folder
					</button>
				</SideCard>
			</aside>
			{deleting ? (
				<DeleteServerDialog
					onOpenChange={setDeleting}
					server={server}
				/>
			) : null}
		</div>
	)
}

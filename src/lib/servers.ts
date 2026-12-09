import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { Edition, VersionInfo } from './versions'

/** Servers this PC runs (see src-tauri/src/servers). Only BDS for now. */

export type ServerStatus = 'stopped' | 'starting' | 'running' | 'stopping'

export interface LocalPlayer {
	name: string
	xuid: string
	joinedAt: string
}

export interface LocalServer {
	id: string
	name: string
	software: 'bds'
	edition: Edition
	/** The server build, e.g. 1.26.65.1. */
	version: string
	path: string
	port: number
	maxPlayers: number
	levelName: string
	gamemode: string
	status: ServerStatus
	players: LocalPlayer[]
	startedAt: string | null
	createdAt: string
	lastStartedAt: string | null
}

export interface ConsoleLine {
	at: string
	text: string
	/** `out` from the server, `cmd` typed here, `app` the app's notes. */
	kind: 'out' | 'cmd' | 'app'
}

export interface ServerBackup {
	name: string
	path: string
	size: number
	created: string | null
}

export interface CreateServerRequest {
	name: string
	edition: Edition
	version: string
	gamemode: 'survival' | 'creative' | 'adventure'
	difficulty: 'peaceful' | 'easy' | 'normal' | 'hard'
	maxPlayers: number
	allowCheats: boolean
	allowList: boolean
	seed: string | null
	/** Start from a copy of a world in one of your setups. */
	world: { setup: string; folder: string } | null
}

export interface CreateProgress {
	id: string
	stage: 'downloading' | 'installing' | 'done' | 'error'
	received: number
	total: number | null
}

export const listServers = () => invoke<LocalServer[]>('servers_list')
export const getServer = (id: string) =>
	invoke<LocalServer>('server_get', { id })
export const latestServerVersions = () =>
	invoke<{ release: string; preview: string }>('server_latest')

/** The server build matching a game version, if Mojang still has it. */
export const findServerVersion = (edition: Edition, version: string) =>
	invoke<string | null>('server_find_version', { edition, version })

export const createServer = (createId: string, request: CreateServerRequest) =>
	invoke<LocalServer>('server_create', { createId, request })
export const startServer = (id: string) => invoke<void>('server_start', { id })
export const stopServer = (id: string) => invoke<void>('server_stop', { id })
export const sendCommand = (id: string, line: string) =>
	invoke<void>('server_command', { id, line })
export const serverConsole = (id: string) =>
	invoke<ConsoleLine[]>('server_console', { id })
export const serverSettings = (id: string) =>
	invoke<[string, string][]>('server_settings', { id })
export const setServerSettings = (id: string, changes: [string, string][]) =>
	invoke<void>('server_set_settings', { id, changes })
export const openServerFolder = (id: string) =>
	invoke<void>('server_open_folder', { id })
export const deleteServer = (id: string) =>
	invoke<void>('server_delete', { id })
export const serverBackups = (id: string) =>
	invoke<ServerBackup[]>('server_backups', { id })
export const backupServer = (id: string) =>
	invoke<string>('server_backup', { id })
export const restoreServer = (id: string, name: string) =>
	invoke<void>('server_restore', { id, name })
export const deleteServerBackup = (id: string, name: string) =>
	invoke<void>('server_delete_backup', { id, name })

/** Opens a game version or setup and joins a server on this PC. */
export const joinLocalServer = (versionId: string, port: number) =>
	invoke<void>('version_join_local', { id: versionId, port })

export const onServerStatus = (handler: (id: string) => void) =>
	listen<string>('server-status', (event) => handler(event.payload))

export const onServerLog = (
	handler: (event: { id: string; line: ConsoleLine }) => void,
): Promise<UnlistenFn> =>
	listen<{ id: string; line: ConsoleLine }>('server-log', (event) =>
		handler(event.payload),
	)

export const onCreateProgress = (handler: (event: CreateProgress) => void) =>
	listen<CreateProgress>('server-progress', (event) => handler(event.payload))

/**
 * Does a game version join this server? BDS needs an exact match:
 * 1.26.65 plays on 1.26.65.x; previews match all four parts.
 */
export function gameMatches(
	server: { edition: Edition; version: string },
	game: { edition: Edition; version: string },
) {
	if (server.edition !== game.edition) return false
	const s = server.version.split('.')
	const g = game.version.split('.')
	if (g.length === 3)
		return s.length === 4 && s.slice(0, 3).join('.') === g.join('.')
	return server.version === game.version
}

/** The game version a server needs, as players call it. */
export function gameVersionFor(server: { edition: Edition; version: string }) {
	return server.edition === 'release'
		? server.version.split('.').slice(0, 3).join('.')
		: server.version
}

/** Setups that can play on a server, the picked one first. */
export function setupsFor(
	server: { edition: Edition; version: string },
	versions: VersionInfo[],
	selected: VersionInfo | null,
) {
	const list = versions.filter((v) => gameMatches(server, v))
	return selected && list.some((v) => v.id === selected.id)
		? [selected, ...list.filter((v) => v.id !== selected.id)]
		: list
}

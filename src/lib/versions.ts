import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { isTauri } from './native'

/** Minecraft versions on this PC (see src-tauri/src/versions). */

export type Edition = 'release' | 'preview'

export interface VersionInfo {
	id: string
	edition: Edition
	/** What players call it: 1.26.65, or 1.26.70.24 for previews. */
	version: string
	packageVersion: string
	/** `store` is the Microsoft Store's own install; `app` was installed here. */
	source: 'store' | 'app'
	fromStore: boolean
	/** Plays with its own worlds and packs. */
	ownData: boolean
	/** Registered with Windows (only the Microsoft Store install is). */
	registered: boolean
	isDefault: boolean
	worlds: number
	packs: number
	size: number
	installedAt: string | null
	lastPlayedAt: string | null
}

export interface EditionInfo {
	edition: Edition
	/** Windows has this PC's licence, so versions can be installed. */
	owned: boolean
	storeInstalled: boolean
}

export interface VersionsOverview {
	editions: EditionInfo[]
	versions: VersionInfo[]
	defaultId: string | null
	versionsDir: string
	running: { edition: Edition; version: string } | null
}

export interface AvailableVersion {
	id: string
	edition: Edition
	version: string
	packageVersion: string
}

export interface VersionProgress {
	id: string
	stage: 'downloading' | 'installing' | 'done' | 'error'
	received: number
	total: number | null
	detail: string | null
}

export const EDITION_LABELS: Record<Edition, string> = {
	release: 'Release',
	preview: 'Preview',
}

export const versionLabel = (version: { edition: Edition; version: string }) =>
	`${EDITION_LABELS[version.edition]} ${version.version}`

const EMPTY: VersionsOverview = {
	editions: [],
	versions: [],
	defaultId: null,
	versionsDir: '',
	running: null,
}

export function getVersions() {
	return isTauri()
		? invoke<VersionsOverview>('versions_overview')
		: Promise.resolve(EMPTY)
}

export function getAvailableVersions(refresh = false) {
	return invoke<AvailableVersion[]>('versions_available', { refresh })
}

export function getInstalling() {
	return isTauri()
		? invoke<string[]>('versions_installing')
		: Promise.resolve([])
}

export function installVersion(id: string) {
	return invoke<unknown>('version_install', { id })
}

export function cancelVersionInstall(id: string) {
	return invoke<void>('version_install_cancel', { id })
}

export function launchVersion(id: string) {
	return invoke<void>('version_launch', { id })
}

export function joinInVersion(
	id: string,
	server: { id: string; address: { host: string; port: number } },
) {
	return invoke<void>('version_join', {
		id,
		serverId: server.id,
		host: server.address.host,
		port: server.address.port,
	})
}

export function uninstallVersion(id: string, deleteWorlds: boolean) {
	return invoke<void>('version_uninstall', { id, deleteWorlds })
}

export function setDefaultVersion(id: string) {
	return invoke<void>('version_set_default', { id })
}

export function setOwnData(id: string, own: boolean) {
	return invoke<void>('version_set_own_data', { id, own })
}

export function copyWorlds(from: string, to: string) {
	return invoke<number>('version_copy_worlds', { from, to })
}

export function backupWorlds(id: string) {
	return invoke<string>('version_backup_worlds', { id })
}

export function openVersionData(id: string) {
	return invoke<void>('version_open_data', { id })
}

export function openVersionsFolder() {
	return invoke<void>('versions_open_folder')
}

export function onVersionProgress(
	handler: (progress: VersionProgress) => void,
): Promise<UnlistenFn> {
	return listen<VersionProgress>('version-progress', (event) =>
		handler(event.payload),
	)
}

export function onGameStopped(handler: () => void): Promise<UnlistenFn> {
	return listen('game-stopped', () => handler())
}

const triple = (value: string) => value.match(/\d+\.\d+\.\d+/)?.[0] ?? null

/**
 * A version's update line: 1.26.65 and 1.26.62 are both 1.26.60, and
 * 1.26.70.24 is 1.26.70. Servers write theirs freely ("26.60 (1.26.60)").
 */
export function versionFamily(value: string) {
	const found = triple(value)
	if (!found) return null
	const [major, minor, patch] = found.split('.').map(Number)
	return `${major}.${minor}.${Math.floor(patch / 10) * 10}`
}

/** The catalog's game version to filter by: exact if listed, else its line. */
export function catalogVersion(
	version: { version: string },
	known: string[] = [],
) {
	const exact = triple(version.version)
	return exact && known.includes(exact)
		? exact
		: versionFamily(version.version)
}

/** True if a list of game versions covers this version's update line. */
export function supports(list: string[], version: { version: string }) {
	const family = versionFamily(version.version)
	return list.some((item) => versionFamily(item) === family)
}

/** Does a friend's or server's version need a switch from `current`? */
export function sameVersion(
	a: { edition: Edition; version: string } | null | undefined,
	b: { edition: Edition; version: string } | null | undefined,
) {
	return Boolean(a && b && a.edition === b.edition && a.version === b.version)
}

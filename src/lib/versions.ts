import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { isTauri } from './native'

/** Minecraft versions on this PC (see src-tauri/src/versions). */

export type Edition = 'release' | 'preview'

export interface VersionInfo {
	/** The version id, or `version:setup` for a setup other than Main. */
	id: string
	/** The version id alone. */
	baseId: string
	/** Set for setups other than Main. */
	setupId: string | null
	setupName: string | null
	edition: Edition
	/** What players call it: 1.26.65, or 1.26.70.24 for previews. */
	version: string
	packageVersion: string
	/** `store` is the Microsoft Store's own install; `app` was installed here. */
	source: 'store' | 'app'
	fromStore: boolean
	/** Plays with its own worlds and packs. */
	ownData: boolean
	/** Stays on this version: no update is offered for it. */
	keepVersion: boolean
	/** Registered with Windows (only the Microsoft Store install is). */
	registered: boolean
	isDefault: boolean
	worlds: number
	packs: number
	size: number
	installedAt: string | null
	lastPlayedAt: string | null
	/** Set for modded versions: Minecraft with LeviLamina in it. */
	modded: {
		name: string
		loaderVersion: string
		mods: number
		/** The mod loader was taken out of the game's files. */
		needsRepair: boolean
	} | null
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
	/** `id` is set when the app started it. */
	running: { edition: Edition; version: string; id: string | null } | null
	/** Game updates download in the background, ready to install. */
	autoDownload: boolean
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

/** "Release 1.21.120", "Release 1.21.120 · Creative" for a setup, or the
 * name of a modded version. */
export const versionLabel = (version: {
	edition: Edition
	version: string
	setupName?: string | null
	modded?: { name: string } | null
}) =>
	version.modded?.name ??
	`${EDITION_LABELS[version.edition]} ${version.version}${version.setupName ? ` · ${version.setupName}` : ''}`

/** A version's own row, not one of its extra setups. */
export const isMainSetup = (version: VersionInfo) =>
	version.setupId === null && version.modded === null

const EMPTY: VersionsOverview = {
	editions: [],
	versions: [],
	defaultId: null,
	versionsDir: '',
	running: null,
	autoDownload: false,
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

/** `safeMode` starts a modded version with its mods off, once. */
export function launchVersion(id: string, safeMode = false) {
	return invoke<void>('version_launch', { id, safeMode })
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

/** A newer game version for an installed one that follows the newest. */
export interface VersionUpdate {
	fromId: string
	edition: Edition
	fromVersion: string
	toId: string
	toVersion: string
	/** Already downloaded, so updating only installs. */
	downloaded: boolean
}

export function getVersionUpdates() {
	return isTauri()
		? invoke<VersionUpdate[]>('versions_updates')
		: Promise.resolve([])
}

export function downloadVersionUpdate(id: string) {
	return invoke<void>('version_update_download', { id })
}

/** Installs the newer version and moves everything over; returns its id. */
export function updateVersion(id: string, keepOld: boolean) {
	return invoke<string>('version_update', { id, keepOld })
}

export function setKeepVersion(id: string, keep: boolean) {
	return invoke<void>('version_set_keep', { id, keep })
}

export function setAutoDownload(on: boolean) {
	return invoke<void>('versions_set_auto_download', { on })
}

export function setDefaultVersion(id: string) {
	return invoke<void>('version_set_default', { id })
}

export function setOwnData(id: string, own: boolean) {
	return invoke<void>('version_set_own_data', { id, own })
}

/** Copies every world, and the packs they use, into another version. */
export function copyWorlds(from: string, to: string) {
	return invoke<{ worlds: number; packs: number }>('version_copy_worlds', {
		from,
		to,
	})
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

// --- Setups: more than one set of worlds and packs per version ---------------

/** Adds a setup; returns its id (`version:setup`). */
export function createSetup(
	versionId: string,
	name: string,
	copyFrom: string | null,
) {
	return invoke<string>('setup_create', { versionId, name, copyFrom })
}

export function renameSetup(id: string, name: string) {
	return invoke<void>('setup_rename', { id, name })
}

/** Deletes a setup and its worlds; returns the backup's path if made. */
export function deleteSetup(id: string, backup: boolean) {
	return invoke<string | null>('setup_delete', { id, backup })
}

export interface WorldInfo {
	folder: string
	name: string
	path: string
	size: number
	modified: string | null
	packs: number
	/** The packs it turns on, as lowercase uuids. */
	packIds: string[]
	/** Packs stored inside the world folder itself. */
	ownPackIds: string[]
	icon: string | null
}

export interface ScreenshotInfo {
	id: string
	path: string
	size: number
	taken: string | null
}

export interface LogFileInfo {
	name: string
	path: string
	size: number
	modified: string | null
}

export function listWorlds(id: string) {
	return invoke<WorldInfo[]>('setup_worlds', { id })
}

/** Unpacks a .mcworld from this PC; returns the new world's folder. */
export function importWorld(id: string, path: string) {
	return invoke<string>('world_import', { id, path })
}

/** Turns a pack on or off in a world; returns how many packs it gained. */
export function setWorldPack(
	id: string,
	folder: string,
	path: string,
	on: boolean,
) {
	return invoke<number>('world_set_pack', { id, folder, path, on })
}

/** Takes a pack out of a world by uuid, e.g. one that isn't installed. */
export function removeWorldPack(id: string, folder: string, uuid: string) {
	return invoke<void>('world_remove_pack', { id, folder, uuid })
}

export function deleteWorld(id: string, folder: string) {
	return invoke<void>('setup_world_delete', { id, folder })
}

/** Copies a world, and the packs it uses, into another version or setup;
 * returns how many packs came along. */
export function copyWorld(id: string, folder: string, to: string) {
	return invoke<number>('setup_world_copy', { id, folder, to })
}

export interface WorldTemplate {
	folder: string
	name: string
	description: string
	size: number
	icon: string | null
	/** Packs stored inside the template. */
	packs: number
}

export function listTemplates(id: string) {
	return invoke<WorldTemplate[]>('setup_templates', { id })
}

/** Adds a .mctemplate to the game's world templates. */
export function importTemplate(id: string, path: string) {
	return invoke<string>('template_import', { id, path })
}

/** Makes a new world from a template; returns its folder. */
export function newWorldFromTemplate(id: string, folder: string) {
	return invoke<string>('template_new_world', { id, folder })
}

export function deleteTemplate(id: string, folder: string) {
	return invoke<void>('template_delete', { id, folder })
}

/** Saves a world as a .mcworld file; returns where. */
export function exportWorld(id: string, folder: string) {
	return invoke<string>('setup_world_export', { id, folder })
}

export function listScreenshots(id: string) {
	return invoke<ScreenshotInfo[]>('setup_screenshots', { id })
}

/** A screenshot as a data URL. */
export function readScreenshot(id: string, shot: string) {
	return invoke<string>('setup_screenshot', { id, shot })
}

export function listLogs(id: string) {
	return invoke<LogFileInfo[]>('setup_logs', { id })
}

export function readLog(id: string, name: string) {
	return invoke<{ text: string; truncated: boolean }>('setup_log_read', {
		id,
		name,
	})
}

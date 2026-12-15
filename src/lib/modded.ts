import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import type { Schemas } from './api/client'
import { supports, type VersionInfo } from './versions'

/** Modded versions and their mods (see src-tauri/src/versions/modded.rs). */

export type ModRelease = Schemas['ModRelease']
export type ModSummary = Schemas['ModSummary']
export type ModDetail = Schemas['ModDetail']

/** A LeviLamina release and the one game build it runs on. */
export interface LoaderRelease {
	version: string
	gameVersion: string
	packageVersion: string
}

export interface InstalledMod {
	folder: string
	name: string
	version: string
	author: string | null
	description: string | null
	enabled: boolean
	/** Mods it needs that aren't here, or are off. */
	missing: string[]
	/** Set when it was installed from BedrockNexus. */
	source: { id: string; version: string; installedAt: string } | null
	/** Settings files, relative to the mod's folder. */
	configs: string[]
}

export interface ModInstallRequest {
	section: 'mods'
	id: string
	version: string
	downloadUrl: string
	sha256: string
}

export type ModdedVersionInfo = VersionInfo & {
	modded: NonNullable<VersionInfo['modded']>
}

export const isModded = (
	version: VersionInfo | null | undefined,
): version is ModdedVersionInfo => Boolean(version?.modded)

export function getLoaders(refresh = false) {
	return invoke<LoaderRelease[]>('modded_loaders', { refresh })
}

/** Makes a modded version; returns its id. Takes a few minutes. */
export function createModded(
	name: string,
	loaderVersion: string,
	copyFrom: string | null,
	/** Another launcher's folder that may hold this build of the game. */
	gameFrom: string | null = null,
) {
	return invoke<string>('modded_create', {
		name,
		loaderVersion,
		copyFrom,
		gameFrom,
	})
}

/** What a modded version is called until someone names it. */
export const automaticName = (gameVersion: string, loaderVersion: string) =>
	`${gameVersion} LeviLamina ${loaderVersion}`

/** An empty name goes back to the automatic one. */
export function renameModded(id: string, name: string) {
	return invoke<void>('modded_rename', { id, name })
}

/** Deletes it with its worlds and mods; returns the backup's path if made. */
export function deleteModded(id: string, backup: boolean) {
	return invoke<string | null>('modded_delete', { id, backup })
}

/** Puts the mod loader back in. Worlds and mods stay. */
export function repairModded(id: string) {
	return invoke<void>('modded_repair', { id })
}

/** Moves to another LeviLamina release, with the mod versions made for it. */
export function updateModded(
	id: string,
	loaderVersion: string,
	mods: ModInstallRequest[],
) {
	return invoke<void>('modded_update', { id, loaderVersion, mods })
}

export function listMods(id: string) {
	return invoke<InstalledMod[]>('mods_list', { id })
}

export function installMod(id: string, request: ModInstallRequest) {
	return invoke<string>('mod_install', { id, request })
}

/** Whether a .zip from this PC is a LeviLamina mod. */
export function isModFile(path: string) {
	return invoke<boolean>('mod_is_file', { path })
}

export function installModFile(id: string, path: string) {
	return invoke<string>('mod_install_file', { id, path })
}

export function setModEnabled(id: string, folder: string, on: boolean) {
	return invoke<void>('mod_set_enabled', { id, folder, on })
}

export function removeMod(id: string, folder: string) {
	return invoke<void>('mod_remove', { id, folder })
}

export function readModConfig(id: string, folder: string, file: string) {
	return invoke<string>('mod_config_read', { id, folder, file })
}

export function writeModConfig(
	id: string,
	folder: string,
	file: string,
	text: string,
) {
	return invoke<void>('mod_config_write', { id, folder, file, text })
}

export function openModFolder(id: string, folder: string) {
	return invoke<void>('mod_open_folder', { id, folder })
}

export async function pickModFiles() {
	const picked = await open({
		multiple: true,
		title: 'Add LeviLamina mods',
		filters: [{ name: 'LeviLamina mods', extensions: ['zip'] }],
	})
	return picked ?? []
}

/** A game started from the app stopped by crashing. */
export interface GameCrash {
	/** The version or setup that was playing. */
	id: string
	seconds: number
	safeMode: boolean
	/** Mods named in the crash report; a hint, not proof. */
	suspects: string[]
}

export function onGameCrashed(
	handler: (crash: GameCrash) => void,
): Promise<UnlistenFn> {
	return listen<GameCrash>('game-crashed', (event) => handler(event.payload))
}

// --- Which release fits ------------------------------------------------------

/** The game (not server) build of a mod release. */
export const clientFile = (release: Pick<ModRelease, 'files'>) =>
	release.files.find((file) => file.target === 'client') ?? null

/** The newest release of a mod that runs on a game version. */
export function releaseFor(
	releases: ModRelease[] | undefined,
	version: { version: string },
) {
	return (
		releases?.find(
			(release) =>
				clientFile(release) && supports(release.gameVersions, version),
		) ?? null
	)
}

export function modRequest(
	id: string,
	release: ModRelease,
): ModInstallRequest | null {
	const file = clientFile(release)
	return file
		? {
				section: 'mods',
				id,
				version: release.version,
				downloadUrl: file.downloadUrl,
				sha256: file.sha256,
			}
		: null
}

const numbers = (version: string) => version.split('.').map(Number)

/** Compares 26.60.14 style versions. */
export function newerThan(a: string, b: string) {
	const [left, right] = [numbers(a), numbers(b)]
	for (let i = 0; i < Math.max(left.length, right.length); i++) {
		const difference = (left[i] ?? 0) - (right[i] ?? 0)
		if (difference !== 0) return difference > 0
	}
	return false
}

import { invoke } from '@tauri-apps/api/core'
import { open, save } from '@tauri-apps/plugin-dialog'
import type { PackKind } from './native'
import type { Edition, WorldInfo } from './versions'

/**
 * Setups shared as a file, and worlds, packs and mods from other launchers
 * (see src-tauri/src/versions/share.rs and import.rs).
 */

export const SHARE_EXTENSION = 'bnsetup'

export const isSharedSetup = (path: string) =>
	path.toLowerCase().endsWith(`.${SHARE_EXTENSION}`)

/** A listing on BedrockNexus, at one release. */
export interface Reference {
	section: string
	id: string
	version: string
}

export interface SharedSetup {
	name: string
	edition: Edition
	version: string
	/** LeviLamina's version, for a modded version. */
	loader: string | null
	packs: {
		name: string
		uuid: string
		version: string
		kind: PackKind
		/** Downloads from BedrockNexus; null when it's in the file. */
		source: Reference | null
	}[]
	mods: {
		name: string
		version: string
		enabled: boolean
		source: Reference | null
	}[]
	globalPacks: string[]
	worlds: { name: string; folder: string }[]
}

/** Asks where to save a setup; null when it's cancelled. */
export async function pickShareTarget(name: string) {
	return save({
		title: 'Share a setup',
		defaultPath: await invoke<string>('share_file_name', { name }),
		filters: [
			{ name: 'BedrockNexus setup', extensions: [SHARE_EXTENSION] },
		],
	})
}

export function exportSetup(
	id: string,
	options: {
		name: string
		/** World folders to put in. */
		worlds: string[]
		/** Packs the other person can download again. */
		known: { uuid: string; source: Reference }[]
	},
	path: string,
) {
	return invoke<void>('share_export', { id, options, path })
}

export function pickSharedSetup() {
	return open({
		title: 'Open a shared setup',
		filters: [
			{ name: 'BedrockNexus setup', extensions: [SHARE_EXTENSION] },
		],
	})
}

export function readSharedSetup(path: string) {
	return invoke<SharedSetup>('share_read', { path })
}

/** Unpacks what's in the file itself into a version or setup. */
export function addFromSharedSetup(id: string, path: string, worlds: boolean) {
	return invoke<{
		packs: number
		mods: number
		worlds: number
		failed: string[]
	}>('share_add', { id, path, worlds })
}

/** One place with another launcher's worlds, packs or mods. */
export interface ImportSource {
	path: string
	name: string
	launcher: 'store' | 'levilauncher' | 'bedrock-launcher' | 'folder'
	version: string | null
	worlds: WorldInfo[]
	packs: number
	/** Names of its LeviLamina mods. */
	mods: string[]
}

export const LAUNCHER_LABELS: Record<ImportSource['launcher'], string> = {
	store: 'Microsoft Store, before the current game',
	levilauncher: 'LeviLauncher',
	'bedrock-launcher': 'Bedrock Launcher',
	folder: 'Folder on this PC',
}

export function getImportSources() {
	return invoke<ImportSource[]>('import_sources')
}

/** Asks for a folder and reads what's in it; null when it's cancelled. */
export async function pickImportFolder() {
	const path = await open({
		directory: true,
		title: 'Pick a folder with Minecraft worlds',
	})
	return path ? invoke<ImportSource>('import_scan', { path }) : null
}

export function runImport(
	id: string,
	wanted: {
		path: string
		worlds: string[]
		allPacks: boolean
		mods: boolean
	},
) {
	return invoke<{ worlds: number; packs: number; mods: number }>(
		'import_run',
		{ id, wanted },
	)
}

/** Links a creator's project so the game reads their files; null when it's
 * cancelled, else the names of the packs in it. */
export async function linkPackFolder(versionId: string) {
	const path = await open({
		directory: true,
		title: 'Pick your pack or project folder',
	})
	return path
		? invoke<string[]>('pack_link_folder', { path, versionId })
		: null
}

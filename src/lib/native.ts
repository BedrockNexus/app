import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open } from '@tauri-apps/plugin-dialog'
import type { ContentSection } from './api/client'

/** Where Minecraft keeps its packs on this PC (see src-tauri/src/minecraft.rs). */
export interface MinecraftLocation {
	/** `gdk` is the current Windows build, `uwp` the older Microsoft Store one. */
	edition: 'gdk' | 'uwp' | 'custom'
	comMojang: string
}

export type PackKind = 'behavior' | 'resource' | 'skin'

/** One pack folder found in com.mojang. */
export interface InstalledPack {
	uuid: string
	version: string
	name: string
	description: string
	kind: PackKind
	path: string
	/** PNG as a data URL, when the pack has a pack_icon.png. */
	icon: string | null
	/** Set when this app installed the pack. */
	source: InstallSource | null
	/** Resource packs: on for every world. Null when it can't be told. */
	global: boolean | null
	/** How many worlds use it. Null when it can't be told. */
	worlds: number | null
	/** The creator's own folder, when the pack is a link to one. */
	linked: string | null
}

export interface InstallSource {
	section: ContentSection
	id: string
	version: string
	installedAt: string
}

export interface InstallRequest {
	section: ContentSection
	id: string
	name: string
	version: string
	downloadUrl: string
	sha256: string | null
}

export interface InstallResult {
	packs: {
		uuid: string
		version: string
		name: string
		kind: PackKind
		path: string
	}[]
	/** Worlds whose pack lists now point at the version installed. */
	worlds: number
}

/** One place worlds live: a version's own worlds, a setup, or the main
 * worlds every other version shares. */
export interface ContentPlace {
	/** Versions and setups that play here; empty for the game's default folder. */
	ids: string[]
	packs: InstalledPack[]
}

/** Packs in every place worlds live, for one list of updates. */
export function listInstalledEverywhere() {
	return invoke<ContentPlace[]>('list_installed_everywhere')
}

export interface InstallProgress {
	id: string
	stage: 'downloading' | 'verifying' | 'installing' | 'done'
	received: number
	total: number | null
}

export const isTauri = () => '__TAURI_INTERNALS__' in window

export function findMinecraft() {
	return invoke<MinecraftLocation[]>('find_minecraft')
}

/** `versionId` picks a game version's packs; null means the default folder. */
export function listInstalled(versionId: string | null) {
	return invoke<InstalledPack[]>('list_installed', { versionId })
}

export function installRelease(
	request: InstallRequest,
	versionId: string | null,
) {
	return invoke<InstallResult>('install_release', { request, versionId })
}

/** Installs a .mcpack, .mcaddon or .zip from this PC. */
export function installFile(path: string, versionId: string | null) {
	return invoke<InstallResult>('install_file', { path, versionId })
}

/** File types "Add from file" takes. */
export const ADDABLE_EXTENSIONS = [
	'mcpack',
	'mcaddon',
	'mcworld',
	'mctemplate',
	'zip',
]

export function fileKind(path: string): 'pack' | 'world' | 'template' | null {
	const ext = path.split('.').pop()?.toLowerCase() ?? ''
	if (ext === 'mcworld') return 'world'
	if (ext === 'mctemplate') return 'template'
	return ['mcpack', 'mcaddon', 'zip'].includes(ext) ? 'pack' : null
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path

/** Opens Windows' file picker for packs and worlds. */
export async function pickContentFiles() {
	const picked = await open({
		multiple: true,
		title: 'Add packs, worlds or templates',
		filters: [
			{
				name: 'Minecraft packs, worlds and templates',
				extensions: ADDABLE_EXTENSIONS,
			},
		],
	})
	return picked ?? []
}

export type DropEvent =
	| { type: 'over' }
	| { type: 'drop'; paths: string[] }
	| { type: 'leave' }

/** Files dragged onto the window from Explorer. */
export function onFileDrop(handler: (event: DropEvent) => void) {
	return getCurrentWebview().onDragDropEvent((event) => {
		const payload = event.payload
		if (payload.type === 'drop') {
			handler({ type: 'drop', paths: payload.paths })
		} else if (payload.type === 'leave') {
			handler({ type: 'leave' })
		} else {
			handler({ type: 'over' })
		}
	})
}

export function uninstallPack(path: string, versionId: string | null) {
	return invoke<void>('uninstall_pack', { path, versionId })
}

export function setPackGlobal(
	path: string,
	on: boolean,
	versionId: string | null,
) {
	return invoke<void>('set_pack_global', { path, on, versionId })
}

/** Global resource packs in a version, highest priority first (uuids). */
export function getGlobalOrder(versionId: string | null) {
	return invoke<string[]>('packs_global_order', { versionId })
}

/** Makes these the global resource packs, in this order. */
export function setGlobalOrder(uuids: string[], versionId: string | null) {
	return invoke<void>('packs_set_global_order', { uuids, versionId })
}

export function revealPath(path: string) {
	return invoke<void>('reveal_path', { path })
}

export function onInstallProgress(
	handler: (progress: InstallProgress) => void,
): Promise<UnlistenFn> {
	return listen<InstallProgress>('install-progress', (event) =>
		handler(event.payload),
	)
}

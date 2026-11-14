import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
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
	packs: { uuid: string; name: string; kind: PackKind; path: string }[]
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

export function listInstalled() {
	return invoke<InstalledPack[]>('list_installed')
}

export function installRelease(request: InstallRequest) {
	return invoke<InstallResult>('install_release', { request })
}

export function uninstallPack(path: string) {
	return invoke<void>('uninstall_pack', { path })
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

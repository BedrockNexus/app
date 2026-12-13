import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

/** The app itself: its settings and tray icon (see src-tauri/src/settings.rs). */

export interface AppSettings {
	closeToTray: boolean
	startOnLogin: boolean
	/** Null when this build can't show anything on Discord. */
	discord: boolean | null
}

export function getAppSettings() {
	return invoke<AppSettings>('app_settings')
}

export function setAppSettings(change: Partial<AppSettings>) {
	return invoke<AppSettings>('app_settings_set', { change })
}

/** Opens the window, e.g. when Play from the tray fails. */
export function showApp() {
	return invoke<void>('app_show')
}

/** "Play Minecraft" was picked from the tray icon's menu. */
export function onTrayPlay(handler: () => void): Promise<UnlistenFn> {
	return listen('tray-play', () => handler())
}

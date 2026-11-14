import { openUrl } from '@tauri-apps/plugin-opener'
import { isTauri } from './native'

/** Opens http(s) links in the default browser, and minecraft:// links in the game. */
export async function openExternal(url: string) {
	let parsed: URL
	try {
		parsed = new URL(url)
	} catch {
		return
	}
	if (!['http:', 'https:', 'minecraft:'].includes(parsed.protocol)) {
		return
	}
	if (isTauri()) {
		await openUrl(parsed.toString())
	} else {
		window.open(parsed.toString(), '_blank', 'noopener')
	}
}

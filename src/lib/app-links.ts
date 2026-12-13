/**
 * `bedrocknexus://` links from the website (docs/roadmap/deep-links.md).
 * A link only ever opens a page or asks; installing and joining take a click.
 */

const SECTIONS = ['addons', 'resource-packs', 'mods', 'servers'] as const
export type AppLinkSection = (typeof SECTIONS)[number]

export type AppLink =
	| { type: 'open' }
	| { type: 'page'; section: AppLinkSection; id: string }
	| {
			type: 'install'
			section: Exclude<AppLinkSection, 'servers'>
			id: string
			/** The release asked for; the newest that fits when missing. */
			version: string | null
	  }
	| { type: 'join'; id: string }

const ID = /^[A-Za-z0-9_-]{1,64}$/
const VERSION = /^[A-Za-z0-9._+-]{1,64}$/

/** Null when it isn't a link this version of the app knows. */
export function parseAppLink(value: string): AppLink | null {
	let url: URL
	try {
		url = new URL(value)
	} catch {
		return null
	}
	if (url.protocol !== 'bedrocknexus:') return null
	const [id, action, ...rest] = url.pathname.split('/').filter(Boolean)
	if (url.host === 'open' && !id) return { type: 'open' }
	const section = SECTIONS.find((item) => item === url.host)
	if (!section || !id || !ID.test(id) || rest.length) return null
	if (!action) return { type: 'page', section, id }
	if (action === 'join' && section === 'servers') return { type: 'join', id }
	if (action === 'install' && section !== 'servers') {
		const version = url.searchParams.get('version')
		if (version !== null && !VERSION.test(version)) return null
		return { type: 'install', section, id, version }
	}
	return null
}

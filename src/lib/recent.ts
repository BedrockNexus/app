/** Servers joined from the app, newest first, for "Jump back in". */

export interface RecentServer {
	id: string
	name: string
	joinedAt: string
}

const KEY = 'bedrocknexus.recentServers'
const MAX = 6

export function getRecentServers(): RecentServer[] {
	try {
		const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]')
		return Array.isArray(parsed)
			? parsed.filter(
					(item): item is RecentServer =>
						typeof item?.id === 'string' &&
						typeof item?.name === 'string',
				)
			: []
	} catch {
		return []
	}
}

export function rememberServer(server: { id: string; name: string }) {
	const next = [
		{
			id: server.id,
			name: server.name,
			joinedAt: new Date().toISOString(),
		},
		...getRecentServers().filter((item) => item.id !== server.id),
	].slice(0, MAX)
	try {
		localStorage.setItem(KEY, JSON.stringify(next))
	} catch {
		// Private storage: nothing to remember.
	}
}

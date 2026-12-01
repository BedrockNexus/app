import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { isTauri } from './native'

/**
 * The signed-in side of the app. Rust keeps the session token in Windows
 * Credential Manager and makes every `/v1/me` call (src-tauri/src/account.rs),
 * so no token ever reaches this web view.
 */

export interface Viewer {
	id: string
	name: string
	username: string | null
	imageUrl: string | null
	url: string | null
}

export type LibrarySection = 'addons' | 'resource-packs' | 'servers' | 'plugins'

export interface LibraryItem {
	section: LibrarySection
	id: string
	name: string
	summary: string
	iconUrl: string | null
	ownerName: string | null
	savedAt: string
}

export interface Page<T> {
	data: T[]
	pagination: { hasMore: boolean; nextCursor: string | null }
}

export class SignedOutError extends Error {
	constructor() {
		super('Sign in to BedrockNexus.')
	}
}

interface MeResponse {
	status: number
	body: unknown
}

async function me<T>(
	method: 'GET' | 'PUT' | 'POST' | 'DELETE',
	path: string,
	body: Record<string, unknown> | null = null,
): Promise<T> {
	if (!isTauri()) {
		throw new SignedOutError()
	}
	const response = await invoke<MeResponse>('me_request', {
		method,
		path,
		body,
	})
	if (response.status === 401) {
		throw new SignedOutError()
	}
	if (response.status >= 400) {
		const message = (
			response.body as { error?: { message?: string } } | null
		)?.error?.message
		throw new Error(message ?? `Request failed (${response.status})`)
	}
	return response.body as T
}

export async function getViewer(): Promise<Viewer | null> {
	if (!isTauri() || !(await invoke<boolean>('account_has_session'))) {
		return null
	}
	try {
		return (await me<{ data: Viewer }>('GET', '/v1/me')).data
	} catch (error) {
		if (error instanceof SignedOutError) {
			return null
		}
		throw error
	}
}

export function getLibrary(cursor?: string) {
	const query = new URLSearchParams({ limit: '50' })
	if (cursor) {
		query.set('cursor', cursor)
	}
	return me<Page<LibraryItem>>('GET', `/v1/me/library?${query}`)
}

type SavableSection = Exclude<LibrarySection, 'plugins'>

function itemPath(section: SavableSection, id: string) {
	return `/v1/me/library/${section}/${encodeURIComponent(id)}`
}

export async function getSaved(section: SavableSection, id: string) {
	return (
		await me<{ data: { saved: boolean } }>('GET', itemPath(section, id))
	).data.saved
}

export async function setSaved(
	section: SavableSection,
	id: string,
	saved: boolean,
) {
	return (
		await me<{ data: { saved: boolean } }>(
			saved ? 'PUT' : 'DELETE',
			itemPath(section, id),
		)
	).data.saved
}

// --- Friends -----------------------------------------------------------------

export interface FriendUser {
	id: string
	username: string
	displayName: string
	imageUrl: string | null
	/** Their profile on the website. */
	url: string
}

export interface FriendServer {
	id: string
	name: string
	iconUrl: string | null
	address: { host: string; port: number }
}

export interface FriendStatus {
	online: boolean
	/** The game is running on their PC. */
	playing: boolean
	lastOnlineAt: string | null
	/** The game version they're playing, while they play. */
	game: { edition: 'release' | 'preview'; version: string } | null
	/** The server they joined from the app, if they share it. */
	server: FriendServer | null
}

export interface Friend {
	user: FriendUser
	since: string
	status: FriendStatus
}

export interface PendingFriend {
	user: FriendUser
	createdAt: string
}

export interface FriendSettings {
	appearOffline: boolean
	shareServer: boolean
}

const userPath = (base: string, id: string) =>
	`${base}/${encodeURIComponent(id)}`

export async function getFriends() {
	return (await me<{ data: Friend[] }>('GET', '/v1/me/friends')).data
}

export async function getFriendRequests() {
	return (
		await me<{
			data: { incoming: PendingFriend[]; outgoing: PendingFriend[] }
		}>('GET', '/v1/me/friends/requests')
	).data
}

/** `accepted` when they had already asked you. */
export async function sendFriendRequest(username: string) {
	return (
		await me<{
			data: { status: 'sent' | 'accepted' | 'friends'; user: FriendUser }
		}>('POST', '/v1/me/friends/requests', { username })
	).data
}

export async function acceptFriendRequest(id: string) {
	await me('POST', `${userPath('/v1/me/friends/requests', id)}/accept`)
}

export async function declineFriendRequest(id: string) {
	await me('POST', `${userPath('/v1/me/friends/requests', id)}/decline`)
}

export async function cancelFriendRequest(id: string) {
	await me('DELETE', userPath('/v1/me/friends/requests', id))
}

export async function removeFriend(id: string) {
	await me('DELETE', userPath('/v1/me/friends', id))
}

export async function getBlocked() {
	return (await me<{ data: PendingFriend[] }>('GET', '/v1/me/blocks')).data
}

export async function blockUser(id: string) {
	await me('PUT', userPath('/v1/me/blocks', id))
}

export async function unblockUser(id: string) {
	await me('DELETE', userPath('/v1/me/blocks', id))
}

export async function getFriendSettings() {
	return (
		await me<{ data: FriendSettings }>('GET', '/v1/me/friends/settings')
	).data
}

export async function updateFriendSettings(change: Partial<FriendSettings>) {
	const settings = (
		await me<{ data: FriendSettings }>(
			'PUT',
			'/v1/me/friends/settings',
			change,
		)
	).data
	refreshPresence()
	return settings
}

/**
 * Opens the game on a server. The app remembers it while the game runs, so
 * friends can see it and join (src-tauri/src/presence.rs).
 */
export async function joinServer(server: {
	id: string
	address: { host: string; port: number }
}) {
	if (!isTauri()) {
		window.open(
			`minecraft://connect/?serverUrl=${encodeURIComponent(server.address.host)}&serverPort=${server.address.port}`,
		)
		return
	}
	await invoke('join_server', {
		serverId: server.id,
		host: server.address.host,
		port: server.address.port,
	})
}

/** Sends the app's status again now, e.g. right after signing in. */
export function refreshPresence() {
	if (isTauri()) {
		invoke('presence_refresh').catch(() => undefined)
	}
}

export interface SignInStart {
	userCode: string
	verificationUri: string
	verificationUriComplete: string
	expiresIn: number
}

export type SignInStatus = 'approved' | 'denied' | 'expired' | 'error'

export function startSignIn() {
	return invoke<SignInStart>('sign_in_start')
}

export function cancelSignIn() {
	return invoke<void>('sign_in_cancel')
}

export function signOut() {
	return invoke<void>('sign_out')
}

export function onSignIn(
	handler: (event: { status: SignInStatus; message: string | null }) => void,
): Promise<UnlistenFn> {
	return listen<{ status: SignInStatus; message: string | null }>(
		'sign-in',
		(event) => handler(event.payload),
	)
}

export function onAccountChanged(handler: () => void): Promise<UnlistenFn> {
	return listen('account-changed', () => handler())
}

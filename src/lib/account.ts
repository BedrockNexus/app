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
	method: 'GET' | 'PUT' | 'DELETE',
	path: string,
): Promise<T> {
	if (!isTauri()) {
		throw new SignedOutError()
	}
	const response = await invoke<MeResponse>('me_request', {
		method,
		path,
		body: null,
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

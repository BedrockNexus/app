import createClient from 'openapi-fetch'
import type { components, paths } from './schema'

export const API_URL: string =
	import.meta.env.VITE_API_URL ?? 'https://api.bedrocknexus.com'
export const SITE_URL: string =
	import.meta.env.VITE_SITE_URL ?? 'https://bedrocknexus.com'

/** Typed client for the public catalog. Regenerate types with `bun run api:types`. */
export const api = createClient<paths>({
	baseUrl: API_URL,
	fetch: async (request) => {
		try {
			return await fetch(request)
		} catch (error) {
			// The browser only says "Failed to fetch".
			if (error instanceof TypeError) {
				throw new Error(
					'Couldn’t reach BedrockNexus. Check your internet connection.',
				)
			}
			throw error
		}
	},
})

export type Schemas = components['schemas']
export type ContentSummary =
	| Schemas['AddonSummary']
	| Schemas['ResourcePackSummary']
export type ContentDetail =
	| Schemas['AddonDetail']
	| Schemas['ResourcePackDetail']
export type ContentRelease = Schemas['ContentRelease']
export type ServerSummary = Schemas['ServerSummary']
export type ServerDetail = Schemas['ServerDetail']
export type ServerStatus = Schemas['ServerStatus']
export type GalleryImage = Schemas['GalleryImage']
export type Review = Schemas['Review']
export type ReviewSummary = Schemas['ReviewSummary']

/** The sections the app installs from. Plugins are for server software, not the game. */
export type ContentSection = 'addons' | 'resource-packs'
export type ContentSort =
	| 'trending'
	| 'downloads'
	| 'updated'
	| 'newest'
	| 'rating'

export const SECTION_LABELS: Record<ContentSection, string> = {
	addons: 'Add-ons',
	'resource-packs': 'Resource Packs',
}

export class ApiError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message)
	}
}

/** The listing doesn't exist, as opposed to not being reachable. */
export const isMissing = (error: unknown) =>
	error instanceof ApiError && error.status === 404

/** Unwraps an openapi-fetch result, turning `{ error: { message } }` into a thrown error. */
export function unwrap<T>(result: {
	data?: T
	error?: unknown
	response: Response
}): T {
	if (result.data !== undefined) {
		return result.data
	}
	const message =
		(result.error as { error?: { message?: string } } | undefined)?.error
			?.message ?? `Request failed (${result.response.status})`
	throw new ApiError(message, result.response.status)
}

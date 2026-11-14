import {
	createRootRoute,
	createRoute,
	createRouter,
	redirect,
	type SearchSchemaInput,
} from '@tanstack/react-router'
import { AppShell } from '@/components/layout/app-shell'
import type { ContentSection, ContentSort } from '@/lib/api/client'
import type { ServerSort } from '@/lib/api/queries'
import { BrowsePage } from '@/pages/browse'
import { InstalledPage } from '@/pages/installed'
import { LibraryPage } from '@/pages/library'
import { ProjectPage } from '@/pages/project'
import { ServersPage } from '@/pages/servers'
import { SettingsPage } from '@/pages/settings'

const SECTIONS: ContentSection[] = ['addons', 'resource-packs']
const CONTENT_SORTS: ContentSort[] = [
	'trending',
	'downloads',
	'updated',
	'newest',
	'rating',
]
const SERVER_SORTS: ServerSort[] = ['players', 'trending', 'rating', 'newest']

function oneOf<T extends string>(value: unknown, options: T[], fallback: T) {
	return options.includes(value as T) ? (value as T) : fallback
}

function stringList(value: unknown) {
	if (Array.isArray(value)) {
		return value.filter((item): item is string => typeof item === 'string')
	}
	return typeof value === 'string' && value ? [value] : []
}

const rootRoute = createRootRoute({ component: AppShell })

const indexRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/',
	beforeLoad: () => {
		throw redirect({
			to: '/browse/$section',
			params: { section: 'addons' },
		})
	},
})

export const browseRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/browse/$section',
	params: {
		parse: (params) => ({
			section: oneOf(params.section, SECTIONS, 'addons'),
		}),
		stringify: (params) => params,
	},
	// Optional on the way in, so links can leave filters out.
	validateSearch: (
		search: {
			q?: unknown
			sort?: unknown
			category?: unknown
			gameVersion?: unknown
		} & SearchSchemaInput,
	) => ({
		q: typeof search.q === 'string' ? search.q : '',
		sort: oneOf(search.sort, CONTENT_SORTS, 'trending'),
		category: stringList(search.category),
		gameVersion: stringList(search.gameVersion),
	}),
	component: BrowsePage,
})

export const projectRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/browse/$section/$id',
	params: {
		parse: (params) => ({
			section: oneOf(params.section, SECTIONS, 'addons'),
			id: params.id,
		}),
		stringify: (params) => params,
	},
	component: ProjectPage,
})

export const serversRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/servers',
	validateSearch: (
		search: {
			q?: unknown
			sort?: unknown
			category?: unknown
		} & SearchSchemaInput,
	) => ({
		q: typeof search.q === 'string' ? search.q : '',
		sort: oneOf(search.sort, SERVER_SORTS, 'players'),
		category: stringList(search.category),
	}),
	component: ServersPage,
})

const installedRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/installed',
	component: InstalledPage,
})

const libraryRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/library',
	component: LibraryPage,
})

const settingsRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/settings',
	component: SettingsPage,
})

const routeTree = rootRoute.addChildren([
	indexRoute,
	browseRoute,
	projectRoute,
	serversRoute,
	installedRoute,
	libraryRoute,
	settingsRoute,
])

export const router = createRouter({
	routeTree,
	defaultPreload: 'intent',
	scrollRestoration: true,
})

declare module '@tanstack/react-router' {
	interface Register {
		router: typeof router
	}
}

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
import { HomePage } from '@/pages/home'
import { LibraryPage } from '@/pages/library'
import { LocalServerPage } from '@/pages/local-server'
import { LocalServersPage } from '@/pages/local-servers'
import { ProjectPage } from '@/pages/project'
import { ServerPage } from '@/pages/server'
import { ServersPage } from '@/pages/servers'
import { SettingsPage } from '@/pages/settings'
import { SetupPage } from '@/pages/setup'
import { VersionsPage } from '@/pages/versions'

const SECTIONS: ContentSection[] = ['addons', 'resource-packs']
const CONTENT_SORTS: ContentSort[] = [
	'trending',
	'downloads',
	'updated',
	'newest',
	'rating',
]
const SERVER_SORTS: ServerSort[] = ['players', 'trending', 'rating', 'newest']

export type ProjectTab = 'description' | 'gallery' | 'versions' | 'reviews'
const PROJECT_TABS: ProjectTab[] = [
	'description',
	'gallery',
	'versions',
	'reviews',
]
export type ServerTab = 'about' | 'gallery' | 'reviews'
const SERVER_TABS: ServerTab[] = ['about', 'gallery', 'reviews']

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
	component: HomePage,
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
	validateSearch: (search: { tab?: unknown } & SearchSchemaInput) => ({
		tab: oneOf(search.tab, PROJECT_TABS, 'description'),
	}),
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
			gameVersion?: unknown
		} & SearchSchemaInput,
	) => ({
		q: typeof search.q === 'string' ? search.q : '',
		sort: oneOf(search.sort, SERVER_SORTS, 'players'),
		category: stringList(search.category),
		gameVersion: stringList(search.gameVersion),
	}),
	component: ServersPage,
})

export const serverRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/servers/$id',
	validateSearch: (search: { tab?: unknown } & SearchSchemaInput) => ({
		tab: oneOf(search.tab, SERVER_TABS, 'about'),
	}),
	component: ServerPage,
})

// The old Installed page is the Library's first tab now.
const installedRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/installed',
	beforeLoad: () => {
		throw redirect({ to: '/library', search: { tab: 'installed' } })
	},
})

export type LibraryTab = 'installed' | 'updates' | 'saved'
const LIBRARY_TABS: LibraryTab[] = ['installed', 'updates', 'saved']

export const libraryRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/library',
	validateSearch: (search: { tab?: unknown } & SearchSchemaInput) => ({
		tab: oneOf(search.tab, LIBRARY_TABS, 'installed'),
	}),
	component: LibraryPage,
})

export type VersionsTab = 'installed' | 'more'
const VERSIONS_TABS: VersionsTab[] = ['installed', 'more']

export const versionsRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/versions',
	validateSearch: (search: { tab?: unknown } & SearchSchemaInput) => ({
		tab: oneOf(search.tab, VERSIONS_TABS, 'installed'),
	}),
	component: VersionsPage,
})

export type SetupTab = 'content' | 'worlds' | 'screenshots' | 'logs'
const SETUP_TABS: SetupTab[] = ['content', 'worlds', 'screenshots', 'logs']

/** One version's setup: Main (the version id) or `version:setup`. */
export const setupRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/versions/$id',
	validateSearch: (search: { tab?: unknown } & SearchSchemaInput) => ({
		tab: oneOf(search.tab, SETUP_TABS, 'content'),
	}),
	component: SetupPage,
})

/** Servers this PC runs; Discover's servers are at /servers. */
const localServersRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/my-servers',
	component: LocalServersPage,
})

export type LocalServerTab = 'console' | 'players' | 'settings' | 'backups'
const LOCAL_SERVER_TABS: LocalServerTab[] = [
	'console',
	'players',
	'settings',
	'backups',
]

export const localServerRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/my-servers/$id',
	validateSearch: (search: { tab?: unknown } & SearchSchemaInput) => ({
		tab: oneOf(search.tab, LOCAL_SERVER_TABS, 'console'),
	}),
	component: LocalServerPage,
})

// Friends open from the top bar now.
const friendsRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: '/friends',
	beforeLoad: () => {
		throw redirect({ to: '/' })
	},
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
	serverRoute,
	installedRoute,
	libraryRoute,
	versionsRoute,
	setupRoute,
	localServersRoute,
	localServerRoute,
	friendsRoute,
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

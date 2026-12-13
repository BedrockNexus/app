import './styles.css'
import {
	init,
	reactErrorHandler,
	replayIntegration,
	tanstackRouterBrowserTracingIntegration,
} from '@sentry/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { router } from './router'

// Without VITE_SENTRY_DSN (set at build time) nothing is sent.
init({
	dsn: import.meta.env.VITE_SENTRY_DSN,
	release: `bedrocknexus-app@${__APP_VERSION__}`,
	environment: import.meta.env.DEV ? 'development' : 'production',
	// No IP addresses, user details or cookies (see the Hub privacy policy).
	dataCollection: { userInfo: false, cookies: false },
	integrations: [
		tanstackRouterBrowserTracingIntegration(router),
		replayIntegration(),
	],
	// Every trace in development, 10% in production.
	tracesSampleRate: import.meta.env.DEV ? 1.0 : 0.1,
	// Replays only for sessions with an error.
	replaysSessionSampleRate: 0,
	replaysOnErrorSampleRate: 1.0,
})

const queryClient = new QueryClient({
	defaultOptions: {
		// Most calls go to Rust, which works offline: without this, Play and
		// the installed versions would wait for a connection.
		mutations: { networkMode: 'always' },
		queries: {
			networkMode: 'always',
			staleTime: 60_000,
			retry: 1,
			refetchOnWindowFocus: false,
		},
	},
})

const root = document.getElementById('root')
if (!root) {
	throw new Error('Missing #root')
}

createRoot(root, {
	onUncaughtError: reactErrorHandler(),
	onCaughtError: reactErrorHandler(),
	onRecoverableError: reactErrorHandler(),
}).render(
	<StrictMode>
		<QueryClientProvider client={queryClient}>
			<TooltipProvider>
				<RouterProvider router={router} />
				<Toaster position="bottom-right" />
			</TooltipProvider>
		</QueryClientProvider>
	</StrictMode>,
)

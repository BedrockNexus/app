import { readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Set by the Tauri CLI for mobile dev; desktop uses IPv4 loopback, which
// both the webview and tests can reach.
const devHost = process.env.TAURI_DEV_HOST
const host = devHost && devHost !== 'localhost' ? devHost : undefined

// The release name Sentry groups the app's errors under, shared with the
// Rust side (sentry::release_name!: bedrocknexus-app@<version>).
const appVersion: string = JSON.parse(
	readFileSync(
		new URL('./src-tauri/tauri.conf.json', import.meta.url),
		'utf8',
	),
).version

// Set in the release workflow: upload hidden source maps to Sentry, then
// delete them so they don't ship in the installer.
const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN

// https://v2.tauri.app/start/frontend/vite/
export default defineConfig({
	plugins: [
		react(),
		tailwindcss(),
		// Last, so it sees the final bundle.
		sentryAuthToken
			? sentryVitePlugin({
					org: 'amblydia',
					project: 'bedrocknexus-app',
					authToken: sentryAuthToken,
					release: { name: `bedrocknexus-app@${appVersion}` },
					sourcemaps: {
						filesToDeleteAfterUpload: ['./dist/**/*.map'],
					},
				})
			: null,
	],
	define: { __APP_VERSION__: JSON.stringify(appVersion) },
	resolve: {
		alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
	},
	// Keep Rust errors visible, and use the fixed port Tauri expects.
	clearScreen: false,
	server: {
		port: 1420,
		strictPort: true,
		host: host ?? '127.0.0.1',
		hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
		watch: { ignored: ['**/src-tauri/**'] },
	},
	envPrefix: ['VITE_', 'TAURI_ENV_*'],
	build: {
		// WebView2 on Windows is Chromium.
		target: 'chrome120',
		// Vite 8 minifies with Oxc; esbuild is no longer bundled.
		minify: process.env.TAURI_ENV_DEBUG ? false : 'oxc',
		sourcemap: process.env.TAURI_ENV_DEBUG
			? true
			: sentryAuthToken
				? 'hidden'
				: false,
	},
})

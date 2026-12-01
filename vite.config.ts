import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Set by the Tauri CLI for mobile dev; desktop uses IPv4 loopback, which
// both the webview and tests can reach.
const devHost = process.env.TAURI_DEV_HOST
const host = devHost && devHost !== 'localhost' ? devHost : undefined

// https://v2.tauri.app/start/frontend/vite/
export default defineConfig({
	plugins: [react(), tailwindcss()],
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
		sourcemap: !!process.env.TAURI_ENV_DEBUG,
	},
})

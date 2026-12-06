/// <reference types="vite/client" />

interface ImportMetaEnv {
	readonly VITE_API_URL?: string
	readonly VITE_SITE_URL?: string
	/** Sentry DSN (bedrocknexus-app); without it nothing is sent. */
	readonly VITE_SENTRY_DSN?: string
}

/** App version from src-tauri/tauri.conf.json, set in vite.config.ts. */
declare const __APP_VERSION__: string

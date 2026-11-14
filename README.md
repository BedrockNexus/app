# BedrockNexus App

The BedrockNexus desktop app for Windows. Browse add-ons, resource packs and
servers from [bedrocknexus.com](https://bedrocknexus.com), install packs straight
into Minecraft Bedrock, and keep them up to date.

Built with [Tauri 2](https://v2.tauri.app) (Rust) and React + Vite + Tailwind,
using the same design tokens and shadcn components as the website. It reads
the public catalog API at `https://api.bedrocknexus.com/v1`.

## What it does

- **Browse** add-ons, resource packs and servers, with search and filters.
- **Install** a release in one click. The app downloads it from the
  BedrockNexus download route, checks its SHA-256, and unpacks each pack
  (including the `.mcpack` files inside an `.mcaddon`) into Minecraft's
  `com.mojang` folder.
- **Installed** lists every pack in `com.mojang`, matches packs you added
  yourself to their BedrockNexus listing (`POST /v1/packs/lookup`), and offers
  updates for packs the app installed (`POST /v1/updates`).
- **Servers** can be added to Minecraft's server list with one click.

Minecraft is found at `%APPDATA%\Minecraft Bedrock\Users\Shared\games\com.mojang`
(the current Windows build), or the older Microsoft Store location.

## Develop

Requirements: [Bun](https://bun.sh), Rust (stable), and on Windows the Visual
Studio C++ Build Tools with the Windows SDK.

```sh
bun install
bun tauri dev
```

To test against a local API (the `api` repo on port 3001, for example with the
dev Convex deployment), set both variables. The Rust side only accepts
downloads from this origin and reads it at compile time:

```sh
VITE_API_URL=http://127.0.0.1:3001 BEDROCKNEXUS_API_URL=http://127.0.0.1:3001 bun tauri dev
```

Other commands:

| Command | What it does |
|---|---|
| `bun run typecheck` | TypeScript |
| `bun run lint` | Biome |
| `bun run api:types` | Regenerate `src/lib/api/schema.d.ts` from the live OpenAPI document |
| `cargo test` (in `src-tauri`) | Rust tests: manifests, archive staging, URL and checksum checks |
| `bun tauri build` | Windows installer (NSIS) |

## Layout

```
src/                 React app
  pages/             Browse, project, servers, installed, library, settings
  lib/api/           Typed /v1 client (openapi-fetch) and TanStack Query options
  lib/native.ts      Calls into the Rust commands
src-tauri/src/
  minecraft.rs       Finds com.mojang
  packs.rs           Reads manifests, lists installed packs
  install.rs         Download, checksum, safe unpacking, placing packs
  records.rs         Which packs the app installed, and from which listing
```

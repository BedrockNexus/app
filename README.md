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
- **Versions**: install any release or preview, each with its own worlds and
  packs, and keep more than one setup per version.
- **Modded versions**: separate copies of the game that run
  [LeviLamina](https://github.com/LiteLDev/LeviLamina) mods, with their own
  worlds. LeviLamina and mods are downloaded from their makers.
- **Sharing**: save a version or setup as a `.bnsetup` file. Packs and mods from
  BedrockNexus go in as references and download again; anything else goes in the
  file, and worlds only if you pick them.
- **Importing** copies worlds, packs and LeviLamina mods from LeviLauncher,
  Bedrock Launcher, an older Microsoft Store install or any folder. A modded
  version reuses that launcher's copy of the game instead of downloading it
  again, if Microsoft's signature and the version check out.
- **For creators**: link the folder you're working in, and Minecraft reads your
  pack from there.
- **Servers** can be added to Minecraft's server list with one click.
- **Library**: sign in to see what you saved on BedrockNexus, install it in one
  click (or all at once), and save or remove items from project pages.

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
dev Convex deployment) and a local Hub (port 3000), set these. The Rust side
only accepts downloads and sign-in from these origins and reads them at
compile time:

```sh
VITE_API_URL=http://127.0.0.1:3001 BEDROCKNEXUS_API_URL=http://127.0.0.1:3001 VITE_SITE_URL=http://localhost:3000 BEDROCKNEXUS_SITE_URL=http://localhost:3000 bun tauri dev
```

Modded versions need the folder loader, a small DLL built from LiteLDev's
source at a pinned commit (GPL-3.0, see `src-tauri/resources/loader`). It isn't
checked in; build it once with `./scripts/build-loader.ps1` in PowerShell. The
release workflow does the same.

Other commands:

| Command | What it does |
|---|---|
| `bun run typecheck` | TypeScript |
| `bun run lint` | Biome |
| `bun run ui:drift` | Compare `src/components/ui` with the website's components (needs the `hub` repo next to this one) |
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
  versions/          Game versions, setups, worlds, modded versions, crashes
    share.rs         Setups as a file
    import.rs        Worlds, packs and mods from other launchers
  modded/            LeviLamina: releases, patching the game, mods
    foreign.rs       Game copies another launcher already unpacked
scripts/
  build-loader.ps1   Builds the folder loader for modded versions
  ui-drift.ts        Compares shared components with the website
```

## Releases and updates

Pushing a `v*` tag builds a draft release (`.github/workflows/release.yml`).
Installed apps check the newest published release every few hours, download
it in the background and ask before restarting.

Updates are signed. The public key is in `src-tauri/tauri.conf.json`; the
private key is the repository secret `TAURI_SIGNING_PRIVATE_KEY`, and without
it installed apps can't be updated. `src-tauri/tauri.release.conf.json` turns
the signed files on for releases only, so `bun tauri build` works without the
key.

The repository variable `DISCORD_APP_ID` (a Discord application with an image
named `logo`) turns on the Discord status. Without it the setting is hidden.

## Links

`bedrocknexus://` links open pages in the app: `open`, `addons/<id>`,
`resource-packs/<id>`, `mods/<id>`, each with `/install` (and
`?version=<version>`), and `servers/<id>` with `/join`. A link never installs
or joins by itself; the app asks first (`src/lib/app-links.ts`).

## Signing in

The app signs in with a code you approve on bedrocknexus.com/device (OAuth
device authorization in Better Auth). The session token is stored in Windows
Credential Manager by the Rust side and never reaches the web view. For each
signed-in call, Rust trades it at the Hub (`/api/auth/convex/token`) for a
short-lived Convex token and sends that to `/v1/me` on the API.

## License

The source code is licensed under the
[GNU General Public License v3.0](./LICENSE). The license does not grant rights
to the BedrockNexus name or logo.

BedrockNexus is not affiliated with Mojang Studios or Microsoft.

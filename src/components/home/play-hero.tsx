import { PlayIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { Link } from '@tanstack/react-router'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
	setSelectedVersion,
	usePlay,
	useSelectedVersion,
	useVersions,
} from '@/hooks/use-versions'
import { formatRelative } from '@/lib/format'
import { automaticName } from '@/lib/modded'
import { isTauri } from '@/lib/native'
import { openExternal } from '@/lib/open'
import { cn } from '@/lib/utils'
import type { VersionInfo } from '@/lib/versions'
import { BlockIcon, type BlockKind, blockKind } from './block-icon'

/** Slots before the last one, which opens Versions. */
const SLOTS = 8

const plural = (count: number, word: string) =>
	`${count} ${word}${count === 1 ? '' : 's'}`

/** "26.65" on a hotbar slot, like an item count. */
const short = (version: VersionInfo) =>
	version.version.split('.').slice(1, 3).join('.')

function title(version: VersionInfo) {
	return version.edition === 'preview'
		? `Minecraft Preview ${version.version}`
		: `Minecraft ${version.version}`
}

/** The line under the title: the loader, the setup, or nothing. */
function subtitle(version: VersionInfo) {
	if (version.modded) return `LeviLamina ${version.modded.loaderVersion}`
	return version.setupName
}

/** What's in it, as a sentence, then when it was last played. */
function facts(version: VersionInfo) {
	const parts: string[] = []
	if (version.worlds) parts.push(plural(version.worlds, 'world'))
	if (version.packs) parts.push(plural(version.packs, 'pack'))
	if (version.modded?.mods) parts.push(plural(version.modded.mods, 'mod'))
	const list =
		parts.length > 1
			? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
			: (parts[0] ?? '')
	// A name someone typed is worth saying; the automatic one is the title.
	const name =
		version.modded &&
		!version.modded.name.startsWith(
			automaticName(version.version, version.modded.loaderVersion),
		)
			? version.modded.name
			: null
	let text = name
		? `${name} has ${list || 'no worlds yet'}.`
		: list
			? `${list[0].toUpperCase()}${list.slice(1)}.`
			: 'No worlds yet.'
	if (list && !version.worlds) text += ' No worlds yet.'
	if (version.source === 'store')
		text += ' Installed from the Microsoft Store.'
	return text
}

function slotLabel(version: VersionInfo) {
	const parts = [title(version), subtitle(version)].filter(Boolean)
	if (version.modded && !version.modded.name.includes('LeviLamina')) {
		parts.push(version.modded.name)
	}
	return parts.join(', ')
}

/** Night over the website's plains. The sky's colour says what kind of
 * version is picked. */
function Scene({ kind }: { kind: BlockKind | null }) {
	const skies: [BlockKind, string][] = [
		['modded', 'from-[#0e0a1a] via-[#1d1433] to-[#3b2a57]'],
		['preview', 'from-[#06141a] via-[#0d2a30] to-[#1c4447]'],
	]
	return (
		<div
			aria-hidden
			className="scene pointer-events-none absolute inset-x-0 -top-20 bottom-0 -z-10 overflow-hidden"
		>
			<div className="absolute inset-0 bg-linear-to-b from-[#080f18] via-[#10202c] to-[#253642]" />
			{skies.map(([sky, colors]) => (
				<div
					className={cn(
						'absolute inset-0 bg-linear-to-b opacity-0 transition-opacity duration-700 motion-reduce:transition-none',
						colors,
						kind === sky && 'opacity-100',
					)}
					key={sky}
				/>
			))}
			<div className="absolute inset-0 bg-[url(/textures/chunk/stars.svg)] bg-size-[1440px_720px] bg-top opacity-70" />
			<span className="scene-moon" />
			<div className="scene-ground absolute inset-x-0 bottom-0" />
		</div>
	)
}

function Hotbar({
	list,
	selected,
	disabled,
}: {
	list: VersionInfo[]
	selected: VersionInfo
	disabled: boolean
}) {
	// The picked one always has a slot.
	let slots = list.slice(0, SLOTS)
	if (!slots.includes(selected)) {
		slots = [...slots.slice(0, SLOTS - 1), selected]
	}
	const hidden = list.length - slots.length

	// 1 to 8 pick a slot, as in the game.
	useEffect(() => {
		if (disabled) return
		const onKey = (event: KeyboardEvent) => {
			const target = event.target as HTMLElement | null
			if (
				event.ctrlKey ||
				event.altKey ||
				event.metaKey ||
				target?.closest(
					'input, textarea, select, [contenteditable], [role=dialog], [role=menu]',
				)
			) {
				return
			}
			const slot = slots[Number(event.key) - 1]
			if (slot) setSelectedVersion(slot.id)
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [slots, disabled])

	return (
		<nav aria-label="Versions" className="hotbar">
			{slots.map((version, index) => {
				const on = version.id === selected.id
				return (
					<button
						aria-label={slotLabel(version)}
						aria-pressed={on}
						className="hotbar-slot"
						disabled={disabled}
						key={version.id}
						onClick={() => setSelectedVersion(version.id)}
						title={slotLabel(version)}
						type="button"
					>
						<span className="hotbar-key">{index + 1}</span>
						<BlockIcon
							className="size-7"
							kind={blockKind(version)}
						/>
						<span className="hotbar-count">{short(version)}</span>
					</button>
				)
			})}
			<Link
				aria-label={
					hidden > 0
						? `All versions, ${hidden} more`
						: 'Get more versions'
				}
				className="hotbar-slot text-muted-foreground hover:text-foreground"
				search={{ tab: hidden > 0 ? 'installed' : 'more' }}
				title={hidden > 0 ? 'All versions' : 'Get more versions'}
				to="/versions"
			>
				<span className="font-display font-bold text-lg">
					{hidden > 0 ? `+${hidden}` : '+'}
				</span>
			</Link>
		</nav>
	)
}

/** The version Play starts, the button, and a hotbar to switch. */
export function PlayHero() {
	const versions = useVersions()
	const selected = useSelectedVersion()
	const play = usePlay()
	const list = versions.data?.versions ?? []
	const running = versions.data?.running
	const playing = running
		? (list.find((item) => item.id === running.id) ?? null)
		: null
	const shown = playing ?? selected

	if (isTauri() && versions.isPending) {
		return (
			<section className="relative px-8 pt-12 pb-36">
				<Scene kind={null} />
				<Skeleton className="h-14 w-96 bg-white/5" />
				<Skeleton className="mt-8 h-16 w-[640px] max-w-full bg-white/5" />
			</section>
		)
	}

	if (!shown) {
		return (
			<section className="relative flex flex-col items-start gap-4 px-8 pt-12 pb-36">
				<Scene kind={null} />
				<h1 className="font-bold font-display text-[52px] leading-none tracking-[-0.02em]">
					Get Minecraft first
				</h1>
				<p className="max-w-[52ch] text-[15px] text-secondary-foreground leading-relaxed">
					{isTauri()
						? 'Install Minecraft from the Microsoft Store once. Then play it, and any other version, from here.'
						: 'Open the BedrockNexus app to play.'}
				</p>
				{isTauri() ? (
					<Button
						className="mt-2"
						onClick={() =>
							openExternal(
								'ms-windows-store://pdp/?ProductId=9NBLGGH2JHXJ',
							)
						}
						size="xl"
					>
						Open Microsoft Store
					</Button>
				) : null}
			</section>
		)
	}

	const kind = blockKind(shown)
	const sub = subtitle(shown)
	const broken = Boolean(shown.modded?.needsRepair)
	const played = shown.lastPlayedAt
		? ` Played ${formatRelative(shown.lastPlayedAt)}.`
		: ''

	return (
		<section className="relative px-8 pt-12 pb-36">
			<Scene kind={kind} />
			<div className="flex flex-col gap-2 [text-shadow:0_2px_12px_rgb(0_0_0/45%)]">
				<h1 className="font-bold font-display text-[clamp(38px,4.4vw,52px)] leading-none tracking-[-0.02em]">
					{title(shown)}
				</h1>
				{sub ? (
					<p
						className={cn(
							'font-display font-semibold text-2xl leading-tight',
							shown.modded
								? 'text-violet-200'
								: 'text-ember-text',
						)}
					>
						{sub}
					</p>
				) : null}
				<p className="mt-1 max-w-[60ch] text-[15px] text-secondary-foreground">
					{running
						? 'Minecraft is running. Close it to switch versions.'
						: broken
							? 'Its mod loader is missing. Repair it below, then play.'
							: `${facts(shown)}${played}`}
				</p>
			</div>
			<div className="mt-7 flex flex-wrap items-center gap-5">
				<button
					className="ore-primary flex h-[60px] w-[240px] max-[1180px]:w-[184px] items-center justify-center gap-3 font-bold font-display text-[22px] text-primary-foreground tracking-[0.06em] disabled:opacity-60"
					disabled={play.isPending || Boolean(running) || broken}
					onClick={() => play.mutate(shown)}
					type="button"
				>
					<HugeiconsIcon className="size-[22px]" icon={PlayIcon} />
					{running
						? 'PLAYING'
						: play.isPending
							? 'STARTING…'
							: 'PLAY'}
				</button>
				<Hotbar
					disabled={Boolean(running)}
					list={list}
					selected={shown}
				/>
			</div>
		</section>
	)
}

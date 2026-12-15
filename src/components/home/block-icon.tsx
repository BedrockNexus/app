import type { VersionInfo } from '@/lib/versions'

/**
 * Original 8x8 tiles, one per kind of version, drawn like the website's
 * terrain. Each row is eight palette letters.
 */
const TILES = {
	// Grass on dirt: a normal release.
	release: {
		palette: {
			g: '#5c9a37',
			l: '#71b347',
			d: '#4c832d',
			b: '#7a5436',
			m: '#8f6743',
			k: '#5e3f27',
		},
		rows: [
			'glgglldg',
			'gdggdgld',
			'gbddbgbg',
			'bbmbbdbb',
			'bkbbmbbk',
			'mbbkbbmb',
			'bbmbbkbb',
			'kbbbmbbm',
		],
	},
	// Oak planks: another setup of a version.
	setup: {
		palette: { a: '#b8925d', b: '#9c7a4c', c: '#7d5f38', d: '#c9a46b' },
		rows: [
			'adaabaaa',
			'bbbbbbcb',
			'cccccccc',
			'aaabadaa',
			'bcbbbbbb',
			'cccccccc',
			'adaaabaa',
			'bbbbcbbb',
		],
	},
	// Deepslate with a cyan vein: a preview, still being tested.
	preview: {
		palette: {
			s: '#3a404c',
			t: '#2f3440',
			u: '#474e5c',
			c: '#5fd3d3',
			e: '#3aa6b0',
		},
		rows: [
			'ststusts',
			'tsuststs',
			'sstcetus',
			'usceccst',
			'tsseests',
			'stsutsuc',
			'tusstsce',
			'ststsute',
		],
	},
	// Amethyst: a modded version.
	modded: {
		palette: { a: '#8a5cc7', b: '#b38be6', c: '#5e3a91', d: '#d4bff2' },
		rows: [
			'cabbacaa',
			'abdbcaab',
			'acbacbda',
			'caacabbc',
			'abbacaca',
			'bdacabdb',
			'acbcaaba',
			'caabcaac',
		],
	},
} as const

export type BlockKind = keyof typeof TILES

export function blockKind(version: VersionInfo): BlockKind {
	if (version.modded) return 'modded'
	if (version.edition === 'preview') return 'preview'
	return version.setupId ? 'setup' : 'release'
}

export function BlockIcon({
	kind,
	className,
}: {
	kind: BlockKind
	className?: string
}) {
	const { palette, rows } = TILES[kind]
	return (
		<svg
			aria-hidden
			className={className}
			shapeRendering="crispEdges"
			viewBox="0 0 8 8"
		>
			{rows.flatMap((row, y) =>
				[...row.slice(0, 8)].map((key, x) => (
					<rect
						fill={palette[key as keyof typeof palette]}
						height="1"
						// biome-ignore lint/suspicious/noArrayIndexKey: a fixed grid
						key={`${x}-${y}`}
						width="1"
						x={x}
						y={y}
					/>
				)),
			)}
		</svg>
	)
}

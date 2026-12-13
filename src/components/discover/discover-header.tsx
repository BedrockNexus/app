import { Tick02Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { FilterSelect } from '@/components/filter-select'
import { useSelectedVersion } from '@/hooks/use-versions'
import { gameVersionsQuery } from '@/lib/api/queries'
import { cn } from '@/lib/utils'
import { catalogVersion, versionLabel } from '@/lib/versions'

export type DiscoverTab = 'addons' | 'resource-packs' | 'mods' | 'servers'

const INTROS: Record<DiscoverTab, string> = {
	addons: 'Add-ons that change how the game plays, ready for the version you play.',
	'resource-packs':
		'Textures, sounds and interfaces from independent creators.',
	mods: 'LeviLamina mods that change the game itself. They run in a modded version, apart from your worlds.',
	servers: 'Live servers, and the ones your friends are on right now.',
}

const TAB_CLASS =
	'h-9 rounded-md px-3.5 font-semibold text-muted-foreground leading-9 transition-colors hover:text-foreground'

function Tabs({ tab }: { tab: DiscoverTab }) {
	const active = (id: DiscoverTab) =>
		cn(TAB_CLASS, tab === id && 'bg-secondary text-foreground')
	return (
		<nav
			aria-label="What to discover"
			className="flex gap-1 rounded-lg border bg-sidebar p-1"
		>
			<Link
				aria-current={tab === 'addons' ? 'page' : undefined}
				className={active('addons')}
				params={{ section: 'addons' }}
				to="/browse/$section"
			>
				Add-ons
			</Link>
			<Link
				aria-current={tab === 'resource-packs' ? 'page' : undefined}
				className={active('resource-packs')}
				params={{ section: 'resource-packs' }}
				to="/browse/$section"
			>
				Resource packs
			</Link>
			<Link
				aria-current={tab === 'mods' ? 'page' : undefined}
				className={active('mods')}
				to="/mods"
			>
				Mods
			</Link>
			<Link
				aria-current={tab === 'servers' ? 'page' : undefined}
				className={active('servers')}
				to="/servers"
			>
				Servers
			</Link>
		</nav>
	)
}

export function Chip({
	pressed,
	onClick,
	children,
}: {
	pressed: boolean
	onClick: () => void
	children: React.ReactNode
}) {
	return (
		<button
			aria-pressed={pressed}
			className={cn(
				'h-[34px] rounded-md border px-3.5 font-medium text-[13px] transition-colors',
				pressed
					? 'border-primary bg-primary text-primary-foreground'
					: 'border-input bg-card text-secondary-foreground hover:border-muted-foreground',
			)}
			onClick={onClick}
			type="button"
		>
			{children}
		</button>
	)
}

/** Discover's title, tabs and filters, shared by its lists. */
export function DiscoverHeader<Sort extends string>({
	tab,
	categories,
	category,
	onCategory,
	gameVersion = null,
	onGameVersion,
	sort,
	sorts,
	onSort,
}: {
	tab: DiscoverTab
	categories: { slug: string; name: string }[]
	category: string | null
	onCategory: (slug: string | null) => void
	gameVersion?: string | null
	/** Leave out where the list can't be filtered by version. */
	onGameVersion?: (version: string | null) => void
	sort: Sort
	sorts: { value: Sort; label: string }[]
	onSort: (sort: Sort) => void
}) {
	const selected = useSelectedVersion()
	const known = useQuery(gameVersionsQuery)
	const works = selected
		? catalogVersion(
				selected,
				(known.data ?? []).map((item) => item.version),
			)
		: null
	const filtering = works !== null && gameVersion === works

	return (
		<header className="flex flex-col gap-5 px-8 pt-2 pb-5">
			<div className="flex flex-wrap items-end gap-4">
				<div className="flex min-w-80 flex-1 flex-col gap-1.5">
					<h1 className="font-bold font-display text-[34px] leading-none">
						Discover
					</h1>
					<p className="max-w-xl text-muted-foreground">
						{INTROS[tab]}
					</p>
				</div>
				<Tabs tab={tab} />
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<Chip onClick={() => onCategory(null)} pressed={!category}>
					All
				</Chip>
				{categories.slice(0, 6).map((item) => (
					<Chip
						key={item.slug}
						onClick={() =>
							onCategory(
								category === item.slug ? null : item.slug,
							)
						}
						pressed={category === item.slug}
					>
						{item.name}
					</Chip>
				))}
				{categories.length > 6 ? (
					<FilterSelect
						anyLabel="More"
						className="h-[34px] w-36 rounded-md"
						label="More categories"
						onChange={onCategory}
						options={categories.slice(6).map((item) => ({
							value: item.slug,
							label: item.name,
						}))}
						value={
							categories
								.slice(6)
								.some((item) => item.slug === category)
								? category
								: null
						}
					/>
				) : null}
				<span className="flex-1" />
				{selected && works && onGameVersion ? (
					<button
						aria-pressed={filtering}
						className={cn(
							'inline-flex h-[34px] items-center gap-2 rounded-md border px-3 text-[13px] transition-colors',
							filtering
								? 'border-primary/60 bg-primary/10 text-foreground'
								: 'border-input text-muted-foreground hover:text-foreground',
						)}
						onClick={() => onGameVersion(filtering ? null : works)}
						type="button"
					>
						<span
							className={cn(
								'grid size-4 place-items-center rounded-sm border',
								filtering
									? 'border-primary bg-primary text-primary-foreground'
									: 'border-muted-foreground',
							)}
						>
							{filtering ? (
								<HugeiconsIcon
									className="size-3"
									icon={Tick02Icon}
									strokeWidth={3}
								/>
							) : null}
						</span>
						Works with {versionLabel(selected)}
					</button>
				) : null}
				<FilterSelect
					className="h-[34px] w-44"
					label="Sort"
					onChange={(value) =>
						onSort((value ?? sorts[0]?.value) as Sort)
					}
					options={sorts}
					value={sort}
				/>
			</div>
		</header>
	)
}

import { useQuery } from '@tanstack/react-query'
import { installedQueryKey } from '@/hooks/use-install'
import { useVersions } from '@/hooks/use-versions'
import {
	api,
	type ContentSection,
	type Schemas,
	unwrap,
} from '@/lib/api/client'
import {
	type ContentPlace,
	type InstalledPack,
	type InstallSource,
	isTauri,
	listInstalledEverywhere,
} from '@/lib/native'
import { EDITION_LABELS, type VersionInfo, versionLabel } from '@/lib/versions'

export type PackLookup = Schemas['PackLookup']

/**
 * Which listing each pack added from a file came from, via POST
 * /v1/packs/lookup. When BedrockNexus has a release holding that exact pack
 * version, the pack gets that release as its source, so updates work for it
 * like for packs installed here.
 */
export function usePackLookup(packs: InstalledPack[] | undefined) {
	const seen = new Set<string>()
	const wanted: { uuid: string; version: string }[] = []
	for (const pack of packs ?? []) {
		const key = `${pack.uuid.toLowerCase()}@${pack.version}`
		// A creator's linked folder is theirs to change, not ours to update.
		if (pack.source || pack.linked || seen.has(key)) continue
		seen.add(key)
		wanted.push({ uuid: pack.uuid, version: pack.version })
	}
	const query = wanted.slice(0, 100)
	const lookup = useQuery({
		queryKey: ['pack-lookup', query],
		enabled: query.length > 0,
		staleTime: 10 * 60 * 1000,
		queryFn: async () => {
			const data = unwrap(
				await api.POST('/v1/packs/lookup', {
					body: {
						uuids: query.map((pack) => pack.uuid),
						versions: query.map((pack) => pack.version || null),
					},
				}),
			).data
			// In request order; keep the uuid as the manifest spells it.
			return data.map((item, index) => ({ ...item, ...query[index] }))
		},
	})
	const listingFor = (pack: InstalledPack) =>
		lookup.data?.find(
			(item) =>
				item.found &&
				item.uuid === pack.uuid &&
				item.version === pack.version,
		) ?? null
	const resolved = packs?.map((pack): InstalledPack => {
		if (pack.source || pack.linked) return pack
		const item = listingFor(pack)
		return item?.section && item.id && item.releaseVersion
			? {
					...pack,
					source: {
						section: item.section,
						id: item.id,
						version: item.releaseVersion,
						installedAt: '',
					},
				}
			: pack
	})
	return {
		packs: resolved,
		listingFor,
		isPending: query.length > 0 && lookup.isPending,
		error: lookup.error,
	}
}

/** Latest releases for listings, via POST /v1/updates. */
export function useLatestReleases(
	items: { section: ContentSection; id: string; version?: string }[],
) {
	const query = items.slice(0, 100)
	return useQuery({
		queryKey: ['updates', query],
		enabled: query.length > 0,
		queryFn: async () =>
			unwrap(await api.POST('/v1/updates', { body: { items: query } }))
				.data,
	})
}

export type UpdateRelease = NonNullable<Schemas['Update']['release']>

export interface PlaceInfo extends ContentPlace {
	/** What to install into: any version or setup that plays here. */
	target: string | null
	title: string
	/** The versions sharing these worlds, when more than one does. */
	detail: string | null
}

export interface PackUpdate {
	place: PlaceInfo
	pack: InstalledPack & { source: InstallSource }
	release: UpdateRelease & { downloadUrl: string }
}

/** "Release 1.26.70", "Release 1.26.70 · Survival", or the main worlds. */
export function describePlace(
	place: ContentPlace,
	versions: VersionInfo[],
): PlaceInfo {
	const members = place.ids
		.map((id) => versions.find((version) => version.id === id))
		.filter((version): version is VersionInfo => Boolean(version))
	const first = members[0]
	const shared = first && !first.setupId && !first.ownData
	return {
		...place,
		target: place.ids[0] ?? null,
		title: !first
			? 'Minecraft'
			: shared
				? `${EDITION_LABELS[first.edition]} · main worlds`
				: versionLabel(first),
		detail:
			members.length > 1 || shared
				? `Used by ${members
						.map((version) =>
							version.source === 'store'
								? `Microsoft Store ${version.version}`
								: versionLabel(version),
						)
						.join(', ')}`
				: null,
	}
}

/** Every pack with a newer release on BedrockNexus, in every place worlds
 * live. */
export function usePackUpdates() {
	const versions = useVersions()
	const places = useQuery({
		queryKey: [...installedQueryKey, 'everywhere'],
		queryFn: listInstalledEverywhere,
		enabled: isTauri(),
		staleTime: 10_000,
	})
	const lookup = usePackLookup(places.data?.flatMap((place) => place.packs))
	// Packs added from a file count once BedrockNexus knows their release.
	const resolved = places.data?.map((place) => ({
		...place,
		packs: place.packs.map(
			(pack) =>
				lookup.packs?.find(
					(item) => item.path === pack.path && item.source,
				) ?? pack,
		),
	}))
	const seen = new Set<string>()
	const sources: { section: ContentSection; id: string }[] = []
	for (const place of resolved ?? []) {
		for (const pack of place.packs) {
			if (!pack.source || seen.has(pack.source.id)) continue
			seen.add(pack.source.id)
			sources.push({ section: pack.source.section, id: pack.source.id })
		}
	}
	const latest = useLatestReleases(sources)
	const described = (resolved ?? []).map((place) =>
		describePlace(place, versions.data?.versions ?? []),
	)
	const updates: PackUpdate[] = described.flatMap((place) =>
		place.packs.flatMap((pack) => {
			const source = pack.source
			const release = source
				? latest.data?.find((item) => item.id === source.id)?.release
				: null
			return source &&
				release?.downloadUrl &&
				release.version !== source.version
				? [
						{
							place,
							pack: { ...pack, source },
							release: {
								...release,
								downloadUrl: release.downloadUrl,
							},
						},
					]
				: []
		}),
	)
	return {
		places: described,
		updates,
		isPending:
			places.isPending ||
			lookup.isPending ||
			(sources.length > 0 && latest.isPending),
		error: places.error ?? lookup.error ?? latest.error,
	}
}

import { Folder01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useQuery } from '@tanstack/react-query'
import { getVersion } from '@tauri-apps/api/app'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { findMinecraft, isTauri, revealPath } from '@/lib/native'

const EDITION_LABELS = {
	gdk: 'Minecraft for Windows',
	uwp: 'Minecraft for Windows (old Microsoft Store build)',
	custom: 'Custom folder',
} as const

export function SettingsPage() {
	const minecraft = useQuery({
		queryKey: ['minecraft-locations'],
		queryFn: findMinecraft,
		enabled: isTauri(),
	})
	const version = useQuery({
		queryKey: ['app-version'],
		queryFn: getVersion,
		enabled: isTauri(),
	})

	return (
		<div>
			<PageHeader title="Settings" />
			<div className="flex max-w-3xl flex-col gap-8 px-8 py-6">
				<section className="flex flex-col gap-3">
					<div>
						<h2 className="font-semibold text-lg">Minecraft</h2>
						<p className="text-muted-foreground text-sm">
							Packs are installed into the first folder found.
						</p>
					</div>
					{!isTauri() ? (
						<p className="text-muted-foreground text-sm">
							Only the desktop app can find Minecraft.
						</p>
					) : minecraft.isPending ? (
						<Skeleton className="h-16" />
					) : minecraft.isError ? (
						<p className="text-destructive text-sm">
							{String(minecraft.error)}
						</p>
					) : minecraft.data.length === 0 ? (
						<p className="text-muted-foreground text-sm">
							Minecraft Bedrock wasn't found on this PC. Open the
							game once, then come back.
						</p>
					) : (
						minecraft.data.map((location, index) => (
							<div
								className="flex items-center gap-4 rounded-lg border bg-card px-4 py-3"
								key={location.comMojang}
							>
								<div className="flex min-w-0 flex-1 flex-col gap-0.5">
									<span className="font-medium">
										{EDITION_LABELS[location.edition]}
										{index === 0 ? ' · in use' : ''}
									</span>
									<span
										className="truncate font-mono text-muted-foreground text-xs"
										data-selectable
									>
										{location.comMojang}
									</span>
								</div>
								<Button
									onClick={() =>
										revealPath(location.comMojang)
									}
									variant="outline"
								>
									<HugeiconsIcon icon={Folder01Icon} />
									Open
								</Button>
							</div>
						))
					)}
				</section>

				<section className="flex flex-col gap-1">
					<h2 className="font-semibold text-lg">About</h2>
					<p className="text-muted-foreground text-sm">
						BedrockNexus {version.data ? `v${version.data}` : ''}
					</p>
				</section>
			</div>
		</div>
	)
}

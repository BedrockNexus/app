import { useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@/components/ui/dialog'
import { usePlay, useVersions } from '@/hooks/use-versions'
import { type GameCrash, isModded, onGameCrashed } from '@/lib/modded'
import { isTauri } from '@/lib/native'
import { versionLabel } from '@/lib/versions'

/** Says the game crashed, and offers a way back in without mods. */
export function CrashDialogHost() {
	const [crash, setCrash] = useState<GameCrash | null>(null)
	const versions = useVersions()
	const navigate = useNavigate()
	const play = usePlay()
	useEffect(() => {
		if (!isTauri()) return
		const stop = onGameCrashed(setCrash)
		return () => {
			stop.then((unlisten) => unlisten())
		}
	}, [])
	const version = versions.data?.versions.find(
		(item) => item.id === crash?.id,
	)
	if (!crash || !version) return null
	const modded = isModded(version) && version.modded.mods > 0
	const close = () => setCrash(null)
	const show = (tab: 'mods' | 'logs') => {
		close()
		navigate({
			to: '/versions/$id',
			params: { id: version.id },
			search: { tab },
		})
	}
	const early = crash.seconds < 90
	return (
		<Dialog onOpenChange={(open) => !open && close()} open>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{versionLabel(version)} crashed</DialogTitle>
					<DialogDescription>
						{early
							? 'Minecraft closed by itself soon after it started.'
							: 'Minecraft closed by itself.'}{' '}
						{!modded
							? 'Its logs may say why. If it keeps happening, check the packs you added last.'
							: crash.safeMode
								? 'No mods were on, so they’re not the cause this time.'
								: crash.suspects.length
									? `Its crash report mentions ${crash.suspects.join(', ')}, which ${crash.suspects.length === 1 ? 'is' : 'are'} worth turning off first.`
									: 'Try it without mods to see if one of them is the cause.'}
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button onClick={close} variant="ghost">
						Close
					</Button>
					{modded && !crash.safeMode ? (
						<>
							<Button
								onClick={() => show('mods')}
								variant="outline"
							>
								Look at its mods
							</Button>
							<Button
								onClick={() => {
									close()
									play.mutate({ ...version, safeMode: true })
								}}
							>
								Play without mods
							</Button>
						</>
					) : (
						<Button onClick={() => show('logs')} variant="outline">
							Open its logs
						</Button>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	)
}

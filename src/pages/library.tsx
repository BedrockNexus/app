import { Bookmark02Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from '@/components/ui/empty'

// Sign-in and Library sync need the signed-in API (hub + api), built next.
export function LibraryPage() {
	return (
		<div>
			<PageHeader
				description="Everything you saved on BedrockNexus, ready to install."
				title="Library"
			/>
			<div className="px-8 py-10">
				<Empty>
					<EmptyHeader>
						<EmptyMedia variant="icon">
							<HugeiconsIcon icon={Bookmark02Icon} />
						</EmptyMedia>
						<EmptyTitle>Sign in to see your Library</EmptyTitle>
						<EmptyDescription>
							Signing in with your BedrockNexus account is coming
							soon.
						</EmptyDescription>
					</EmptyHeader>
					<Button disabled>Sign in</Button>
				</Empty>
			</div>
		</div>
	)
}

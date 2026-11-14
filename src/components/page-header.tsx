import type { ReactNode } from 'react'

export function PageHeader({
	title,
	description,
	children,
}: {
	title: string
	description?: string
	children?: ReactNode
}) {
	return (
		<header className="flex flex-col gap-4 border-b px-8 pt-8 pb-6">
			<div className="flex flex-col gap-1">
				<h1 className="font-bold text-3xl leading-tight">{title}</h1>
				{description ? (
					<p className="text-muted-foreground">{description}</p>
				) : null}
			</div>
			{children}
		</header>
	)
}

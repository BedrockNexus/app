import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@/components/ui/select'

/**
 * A labelled Select over a fixed list. `null` stands for "any", so pass an
 * `anyLabel` to offer it.
 */
export function FilterSelect<T extends string>({
	label,
	value,
	options,
	onChange,
	anyLabel,
	className,
}: {
	label: string
	value: T | null
	options: { value: T; label: string }[]
	onChange: (value: T | null) => void
	anyLabel?: string
	className?: string
}) {
	const items = [
		...(anyLabel ? [{ value: null, label: anyLabel }] : []),
		...options,
	]
	return (
		<Select
			items={items}
			onValueChange={(next) => onChange((next as T | null) ?? null)}
			value={value}
		>
			<SelectTrigger aria-label={label} className={className}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{items.map((item) => (
					<SelectItem key={item.value ?? 'any'} value={item.value}>
						{item.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	)
}

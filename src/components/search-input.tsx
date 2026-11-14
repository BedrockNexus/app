import { Search01Icon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useEffect, useState } from 'react'
import {
	InputGroup,
	InputGroupAddon,
	InputGroupInput,
} from '@/components/ui/input-group'

/** Search box that reports its value after typing pauses. */
export function SearchInput({
	value,
	onChange,
	placeholder,
}: {
	value: string
	onChange: (value: string) => void
	placeholder: string
}) {
	const [draft, setDraft] = useState(value)

	useEffect(() => setDraft(value), [value])

	useEffect(() => {
		if (draft === value) {
			return
		}
		const timer = setTimeout(() => onChange(draft.trim()), 300)
		return () => clearTimeout(timer)
	}, [draft, value, onChange])

	return (
		<InputGroup className="h-10 max-w-md">
			<InputGroupAddon>
				<HugeiconsIcon icon={Search01Icon} />
			</InputGroupAddon>
			<InputGroupInput
				aria-label={placeholder}
				onChange={(event) => setDraft(event.target.value)}
				placeholder={placeholder}
				type="search"
				value={draft}
			/>
		</InputGroup>
	)
}

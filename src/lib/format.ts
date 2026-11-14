const compact = new Intl.NumberFormat('en', {
	notation: 'compact',
	maximumFractionDigits: 1,
})

export function formatCount(value: number) {
	return compact.format(value)
}

export function formatBytes(bytes: number | null | undefined) {
	if (!bytes) {
		return null
	}
	const units = ['B', 'KB', 'MB', 'GB']
	let value = bytes
	let unit = 0
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024
		unit++
	}
	return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
	['year', 365 * 24 * 3600],
	['month', 30 * 24 * 3600],
	['week', 7 * 24 * 3600],
	['day', 24 * 3600],
	['hour', 3600],
	['minute', 60],
]

export function formatRelative(iso: string | null | undefined) {
	if (!iso) {
		return null
	}
	const seconds = (new Date(iso).getTime() - Date.now()) / 1000
	for (const [unit, size] of STEPS) {
		if (Math.abs(seconds) >= size) {
			return relative.format(Math.round(seconds / size), unit)
		}
	}
	return 'just now'
}

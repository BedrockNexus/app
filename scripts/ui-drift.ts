// Compares the shadcn components this app shares with the website.
// Run `bun run ui:drift` with the hub repository next to this one, or pass
// its path. Whitespace doesn't count: the two repositories format differently.
import { join } from 'node:path'
import { Glob } from 'bun'

/** Different on purpose: the app's own sheet sides and toast styling. */
const OWN = new Set(['sheet.tsx', 'sonner.tsx'])

const here = join(import.meta.dir, '../src/components/ui')
const hub = join(
	process.argv[2] ?? join(import.meta.dir, '../../hub'),
	'components/ui',
)
const squash = (text: string) => text.replace(/\s+/g, '')

const changed: string[] = []
const missing: string[] = []
let same = 0
for (const name of [...new Glob('*.tsx').scanSync(here)].sort()) {
	if (OWN.has(name)) continue
	const theirs = Bun.file(join(hub, name))
	if (!(await theirs.exists())) {
		missing.push(name)
		continue
	}
	const ours = await Bun.file(join(here, name)).text()
	if (squash(ours) === squash(await theirs.text())) same++
	else changed.push(name)
}

console.log(`${same} components match the website.`)
if (missing.length) console.log(`Not on the website: ${missing.join(', ')}`)
if (changed.length) console.log(`Different: ${changed.join(', ')}`)
process.exit(changed.length || missing.length ? 1 : 0)

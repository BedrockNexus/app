import ReactMarkdown from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import { openExternal } from '@/lib/open'

/**
 * Creator-written Markdown. Older descriptions are HTML, so inline HTML is
 * allowed and then sanitized with GitHub's allow-list, as on the website.
 * Links open in the browser, never inside the app.
 */
export function Markdown({ children }: { children: string }) {
	return (
		<div
			className="flex flex-col gap-3 text-[15px] leading-relaxed [&_a]:text-primary [&_a]:underline-offset-2 hover:[&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded-sm [&_code]:bg-secondary [&_code]:px-1 [&_code]:font-mono [&_code]:text-[13px] [&_h1]:font-bold [&_h1]:text-2xl [&_h2]:pt-2 [&_h2]:font-bold [&_h2]:text-xl [&_h3]:font-semibold [&_h3]:text-lg [&_img]:max-w-full [&_img]:rounded-md [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-surface-sunken [&_pre]:p-3 [&_ul]:list-disc [&_ul]:pl-6"
			data-selectable
		>
			<ReactMarkdown
				components={{
					a: ({ href, children: label }) => (
						<a
							href={href}
							onClick={(event) => {
								event.preventDefault()
								if (href) {
									openExternal(href)
								}
							}}
						>
							{label}
						</a>
					),
				}}
				rehypePlugins={[rehypeRaw, rehypeSanitize]}
				remarkPlugins={[remarkGfm]}
			>
				{children}
			</ReactMarkdown>
		</div>
	)
}

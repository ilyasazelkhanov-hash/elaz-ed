import { lazy, Suspense, type ReactNode } from 'react'

// Разбор Markdown — самый тяжёлый кусок бандла, поэтому он грузится отдельно и заранее, пока человек на главной.
const load = () => import('./MarkdownImpl')
const Impl = lazy(load)

export const preloadMarkdown = () => void load()

/** children появляются только вместе с готовым текстом: пока грузится разбор Markdown, их нет на странице. */
export function Markdown({ children, ...props }: { text: string; className?: string; children?: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="space-y-3">
          {[92, 100, 78].map((w) => (
            <div key={w} className="skeleton h-4 rounded-full" style={{ width: `${w}%` }} />
          ))}
        </div>
      }
    >
      <Impl {...props} />
      {children}
    </Suspense>
  )
}

import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Logo } from '@/components/ui'

// The site's top bar, shared by the sign-in page and the app so they look the same.
export function SiteHeader({ before, children }: { before?: ReactNode; children?: ReactNode }) {
  return (
    <header className="sticky top-0 z-30 h-16 border-b-2 border-volt-500 bg-ink-950 text-white">
      <div className="flex h-full items-center gap-3 px-3 sm:px-5">
        {before}
        <Link to="/" className="flex min-w-0 items-center gap-3 lg:w-[232px]">
          <Logo size={40} className="ring-2 ring-white/20" />
          <div className="min-w-0">
            <div className="font-display text-base font-extrabold leading-tight tracking-tight">SBPDCL</div>
            <div className="truncate text-[11px] font-medium text-volt-400">Project Monitoring System</div>
          </div>
        </Link>
        <div className="hidden h-8 w-px bg-white/15 xl:block" />
        <div className="hidden text-xs leading-tight text-ink-300 xl:block">South Bihar Power Distribution<br />Company Ltd.</div>
        {children}
      </div>
    </header>
  )
}

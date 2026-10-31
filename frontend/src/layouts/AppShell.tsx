import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import {
  Banknote, BarChart3, Building2, Receipt, CheckCheck, ChevronDown, ClipboardCheck, FileBarChart, FolderKanban, Landmark, LayoutDashboard, ListChecks, LogOut, Map, Menu, Search, ShieldCheck, Upload, X, Zap,
} from 'lucide-react'
import { useAuth, useUser } from '@/lib/auth'
import { Logo } from '@/components/ui'
import { api } from '@/lib/api'
import type { BillStatus, Role, SubmissionStatus } from '@/lib/types'

type Counts = { sub: Record<SubmissionStatus, number>; bill: Record<BillStatus, number> }
const NAV: { to: string; label: string; icon: typeof Zap; roles?: Role[]; badge?: (c: Counts) => number }[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
  { to: '/submit', label: 'Submit Progress', icon: Upload, roles: ['AGENCY'] },
  { to: '/submissions', label: 'My Submissions', icon: BarChart3, roles: ['AGENCY'], badge: (c) => c.sub.RETURNED },
  { to: '/bills', label: 'Bills', icon: Receipt, roles: ['AGENCY'], badge: (c) => c.bill.RETURNED },
  { to: '/review', label: 'Progress Review', icon: ClipboardCheck, roles: ['ENGINEER'], badge: (c) => c.sub.SUBMITTED },
  { to: '/bill-review', label: 'Bill Review', icon: Receipt, roles: ['ENGINEER'], badge: (c) => c.bill.SUBMITTED },
  { to: '/progress-approvals', label: 'Progress Approvals', icon: ClipboardCheck, roles: ['OFFICER'], badge: (c) => c.sub.VERIFIED },
  { to: '/bill-approvals', label: 'Bill Approvals', icon: CheckCheck, roles: ['OFFICER'], badge: (c) => c.bill.VERIFIED },
  { to: '/disbursements', label: 'Disbursements', icon: Banknote, roles: ['ADMIN'], badge: (c) => c.bill.APPROVED },
  { to: '/map', label: 'Site Map', icon: Map, roles: ['ENGINEER', 'OFFICER', 'ADMIN'] },
  { to: '/reports', label: 'Reports', icon: FileBarChart, roles: ['OFFICER', 'ADMIN'] },
  { to: '/schemes', label: 'Schemes', icon: Landmark, roles: ['ADMIN'] },
  { to: '/templates', label: 'Milestone Templates', icon: ListChecks, roles: ['ADMIN'] },
  { to: '/agencies', label: 'Agencies', icon: Building2, roles: ['ADMIN'] },
  { to: '/admin', label: 'Users & Audit', icon: ShieldCheck, roles: ['ADMIN'] },
]

export const ROLE_LABEL: Record<Role, string> = { AGENCY: 'Executing Agency', ENGINEER: 'SBPDCL Engineer', OFFICER: 'Approving Officer', ADMIN: 'Administrator' }

export default function AppShell() {
  const user = useUser()
  const { signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const [menu, setMenu] = useState(false)
  const [counts, setCounts] = useState<Counts | null>(null)
  const nav = useNavigate()
  const loc = useLocation()

  // Refresh badge counts on navigation (cheap aggregate query).
  useEffect(() => {
    Promise.all([api.submissionCounts(), api.billCounts()]).then(([sub, bill]) => setCounts({ sub, bill })).catch(() => {})
  }, [loc.pathname])

  const items = NAV.filter((n) => !n.roles || n.roles.includes(user.role))
  const scope = user.agencyName ?? user.officeName ?? 'All circles (HQ)'

  // The brand lives in the header; the mobile drawer repeats it because it covers the header.
  const sidebar = (withBrand: boolean) => (
    <div className="flex h-full flex-col bg-ink-950 text-ink-200">
      {withBrand && (
        <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
          <Logo size={40} className="ring-2 ring-white/15" />
          <div>
            <div className="font-display text-[15px] font-extrabold leading-tight text-white">SBPDCL</div>
            <div className="text-[11px] text-volt-400">Project Monitoring System</div>
          </div>
        </div>
      )}
      <nav className="mt-2 flex-1 space-y-0.5 overflow-y-auto px-3">
        <div className="px-3 pb-2 pt-3 text-[10px] font-semibold uppercase tracking-widest text-ink-500">Workspace</div>
        {items.map(({ to, label, icon: Icon, badge }) => {
          const n = counts && badge ? badge(counts) : 0
          return (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                clsx(
                  'group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition',
                  isActive ? 'bg-white/10 text-white shadow-[inset_2px_0_0_#f59e0b]' : 'text-ink-300 hover:bg-white/5 hover:text-white',
                )
              }
            >
              <Icon size={18} className="shrink-0" />
              <span className="flex-1">{label}</span>
              {n > 0 && <span className="rounded-full bg-volt-500 px-2 py-0.5 text-[10px] font-bold text-ink-950">{n}</span>}
            </NavLink>
          )
        })}
      </nav>
      <div className="m-3 rounded-2xl border border-white/10 bg-gradient-to-br from-white/[.06] to-transparent p-4">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-volt-400">{ROLE_LABEL[user.role]}</div>
        <div className="mt-1 text-xs text-ink-300">{scope}</div>
        <div className="mt-1 font-mono text-[11px] text-ink-500">{user.loginId}</div>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen bg-ink-50">
      <header className="sticky top-0 z-30 h-16 border-b-2 border-volt-500 bg-ink-950 text-white">
        <div className="flex h-full items-center gap-3 px-3 sm:px-5">
          <button className="rounded-lg p-2 text-ink-200 hover:bg-white/10 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={22} /></button>
          <Link to="/" className="flex min-w-0 items-center gap-3 lg:w-[232px]">
            <Logo size={40} className="ring-2 ring-white/20" />
            <div className="min-w-0">
              <div className="font-display text-base font-extrabold leading-tight tracking-tight">SBPDCL</div>
              <div className="truncate text-[11px] font-medium text-volt-400">Project Monitoring System</div>
            </div>
          </Link>
          <div className="hidden h-8 w-px bg-white/15 xl:block" />
          <div className="hidden text-xs leading-tight text-ink-300 xl:block">South Bihar Power Distribution<br />Company Ltd.</div>
          <form
            className="relative ml-auto hidden w-full max-w-sm md:block"
            onSubmit={(e) => {
              e.preventDefault()
              const q = new FormData(e.currentTarget).get('q')
              nav(`/projects?q=${encodeURIComponent(String(q ?? ''))}`)
            }}
          >
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
            <input name="q" placeholder="Search projects, codes, agencies…" className="w-full rounded-xl border border-white/10 bg-white/[.07] py-2 pl-9 pr-3 text-sm text-white placeholder:text-ink-400 focus:border-volt-500 focus:bg-white/10 focus:outline-none" />
          </form>
          <div className="relative ml-auto md:ml-0">
            <button onClick={() => setMenu((v) => !v)} aria-expanded={menu} aria-label="Account" className="flex items-center gap-2.5 rounded-xl py-1.5 pl-1.5 pr-2 hover:bg-white/10">
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-gradient-to-br from-volt-400 to-volt-600 text-sm font-bold text-ink-950">
                {user.name.split(' ').map((p) => p[0]).join('').slice(0, 2)}
              </div>
              <div className="hidden text-left sm:block">
                <div className="max-w-[180px] truncate text-sm font-semibold leading-tight">{user.name}</div>
                <div className="max-w-[180px] truncate text-[11px] text-ink-400">{user.designation}</div>
              </div>
              <ChevronDown size={14} className="hidden text-ink-400 sm:block" />
            </button>
            {menu && (
              <div className="absolute right-0 mt-2 w-64 animate-rise rounded-xl border border-ink-100 bg-white p-1.5 text-ink-900 shadow-xl">
                <div className="px-3 py-2 text-xs text-ink-400">
                  <div className="text-sm font-semibold text-ink-900">{user.name}</div>
                  <div className="text-ink-500">{user.designation}</div>
                  <div className="mt-1.5"><span className="font-mono font-semibold text-ink-700">{user.loginId}</span> · {ROLE_LABEL[user.role]}</div>
                  <div className="text-ink-500">{scope}</div>
                </div>
                <button onClick={async () => { await signOut(); nav('/login') }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50">
                  <LogOut size={15} /> Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <aside className="fixed bottom-0 left-0 top-16 z-20 hidden w-64 lg:block">{sidebar(false)}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-ink-950/60 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] animate-rise">{sidebar(true)}</aside>
          <button className="absolute right-4 top-4 rounded-full bg-white p-2" onClick={() => setOpen(false)} aria-label="Close menu"><X size={18} /></button>
        </div>
      )}

      <div className="flex min-h-[calc(100vh-4rem)] min-w-0 flex-col lg:pl-64">
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </main>
        <footer className="border-t border-ink-100 px-6 py-4 text-center text-xs text-ink-400">
          © {new Date().getFullYear()} South Bihar Power Distribution Company Ltd · Authorised use only · All actions are logged
        </footer>
      </div>
    </div>
  )
}

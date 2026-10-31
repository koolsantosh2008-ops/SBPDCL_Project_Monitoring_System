import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { ArrowDownUp, FileSpreadsheet, LayoutGrid, List, MapPin, Plus, Search, SlidersHorizontal, X } from 'lucide-react'
import { useUser } from '@/lib/auth'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { PROJECT_STATUS } from '@/lib/theme'
import type { ProjectStatus } from '@/lib/types'
import { cr, date } from '@/lib/format'
import { Button, Card, Empty, ErrorState, Loading, PageHeader, Progress, StatusBadge, inputCls } from '@/components/ui'

const STATUSES: ProjectStatus[] = ['ON_TRACK', 'AT_RISK', 'DELAYED', 'COMPLETED', 'NOT_STARTED']

export default function Projects() {
  // Filters live in the URL so views are shareable and survive reloads.
  const user = useUser()
  const [params, setParams] = useSearchParams()
  const get = (k: string) => params.get(k) ?? ''
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params)
    v ? next.set(k, v) : next.delete(k)
    setParams(next, { replace: true })
  }
  const [q, setQ] = useState(get('q'))
  const [view, setView] = useState<'table' | 'grid'>('table')

  useEffect(() => {
    const t = setTimeout(() => q !== get('q') && set('q', q), 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const { data: circles } = useApi(api.offices)
  const { data: schemes } = useApi(api.schemes)
  const filters = { q: get('q'), circleId: get('circleId'), schemeId: get('schemeId'), status: get('status'), sort: get('sort') || 'gap' }
  const { data, error, loading, reload } = useApi(
    () => api.projects({ ...filters, circleId: +filters.circleId || undefined, schemeId: +filters.schemeId || undefined, pageSize: 500 }),
    [params.toString()],
  )

  const active = ['circleId', 'schemeId', 'status', 'q'].filter((k) => params.get(k)).length

  return (
    <div>
      <PageHeader
        eyebrow="Capital works"
        title="Projects"
        subtitle={data ? `${data.total} project${data.total !== 1 ? 's' : ''} · ${cr(+data.sanctionedCr.toFixed(1))} sanctioned` : ' '}
        actions={user.role === 'ADMIN' && (
          <>
            <Link to="/projects/import"><Button variant="secondary"><FileSpreadsheet size={16} /> Import from Excel</Button></Link>
            <Link to="/projects/new"><Button><Plus size={16} /> New project</Button></Link>
          </>
        )}
      />

      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {(['', ...STATUSES] as (ProjectStatus | '')[]).map((s) => (
          <button key={s || 'all'} onClick={() => set('status', s)} className={clsx('flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition', filters.status === s ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-200 bg-white text-ink-600 hover:border-ink-300')}>
            {s && <span className="h-2 w-2 rounded-full" style={{ background: PROJECT_STATUS[s].color }} />}
            {s ? PROJECT_STATUS[s].label : 'All'}
          </button>
        ))}
      </div>

      <Card className="mb-5 p-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, code, village, division or agency" className={clsx(inputCls, '!pl-10')} />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <select value={filters.schemeId} onChange={(e) => set('schemeId', e.target.value)} className={clsx(inputCls, 'sm:w-40')}>
              <option value="">All schemes</option>
              {schemes?.map((s) => <option key={s.id} value={s.id}>{s.shortName}</option>)}
            </select>
            <select value={filters.circleId} onChange={(e) => set('circleId', e.target.value)} className={clsx(inputCls, 'sm:w-40')}>
              <option value="">All circles</option>
              {circles?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <div className="relative">
              <ArrowDownUp size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
              <select value={filters.sort} onChange={(e) => set('sort', e.target.value)} className={clsx(inputCls, '!pl-8 sm:w-44')}>
                <option value="gap">Most behind plan</option>
                <option value="physical">Highest progress</option>
                <option value="sanctioned">Largest outlay</option>
                <option value="target">Target date</option>
                <option value="updated">Recently updated</option>
                <option value="name">Name</option>
              </select>
            </div>
            <div className="flex rounded-xl border border-ink-200 p-1">
              {(['table', 'grid'] as const).map((v) => (
                <button key={v} onClick={() => setView(v)} className={clsx('flex-1 rounded-lg px-2.5 py-1.5', view === v ? 'bg-ink-900 text-white' : 'text-ink-400')} aria-label={v}>
                  {v === 'table' ? <List size={16} /> : <LayoutGrid size={16} />}
                </button>
              ))}
            </div>
          </div>
        </div>
        {active > 0 && (
          <div className="mt-3 flex items-center gap-2 text-xs text-ink-500">
            <SlidersHorizontal size={13} /> {active} filter{active > 1 && 's'} applied
            <button onClick={() => { setQ(''); setParams({}, { replace: true }) }} className="flex items-center gap-1 font-semibold text-grid-600"><X size={12} /> Clear</button>
          </div>
        )}
      </Card>

      {error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loading />
      ) : !data || data.items.length === 0 ? (
        <Card><Empty title="No projects match" hint="Try removing a filter or searching a different term." icon={<Search size={22} />} /></Card>
      ) : view === 'table' ? (
        <Card className={clsx('overflow-hidden transition', loading && 'opacity-60')}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead className="bg-ink-50/70">
                <tr className="text-left text-xs uppercase tracking-wide text-ink-400">
                  {['Project', 'Scheme', 'Agency / division', 'Awarded · paid', 'Progress vs plan', 'Target', 'Status'].map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p.id} className="border-t border-ink-50 transition hover:bg-volt-50/40">
                    <td className="max-w-[300px] px-4 py-3.5">
                      <Link to={`/projects/${p.id}`} className="font-semibold text-ink-900 hover:text-grid-600">{p.name}</Link>
                      <div className="mt-0.5 text-xs text-ink-400">{p.code} · {p.siteCount} site{p.siteCount !== 1 && 's'}{p.district && ` · ${p.district}`}</div>
                    </td>
                    <td className="px-4 py-3.5"><span className="rounded-md bg-ink-50 px-2 py-0.5 text-xs font-semibold text-ink-700 ring-1 ring-inset ring-ink-100" title={p.schemeName}>{p.scheme}</span></td>
                    <td className="px-4 py-3.5 text-ink-600">{p.agencyName}<div className="text-xs text-ink-400">{p.circle} · {p.division}</div></td>
                    <td className="px-4 py-3.5 tabular-nums"><div className="font-semibold text-ink-800">{cr(+p.awardedCr.toFixed(2))}</div><div className="text-xs text-ink-400">{Math.round((p.spentCr / p.awardedCr) * 100)}% paid</div></td>
                    <td className="w-52 px-4 py-3.5">
                      <div className="mb-1 flex justify-between text-xs"><span className="font-semibold text-ink-800">{p.physical}%</span><span className="text-ink-400">plan {p.planned}%</span></div>
                      <Progress value={p.physical} planned={p.planned} size="sm" />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-ink-600">{date(p.targetDate)}</td>
                    <td className="px-4 py-3.5"><StatusBadge status={p.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.items.map((p) => (
            <Link key={p.id} to={`/projects/${p.id}`} className="group rounded-2xl border border-ink-100 bg-white p-5 shadow-card transition hover:-translate-y-0.5 hover:shadow-xl">
              <div className="flex items-start justify-between gap-3">
                <div className="text-xs font-medium text-ink-400">{p.code} · <span className="font-semibold text-ink-600">{p.scheme}</span></div>
                <StatusBadge status={p.status} />
              </div>
              <div className="mt-2 font-display text-[17px] font-bold leading-snug text-ink-900 group-hover:text-grid-700">{p.name}</div>
              <div className="mt-1 flex items-center gap-1 text-xs text-ink-400"><MapPin size={12} /> {p.division} division · {p.siteCount} site{p.siteCount !== 1 && 's'}</div>
              <div className="mt-5 flex items-end justify-between">
                <div><div className="text-xs text-ink-400">Physical</div><div className="font-display text-2xl font-extrabold text-ink-900">{p.physical}%</div></div>
                <div className="text-right"><div className="text-xs text-ink-400">Awarded · paid</div><div className="font-semibold text-ink-800">{cr(+p.awardedCr.toFixed(2))} · {Math.round((p.spentCr / p.awardedCr) * 100)}%</div></div>
              </div>
              <div className="mt-3"><Progress value={p.physical} planned={p.planned} /></div>
              <div className="mt-4 flex items-center justify-between border-t border-ink-50 pt-3 text-xs text-ink-400">
                <span className="truncate">{p.agencyName}</span>
                <span>Due {date(p.targetDate)}</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

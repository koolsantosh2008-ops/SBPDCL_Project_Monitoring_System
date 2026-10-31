import { useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { CircleMarker, MapContainer, Popup, TileLayer } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { TILES } from '@/lib/map'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { PROJECT_STATUS } from '@/lib/theme'
import type { ProjectStatus } from '@/lib/types'
import { Card, ErrorState, Loading, PageHeader, Progress, StatusBadge } from '@/components/ui'

export default function MapView() {
  const { data, error, loading, reload } = useApi(api.sites)
  const [hidden, setHidden] = useState<Set<ProjectStatus>>(new Set())
  const toggle = (s: ProjectStatus) => setHidden((h) => { const n = new Set(h); n.has(s) ? n.delete(s) : n.add(s); return n })

  if (error) return <ErrorState error={error} onRetry={reload} />
  if (loading || !data) return <Loading />
  const shown = data.filter((s) => !hidden.has(s.status))
  const present = (Object.keys(PROJECT_STATUS) as ProjectStatus[]).filter((s) => data.some((x) => x.status === s))
  const projects = new Set(data.map((s) => s.projectId)).size

  return (
    <div>
      <PageHeader eyebrow="Geography" title="Site map" subtitle={`${data.length} work sites across ${projects} projects in your area. Colour = project schedule status; size = site value.`} />
      <Card className="relative overflow-hidden">
        <div className="h-[calc(100vh-260px)] min-h-[480px]">
          <MapContainer bounds={data.length ? data.map((s) => [s.lat, s.lng] as [number, number]) : [[24.5, 83.5], [25.8, 87.2]]} boundsOptions={{ padding: [30, 30], maxZoom: 12 }} scrollWheelZoom className="h-full w-full">
            <TileLayer {...TILES} />
            {shown.map((s) => (
              <CircleMarker key={s.id} center={[s.lat, s.lng]} radius={5 + Math.sqrt(s.valueCr) * 2.2} pathOptions={{ color: '#fff', weight: 2, fillColor: PROJECT_STATUS[s.status].color, fillOpacity: 0.85 }}>
                <Popup>
                  <div className="w-60 font-sans">
                    <div className="mb-1"><StatusBadge status={s.status} /></div>
                    <div className="font-semibold text-ink-900">{s.name}</div>
                    <div className="text-xs text-ink-500">{s.projectName}</div>
                    <div className="text-xs text-ink-400">{s.projectCode} · {s.scheme} · {s.section} section</div>
                    <div className="my-2"><div className="mb-0.5 text-xs">Site progress <b>{s.physical}%</b></div><Progress value={s.physical} size="sm" /></div>
                    <Link to={`/projects/${s.projectId}`} className="text-xs font-semibold text-grid-600">Open project →</Link>
                  </div>
                </Popup>
              </CircleMarker>
            ))}
          </MapContainer>
        </div>
        <div className="absolute right-4 top-4 z-[500] w-56 rounded-2xl border border-ink-100 bg-white/95 p-3 shadow-xl backdrop-blur">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Project status</div>
          {present.map((st) => (
            <button key={st} onClick={() => toggle(st)} className={clsx('flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-sm hover:bg-ink-50', hidden.has(st) && 'opacity-40')}>
              <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-full" style={{ background: PROJECT_STATUS[st].color, boxShadow: '0 0 0 2px #fff, 0 0 0 3px #d3dbea' }} />{PROJECT_STATUS[st].label}</span>
              <span className="text-xs font-semibold text-ink-500">{data.filter((x) => x.status === st).length}</span>
            </button>
          ))}
        </div>
      </Card>
    </div>
  )
}

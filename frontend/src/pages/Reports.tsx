import { useState } from 'react'
import clsx from 'clsx'
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { PROJECT_STATUS, SERIES } from '@/lib/theme'
import { cr } from '@/lib/format'
import { Card, CardHeader, ErrorState, Loading, PageHeader } from '@/components/ui'
import { ChartTooltip, Legend, animate, axisProps, gridProps } from '@/components/charts'
import { SchemeProgress } from './Dashboard'

export default function Reports() {
  const [showTable, setShowTable] = useState(false)
  const dash = useApi(api.dashboard)
  const projects = useApi(() => api.projects({ pageSize: 500 }))
  const agencies = useApi(api.agencies)

  const err = dash.error ?? projects.error ?? agencies.error
  if (err) return <ErrorState error={err} onRetry={() => { dash.reload(); projects.reload(); agencies.reload() }} />
  if (!dash.data || !projects.data || !agencies.data) return <Loading />

  const circles = dash.data.byCircle
  const scatter = projects.data.items.filter((p) => p.status !== 'NOT_STARTED').map((p) => ({ name: p.name, scheme: p.scheme, x: p.physical, y: Math.round((p.spentCr / p.awardedCr) * 100), z: p.awardedCr, status: p.status }))
  const slippage = agencies.data.filter((a) => a.projectCount > 0).map((a) => ({ name: a.name.replace(/ (Pvt\. )?Ltd\.?$/, ''), gap: a.avgSlippage })).sort((a, b) => b.gap - a.gap)

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Analytics" title="Reports" subtitle="Built from engineer-approved progress and disbursed bills only. PDF/XLSX exports (MPR, RDSS returns) come next." />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Circle performance" subtitle="Weighted physical % vs disbursed % of awarded value" action={
            <div className="flex items-center gap-4">
              <Legend items={[{ label: 'Physical', color: SERIES[0] }, { label: 'Disbursed', color: SERIES[2] }]} />
              <button onClick={() => setShowTable((v) => !v)} className={clsx('rounded-lg border px-2.5 py-1 text-xs font-semibold', showTable ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-200 text-ink-600')}>Table</button>
            </div>
          } />
          {showTable ? (
            <div className="overflow-x-auto p-4">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs uppercase text-ink-400"><th className="p-2">Circle</th><th className="p-2 text-right">Projects</th><th className="p-2 text-right">Physical %</th><th className="p-2 text-right">Financial %</th><th className="p-2 text-right">Delayed</th></tr></thead>
                <tbody>{circles.map((c) => <tr key={c.id} className="border-t border-ink-50"><td className="p-2 font-medium">{c.circle}</td><td className="p-2 text-right tabular-nums">{c.total}</td><td className="p-2 text-right tabular-nums">{c.physical}</td><td className="p-2 text-right tabular-nums">{c.financial}</td><td className="p-2 text-right tabular-nums">{c.DELAYED}</td></tr>)}</tbody>
              </table>
            </div>
          ) : (
            <div className="h-[320px] px-2 pb-4 pt-4">
              <ResponsiveContainer>
                <BarChart data={circles} margin={{ top: 4, right: 12, left: -12, bottom: 0 }} barGap={2}>
                  <CartesianGrid {...gridProps} />
                  <XAxis dataKey="circle" {...axisProps} interval={0} tick={{ fill: '#7587a8', fontSize: 10 }} />
                  <YAxis {...axisProps} unit="%" domain={[0, 100]} width={48} />
                  <Tooltip content={<ChartTooltip fmt={(v) => `${v}%`} />} cursor={{ fill: '#f5f7fb' }} />
                  <Bar isAnimationActive={animate} dataKey="physical" name="Physical" fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={16} />
                  <Bar isAnimationActive={animate} dataKey="financial" name="Disbursed" fill={SERIES[2]} radius={[4, 4, 0, 0]} maxBarSize={16} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title="Scheme-wise physical progress" subtitle="Marker shows planned" />
          <SchemeProgress rows={dash.data.byScheme.map((s) => ({ scheme: s.scheme, physical: s.physical, planned: s.planned, projects: s.projects }))} />
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Spend vs work done" subtitle="Each dot is a project: physical % vs % of awarded value disbursed. Above the dashed line = paid ahead of work." action={<Legend items={(['ON_TRACK', 'AT_RISK', 'DELAYED', 'COMPLETED'] as const).map((s) => ({ label: PROJECT_STATUS[s].label, color: PROJECT_STATUS[s].color }))} />} />
          <div className="h-[320px] px-2 pb-4 pt-4">
            <ResponsiveContainer>
              <ScatterChart margin={{ top: 8, right: 16, left: -8, bottom: 8 }}>
                <CartesianGrid stroke="#e9edf4" />
                <XAxis type="number" dataKey="x" name="Physical" unit="%" domain={[0, 100]} {...axisProps} />
                <YAxis type="number" dataKey="y" name="Paid" unit="%" domain={[0, 100]} {...axisProps} width={48} />
                <ZAxis type="number" dataKey="z" range={[60, 380]} />
                <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 100, y: 100 }]} stroke="#a9b6cf" strokeDasharray="4 4" ifOverflow="extendDomain" />
                <Tooltip cursor={{ strokeDasharray: '3 3' }} content={({ payload }) => {
                  const d = payload?.[0]?.payload
                  return d ? <div className="rounded-xl border border-ink-100 bg-white px-3 py-2 text-xs shadow-xl"><div className="font-semibold text-ink-900">{d.name}</div><div className="text-ink-500">{d.scheme} · Physical {d.x}% · Paid {d.y}% of {cr(+d.z.toFixed(2))}</div></div> : null
                }} />
                <Scatter isAnimationActive={animate} data={scatter} stroke="#fff" strokeWidth={2}>
                  {scatter.map((d, i) => <Cell key={i} fill={PROJECT_STATUS[d.status].color} fillOpacity={0.85} />)}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <CardHeader title="Agency schedule slippage" subtitle="Average points behind plan across each agency's projects" />
          <div className="px-2 pb-4 pt-4" style={{ height: Math.max(240, slippage.length * 38 + 40) }}>
            <ResponsiveContainer>
              <BarChart data={slippage} layout="vertical" margin={{ top: 4, right: 24, left: 8, bottom: 0 }}>
                <CartesianGrid {...gridProps} horizontal={false} vertical />
                <XAxis type="number" {...axisProps} unit=" pts" />
                <YAxis type="category" dataKey="name" {...axisProps} width={160} interval={0} tick={{ fill: '#3b4b6e', fontSize: 12 }} />
                <Tooltip content={<ChartTooltip fmt={(v) => `${v} pts behind plan`} />} cursor={{ fill: '#f5f7fb' }} />
                <Bar isAnimationActive={animate} dataKey="gap" name="Slippage" fill={SERIES[1]} radius={[0, 4, 4, 0]} maxBarSize={18} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>
    </div>
  )
}

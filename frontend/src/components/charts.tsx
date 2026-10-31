import type { ReactNode } from 'react'
import clsx from 'clsx'
import { Area, AreaChart, ResponsiveContainer } from 'recharts'
import { TrendingDown, TrendingUp } from 'lucide-react'
import { AXIS } from '@/lib/theme'

// Charts skip their draw-in animation for users who ask for reduced motion.
export const animate = typeof window === 'undefined' || !window.matchMedia('(prefers-reduced-motion: reduce)').matches

export const axisProps = {
  tick: { fill: AXIS.tick, fontSize: 11 },
  tickLine: false,
  axisLine: false,
} as const

export const gridProps = { stroke: AXIS.grid, strokeDasharray: '0', vertical: false } as const

interface TipProps {
  active?: boolean
  label?: string | number
  payload?: { name: string; value: number; color: string; dataKey: string }[]
  fmt?: (v: number) => string
}

export function ChartTooltip({ active, payload, label, fmt = (v) => String(v) }: TipProps) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-xl border border-ink-100 bg-white/95 px-3 py-2 text-xs shadow-xl backdrop-blur">
      {label !== undefined && <div className="mb-1 font-semibold text-ink-900">{label}</div>}
      {payload.map((p) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-6 py-0.5">
          <span className="flex items-center gap-1.5 text-ink-500">
            <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
            {p.name}
          </span>
          <span className="font-semibold tabular-nums text-ink-900">{fmt(p.value)}</span>
        </div>
      ))}
    </div>
  )
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-500">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5">
          {i.dashed ? (
            <span className="h-0 w-4 border-t-2 border-dashed" style={{ borderColor: i.color }} />
          ) : (
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: i.color }} />
          )}
          {i.label}
        </span>
      ))}
    </div>
  )
}

export function StatTile({
  label,
  value,
  sub,
  delta,
  icon,
  spark,
  accent = '#2a78d6',
  className,
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  delta?: number
  icon: ReactNode
  spark?: number[]
  accent?: string
  className?: string
}) {
  const data = spark?.map((v, i) => ({ i, v }))
  const gid = `sp-${label.replace(/\W+/g, '-')}`
  return (
    // Phones: icon beside the figures, so three tiles don't fill the whole screen.
    <div className={clsx('relative flex items-center gap-4 overflow-hidden rounded-2xl border border-ink-100 bg-white p-4 shadow-card animate-rise sm:block sm:p-5', className)}>
      <div className="flex shrink-0 items-start justify-between">
        <div className="rounded-xl p-2.5" style={{ background: `${accent}14`, color: accent }}>
          {icon}
        </div>
        {delta !== undefined && (
          <span className={clsx('hidden items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold sm:inline-flex', delta >= 0 ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700')}>
            {delta >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
            {Math.abs(delta)}%
          </span>
        )}
      </div>
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink-500 sm:mt-4">{label}</div>
        <div className="mt-1 font-display text-2xl font-extrabold leading-none tracking-tight text-ink-900 tabular-nums sm:text-[28px]">{value}</div>
        {sub && <div className="mt-1.5 text-xs text-ink-400">{sub}</div>}
      </div>
      {data && (
        <div className="pointer-events-none absolute bottom-0 right-0 h-14 w-32 opacity-80">
          <ResponsiveContainer>
            <AreaChart data={data}>
              <defs>
                <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor={accent} stopOpacity={0.25} />
                  <stop offset="100%" stopColor={accent} stopOpacity={0} />
                </linearGradient>
              </defs>
              <Area type="monotone" dataKey="v" stroke={accent} strokeWidth={2} fill={`url(#${gid})`} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

// Radial gauge for a single headline percentage.
export function Gauge({ value, label, color = '#2a78d6', size = 120 }: { value: number; label: string; color?: string; size?: number }) {
  const r = 46
  const c = 2 * Math.PI * r
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox="0 0 100 100" className="-rotate-90">
          <circle cx="50" cy="50" r={r} fill="none" stroke="#eaeef6" strokeWidth="7" />
          <circle cx="50" cy="50" r={r} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(c * value) / 100} ${c}`} style={{ transition: 'stroke-dasharray .8s ease' }} />
        </svg>
        <div className="absolute inset-0 grid place-items-center font-display text-2xl font-extrabold text-ink-900 tabular-nums">{Math.round(value)}%</div>
      </div>
      <div className="text-xs font-medium text-ink-500">{label}</div>
    </div>
  )
}

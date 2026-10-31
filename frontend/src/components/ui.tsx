import clsx from 'clsx'
import { AlertTriangle, Camera, FileText, Loader2, MapPin, PlayCircle, RotateCw, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { BillStatus, MediaItem, ProjectStatus, SubmissionStatus } from '@/lib/types'
import { BILL_STATUS, PROJECT_STATUS, SUBMISSION_STATUS } from '@/lib/theme'
import { date } from '@/lib/format'

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={clsx('rounded-2xl border border-ink-100 bg-white shadow-card', className)}>{children}</div>
}

export function CardHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 pt-5">
      <div>
        <h3 className="font-display text-[15px] font-bold text-ink-900">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-ink-400">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

export function PageHeader({ title, subtitle, actions, eyebrow }: { title: string; subtitle?: string; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow && <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-volt-600">{eyebrow}</div>}
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-ink-900 sm:text-[28px]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

const chip = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset'

export function StatusBadge({ status }: { status: ProjectStatus }) {
  const s = PROJECT_STATUS[status]
  return (
    <span className={clsx(chip, s.chip)}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
      {s.label}
    </span>
  )
}

export function SubmissionBadge({ status }: { status: SubmissionStatus }) {
  const s = SUBMISSION_STATUS[status]
  return <span className={clsx(chip, s.chip)}>{s.label}</span>
}

export function BillBadge({ status }: { status: BillStatus }) {
  const s = BILL_STATUS[status]
  return <span className={clsx(chip, s.chip)}>{s.label}</span>
}

export function Progress({ value, planned, size = 'md' }: { value: number; planned?: number; size?: 'sm' | 'md' }) {
  return (
    <div className={clsx('relative w-full rounded-full bg-ink-100', size === 'sm' ? 'h-1.5' : 'h-2.5')}>
      <div className="h-full rounded-full bg-gradient-to-r from-grid-600 to-grid-400 transition-all" style={{ width: `${value}%` }} />
      {planned !== undefined && (
        <div className="absolute -top-1 h-[calc(100%+8px)] w-0.5 rounded bg-ink-800" style={{ left: `${Math.min(planned, 100)}%` }} title={`Planned ${planned}%`} />
      )}
    </div>
  )
}

type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'
export function Button({
  variant = 'primary',
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant }) {
  return (
    <button
      {...rest}
      className={clsx(
        'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-volt-400 disabled:cursor-not-allowed disabled:opacity-50',
        {
          primary: 'bg-ink-900 text-white hover:bg-ink-800 shadow-sm',
          secondary: 'border border-ink-200 bg-white text-ink-700 hover:bg-ink-50',
          ghost: 'text-ink-600 hover:bg-ink-100',
          danger: 'bg-red-600 text-white hover:bg-red-700',
          success: 'bg-green-600 text-white hover:bg-green-700',
        }[variant],
        className,
      )}
    >
      {children}
    </button>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-400">{hint}</span>}
    </label>
  )
}

export const inputCls =
  'w-full rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 text-sm text-ink-900 placeholder:text-ink-300 focus:border-grid-500 focus:outline-none focus:ring-4 focus:ring-grid-500/10'

// Evidence tile. `url` is a short-lived signed link (local disk in dev, S3/CloudFront in AWS).
export function MediaTile({ m, onClick, compact }: { m: MediaItem; onClick?: () => void; compact?: boolean }) {
  return (
    <button onClick={onClick} className="group relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-ink-100 text-left ring-1 ring-ink-100">
      {m.kind === 'PHOTO' ? (
        <img src={m.url} alt={m.caption ?? 'Site photo'} loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
      ) : m.kind === 'VIDEO' ? (
        <video src={m.url} className="h-full w-full object-cover" muted preload="metadata" />
      ) : (
        <div className="grid h-full place-items-center text-ink-400"><FileText size={28} /></div>
      )}
      <div className="absolute left-2 top-2 rounded-md bg-black/40 p-1 text-white backdrop-blur">
        {m.kind === 'VIDEO' ? <PlayCircle size={14} /> : <Camera size={14} />}
      </div>
      {!compact && (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent p-2.5 pt-6 text-white">
          <div className="truncate text-xs font-medium">{m.caption ?? 'Evidence'}</div>
          {m.lat != null && m.lng != null && (
            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-white/75">
              <MapPin size={10} /> {m.lat.toFixed(4)}, {m.lng.toFixed(4)}{m.takenAt && ` · ${date(m.takenAt)}`}
            </div>
          )}
        </div>
      )}
    </button>
  )
}

export function Loading({ label = 'Loading…', className }: { label?: string; className?: string }) {
  return (
    <div className={clsx('flex items-center justify-center gap-2 py-16 text-sm text-ink-400', className)}>
      <Loader2 size={18} className="animate-spin" /> {label}
    </div>
  )
}

export function ErrorState({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-red-100 bg-red-50/60 px-6 py-10 text-center">
      <AlertTriangle size={22} className="text-red-500" />
      <div className="text-sm font-medium text-red-800">{error.message}</div>
      {onRetry && <Button variant="secondary" onClick={onRetry}><RotateCw size={14} /> Try again</Button>}
    </div>
  )
}

export function Modal({ title, onClose, children, footer, wide, xl }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; xl?: boolean }) {
  // Portal to <body> so no page-level stacking context can sit above the dialog.
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink-950/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className={clsx('max-h-[90vh] w-full animate-rise overflow-y-auto rounded-2xl bg-white shadow-2xl', xl ? 'max-w-4xl' : wide ? 'max-w-2xl' : 'max-w-md')} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-ink-100 px-5 py-4">
          <h3 className="font-display text-lg font-bold text-ink-900">{title}</h3>
          <button onClick={onClose} className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-100" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="p-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-ink-100 px-5 py-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function Empty({ title, hint, icon }: { title: string; hint?: string; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 rounded-2xl bg-ink-50 p-3 text-ink-400">{icon}</div>
      <div className="font-semibold text-ink-800">{title}</div>
      {hint && <div className="mt-1 max-w-sm text-sm text-ink-400">{hint}</div>}
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('animate-pulse rounded-xl bg-ink-100', className)} />
}

/** Official SBPDCL logo (circular, transparent corners). */
export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  return <img src="/sbpdcl-logo.png" alt="SBPDCL" width={size} height={size} className={clsx('shrink-0 rounded-full', className)} style={{ width: size, height: size }} />
}

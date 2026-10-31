import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { AlertTriangle, Banknote, CheckCircle2, FileText, Inbox, Loader2, Plus, Receipt, RotateCcw, Send, XCircle } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import type { BillStatus } from '@/lib/types'
import { ago, date, dateTime, inr, today } from '@/lib/format'
import { BillBadge, Button, Card, Empty, ErrorState, Field, Loading, Modal, PageHeader, inputCls } from '@/components/ui'
import { UploadButtons, UploadGrid, useUploads } from '@/components/uploader'

// mine     — agency raises bills and corrects returned ones
// review   — engineer (JEE/AEE) checks work done and verifies or returns
// approve  — officer (EEE/ESE) approves, returns or rejects verified bills
// disburse — admin releases payment for approved bills
type Mode = 'mine' | 'review' | 'approve' | 'disburse'

const CONFIG: Record<Mode, { title: string; eyebrow: string; subtitle: string; open: BillStatus[]; closed: BillStatus[] }> = {
  mine: { title: 'Bills', eyebrow: 'Agency workspace', subtitle: 'Raise running bills for approved work. Engineer verifies, officer approves, then payment is released.', open: ['RETURNED', 'SUBMITTED', 'VERIFIED', 'APPROVED'], closed: ['PAID', 'REJECTED'] },
  review: { title: 'Bill review', eyebrow: 'Engineer workspace', subtitle: 'Bills on projects with sites in your area. Check quantities against work done and the measurement book, then verify (you may reduce the amount) or return.', open: ['SUBMITTED'], closed: ['VERIFIED', 'APPROVED', 'PAID', 'RETURNED', 'REJECTED'] },
  approve: { title: 'Bill approvals', eyebrow: 'Officer workspace', subtitle: 'Engineer-verified bills on projects your division/circle executes. Approve, return or reject.', open: ['VERIFIED'], closed: ['APPROVED', 'PAID', 'RETURNED', 'REJECTED'] },
  disburse: { title: 'Disbursements', eyebrow: 'Accounts / IT Cell', subtitle: 'Officer-approved bills waiting for payment release. Record the payment reference after transfer.', open: ['APPROVED'], closed: ['PAID'] },
}

const ACTION: Record<BillStatus, { label: string; icon: typeof CheckCircle2; variant: 'success' | 'secondary' | 'danger' | 'primary' }> = {
  VERIFIED: { label: 'Verify & forward to officer', icon: CheckCircle2, variant: 'success' },
  APPROVED: { label: 'Approve', icon: CheckCircle2, variant: 'success' },
  RETURNED: { label: 'Return to agency', icon: RotateCcw, variant: 'secondary' },
  REJECTED: { label: 'Reject', icon: XCircle, variant: 'danger' },
  SUBMITTED: { label: 'Resubmit', icon: Send, variant: 'primary' },
  PAID: { label: 'Record disbursement', icon: Banknote, variant: 'success' },
}

export default function Bills({ mode }: { mode: Mode }) {
  const cfg = CONFIG[mode]
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useState<'open' | 'closed'>('open')
  const [selId, setSelId] = useState<string>()
  const [creating, setCreating] = useState(mode === 'mine' && params.get('new') === '1')
  const statuses = tab === 'open' ? cfg.open : cfg.closed
  const { data: fetched, error, loading, reload } = useApi(() => api.bills({ status: statuses, limit: 300 }), [tab, mode])
  // The officer's history shows only bills that reached them (engineer-verified), not ones the engineer sent back.
  const list = mode === 'approve' && tab === 'closed' ? fetched?.filter((b) => b.amountVerified != null) : fetched
  const { data: counts } = useApi(api.billCounts, [list])
  const openCount = counts ? cfg.open.reduce((s, k) => s + counts[k], 0) : undefined
  const sel = list?.find((b) => b.id === selId) ?? list?.[0]
  const total = list?.reduce((s, b) => s + (mode === 'disburse' ? b.amountApproved ?? 0 : mode === 'approve' ? b.amountVerified ?? b.amountClaimed : b.amountClaimed), 0) ?? 0

  return (
    <div>
      <PageHeader eyebrow={cfg.eyebrow} title={cfg.title} subtitle={cfg.subtitle} actions={mode === 'mine' && <Button onClick={() => setCreating(true)}><Plus size={16} /> Raise a bill</Button>} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[420px_1fr]">
        <Card className="overflow-hidden">
          <div className="flex border-b border-ink-100 p-1.5">
            {(['open', 'closed'] as const).map((t) => (
              <button key={t} onClick={() => { setTab(t); setSelId(undefined) }} className={clsx('flex-1 rounded-xl py-2 text-sm font-semibold', tab === t ? 'bg-ink-900 text-white' : 'text-ink-500 hover:bg-ink-50')}>
                {t === 'open' ? 'Pending' : 'Done'} {t === 'open' && openCount !== undefined && <span className="ml-1 opacity-60">{openCount}</span>}
              </button>
            ))}
          </div>
          {list && list.length > 0 && <div className="border-b border-ink-50 px-4 py-2 text-xs text-ink-500">{list.length} bill{list.length !== 1 && 's'} · {inr(total)} {mode === 'disburse' ? 'approved' : 'claimed'}</div>}
          {error ? <div className="p-4"><ErrorState error={error} onRetry={reload} /></div> : loading && !list ? <Loading /> : (
            <ul className="max-h-[700px] divide-y divide-ink-50 overflow-y-auto">
              {list?.length === 0 && <Empty title="All clear" hint="No bills here right now." icon={<Inbox size={22} />} />}
              {list?.map((b) => (
                <li key={b.id}>
                  <button onClick={() => setSelId(b.id)} className={clsx('w-full p-4 text-left transition', sel?.id === b.id ? 'bg-volt-50/70 shadow-[inset_3px_0_0_#f59e0b]' : 'hover:bg-ink-50')}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="line-clamp-1 text-sm font-semibold text-ink-900">{b.projectName}</div>
                      <BillBadge status={b.status} />
                    </div>
                    <div className="mt-1 text-xs text-ink-400">{b.agencyBillNo} · {b.agencyName} · {b.division}</div>
                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span className="font-display text-base font-extrabold text-ink-900">{inr(b.amountApproved ?? b.amountVerified ?? b.amountClaimed)}</span>
                      <span className="text-ink-400">{ago(b.submittedAt)}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {sel ? <BillDetail key={`${sel.id}-${sel.version}`} id={sel.id} mode={mode} onChange={reload} /> : <Card><Empty title="Select a bill" icon={<Receipt size={22} />} /></Card>}
      </div>
      {creating && (
        <NewBill
          projectId={params.get('project') ?? undefined}
          onClose={() => { setCreating(false); params.delete('new'); setParams(params, { replace: true }) }}
          onCreated={() => { setCreating(false); setTab('open'); reload() }}
        />
      )}
    </div>
  )
}

function BillDetail({ id, mode, onChange }: { id: string; mode: Mode; onChange: () => void }) {
  const { data: b, error, loading, reload } = useApi(() => api.bill(id), [id])
  const [remark, setRemark] = useState('')
  const [amount, setAmount] = useState('')
  const [paymentRef, setPaymentRef] = useState('')
  const [paidOn, setPaidOn] = useState(today())
  const [busy, setBusy] = useState<BillStatus | null>(null)
  const [actionError, setActionError] = useState('')
  const docs = useUploads(() => (b ? { projectId: b.projectId, caption: `Correction ${b.agencyBillNo}` } : null))

  if (error) return <ErrorState error={error} onRetry={reload} />
  if (loading || !b) return <Card><Loading /></Card>

  const f = b.finance
  const proposed = amount ? +amount : b.status === 'APPROVED' ? b.amountApproved! : b.status === 'VERIFIED' ? b.amountVerified ?? b.amountClaimed : b.amountClaimed
  const eligible = Math.max(0, f.workDone - f.approved)
  const exceeds = (mode === 'approve' || mode === 'review') && proposed > eligible + 1

  const act = async (to: BillStatus) => {
    if ((to === 'RETURNED' || to === 'REJECTED') && remark.trim().length < 5) return setActionError('Please add a remark (at least 5 characters).')
    if ((to === 'APPROVED' || to === 'VERIFIED') && exceeds && remark.trim().length < 10) return setActionError('This exceeds the value of approved work. Add a remark (10+ characters) justifying it, e.g. mobilisation advance.')
    if (to === 'PAID' && paymentRef.trim().length < 3) return setActionError('Enter the payment reference (UTR / cheque / PFMS no.)')
    setBusy(to)
    setActionError('')
    try {
      await api.billTransition(b.id, {
        to, version: b.version, remark: remark.trim() || undefined,
        ...(to === 'VERIFIED' ? { amountVerified: proposed } : {}),
        ...(to === 'APPROVED' ? { amountApproved: proposed } : {}),
        ...(to === 'PAID' ? { amountPaid: proposed, paymentRef: paymentRef.trim(), paidOn } : {}),
        ...(to === 'SUBMITTED' ? { amountClaimed: proposed, documentIds: docs.done } : {}),
      })
      onChange()
    } catch (e) {
      setActionError((e as ApiError).message)
      if ((e as ApiError).code === 'STALE_VERSION') reload()
    } finally {
      setBusy(null)
    }
  }
  const lastRemark = [...b.trail].reverse().find((t) => t.remark)?.remark

  return (
    <Card className="animate-rise overflow-hidden">
      <div className="border-b border-ink-100 bg-gradient-to-br from-ink-50 to-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-ink-400">{b.ref} · {b.agencyBillNo} · dated {date(b.billDate)}{b.periodFrom && ` · work ${date(b.periodFrom)} – ${date(b.periodTo!)}`}</div>
            <Link to={`/projects/${b.projectId}`} className="mt-1 block font-display text-xl font-extrabold text-ink-900 hover:text-grid-700">{b.projectName}</Link>
            <div className="mt-1 text-sm text-ink-500">{b.projectCode} · {b.scheme} · {b.agencyName} · {b.division} division</div>
          </div>
          <BillBadge status={b.status} />
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[['Claimed', b.amountClaimed], ['Verified (engineer)', b.amountVerified], ['Approved (officer)', b.amountApproved], ['Disbursed', b.amountPaid]].map(([l, v]) => (
            <div key={l as string} className="rounded-xl bg-white p-3 ring-1 ring-ink-100"><div className="text-xs text-ink-400">{l}</div><div className="mt-0.5 font-display text-lg font-extrabold text-ink-900">{v != null ? inr(v as number) : '—'}</div></div>
          ))}
        </div>
        {b.paymentRef && <div className="mt-3 text-sm text-green-700">Paid on {date(b.paidOn!)} · ref <span className="font-mono">{b.paymentRef}</span></div>}
      </div>

      <div className="grid gap-6 p-6 2xl:grid-cols-[1fr_280px]">
        <div className="space-y-5">
          {b.status === 'RETURNED' && lastRemark && <div className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><RotateCcw size={16} className="mt-0.5 shrink-0" /> <div><b>Returned:</b> {lastRemark}</div></div>}
          <div>
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-400">Description</div>
            <p className="rounded-xl bg-ink-50 p-4 text-sm leading-relaxed text-ink-700">{b.description}</p>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Project money position</div>
            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              {[
                ['Awarded value', f.awarded],
                [`Work approved (${f.physical}%)`, f.workDone],
                ['Bills approved (others)', f.approved],
                ['Disbursed so far', f.paid],
              ].map(([l, v]) => <div key={l as string} className="rounded-xl border border-ink-100 p-3"><div className="text-xs text-ink-400">{l}</div><div className="font-semibold tabular-nums text-ink-900">{inr(v as number)}</div></div>)}
            </div>
            <div className="mt-2 text-xs text-ink-500">Billable now against approved work: <b className="text-ink-800">{inr(eligible)}</b></div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Documents ({b.documents.length})</div>
            <ul className="space-y-1.5">
              {b.documents.map((d) => (
                <li key={d.id}><a href={d.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-lg border border-ink-100 px-3 py-2 text-sm text-ink-700 hover:bg-ink-50"><FileText size={15} className="text-grid-600" /> {d.originalName ?? d.caption ?? 'Document'} <span className="ml-auto text-xs text-ink-400">{(d.bytes / 1024).toFixed(0)} KB</span></a></li>
              ))}
            </ul>
          </div>

          {b.allowedActions.length > 0 && (
            <div className="space-y-3 rounded-2xl border border-ink-100 p-4">
              {(mode === 'review' || mode === 'approve' || mode === 'disburse' || b.status === 'RETURNED') && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label={mode === 'review' ? 'Amount verified (₹)' : mode === 'approve' ? 'Amount to approve (₹)' : mode === 'disburse' ? 'Amount to disburse (₹)' : 'Corrected claim (₹)'}>
                    <input value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} placeholder={String(proposed)} inputMode="decimal" className={inputCls} />
                  </Field>
                  {mode === 'disburse' && (
                    <>
                      <Field label="Payment reference"><input value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} placeholder="UTR / PFMS no." className={inputCls} /></Field>
                      <Field label="Paid on"><input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={inputCls} /></Field>
                    </>
                  )}
                </div>
              )}
              {exceeds && <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800"><AlertTriangle size={15} className="mt-0.5 shrink-0" /> {mode === 'review' ? 'Verifying' : 'Approving'} {inr(proposed)} would exceed the value of approved work by {inr(proposed - eligible)}. A justification remark is required.</div>}
              {b.status === 'RETURNED' && mode === 'mine' && (
                <>
                  <UploadButtons onFiles={(fl) => docs.add(fl, 5)} accept="application/pdf,image/jpeg,image/png" camera={false} docs />
                  <UploadGrid files={docs.files} onRemove={docs.remove} />
                </>
              )}
              <Field label={mode === 'disburse' ? 'Note (optional)' : 'Remark'}>
                <textarea rows={2} value={remark} onChange={(e) => setRemark(e.target.value)} className={inputCls} placeholder={mode === 'review' ? 'e.g. Checked with MB page 42; 2 DTs not yet installed, deducted ₹1.2 lakh' : mode === 'approve' ? 'e.g. Approved as verified by AEE' : ''} />
              </Field>
              {actionError && <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{actionError}</div>}
              <div className="flex flex-wrap gap-2">
                {b.allowedActions.map((to) => {
                  const a = ACTION[to]
                  return <Button key={to} variant={a.variant} onClick={() => act(to)} disabled={!!busy || docs.busy}>{busy === to ? <Loader2 size={16} className="animate-spin" /> : <a.icon size={16} />} {a.label}</Button>
                })}
              </div>
            </div>
          )}
        </div>

        <div>
          <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-400">Audit trail</div>
          <ol className="relative space-y-4 border-l-2 border-ink-100 pl-5">
            {b.trail.map((t, i) => (
              <li key={i} className="relative">
                <span className={clsx('absolute -left-[27px] top-0.5 h-3 w-3 rounded-full ring-4 ring-white', i === b.trail.length - 1 ? 'bg-volt-500' : 'bg-ink-300')} />
                <BillBadge status={t.to as BillStatus} />
                {t.amount != null && <div className="mt-1 text-sm font-semibold text-ink-800">{inr(t.amount)}</div>}
                <div className="mt-0.5 text-xs text-ink-600"><span className="font-mono">{t.loginId}</span> · {t.by}</div>
                <div className="text-xs text-ink-400">{dateTime(t.at)}</div>
                {t.remark && <div className="mt-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">“{t.remark}”</div>}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </Card>
  )
}

function NewBill({ projectId, onClose, onCreated }: { projectId?: string; onClose: () => void; onCreated: () => void }) {
  const projects = useApi(() => api.projects({ pageSize: 500, sort: 'name' }))
  const [f, setF] = useState({ projectId: projectId ?? '', agencyBillNo: '', billDate: today(), periodFrom: '', periodTo: '', amount: '', description: '' })
  const project = projects.data?.items.find((p) => p.id === f.projectId)
  const docs = useUploads(() => (f.projectId ? { projectId: f.projectId, caption: `Bill ${f.agencyBillNo}` } : null))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Default to the project with the most approved-but-unbilled work.
  useEffect(() => {
    if (f.projectId || !projects.data?.items.length) return
    const unbilled = (p: (typeof projects.data.items)[number]) => p.awardedCr * p.physical / 100 - p.approvedBillsCr - p.pendingBillsCr
    const best = [...projects.data.items].sort((a, b) => unbilled(b) - unbilled(a))[0]
    setF((x) => ({ ...x, projectId: best.id }))
  }, [projects.data, f.projectId])

  const workDone = project ? project.awardedCr * 1e7 * project.physical / 100 : 0
  const billed = project ? (project.approvedBillsCr + project.pendingBillsCr) * 1e7 : 0
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      await api.createBill({
        projectId: f.projectId, agencyBillNo: f.agencyBillNo.trim(), billDate: f.billDate, periodFrom: f.periodFrom || undefined, periodTo: f.periodTo || undefined,
        description: f.description.trim(), amountClaimed: +f.amount, documentIds: docs.done,
      })
      onCreated()
    } catch (e) {
      setError((e as ApiError).message)
      setBusy(false)
    }
  }
  const ready = f.projectId && f.agencyBillNo.trim() && +f.amount > 0 && f.description.trim().length >= 10 && docs.done.length > 0 && !docs.busy

  return (
    <Modal title="Raise a bill" onClose={onClose} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || !ready}>{busy && <Loader2 size={16} className="animate-spin" />} Submit for review</Button></>}>
      {!projects.data ? <Loading /> : (
        <div className="space-y-4">
          <Field label="Project">
            <select value={f.projectId} onChange={(e) => { setF({ ...f, projectId: e.target.value }); docs.reset() }} className={inputCls}>
              {projects.data.items.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.code})</option>)}
            </select>
          </Field>
          {project && (
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div className="rounded-xl bg-ink-50 p-3"><div className="text-xs text-ink-400">Work approved ({project.physical}%)</div><div className="font-semibold">{inr(workDone)}</div></div>
              <div className="rounded-xl bg-ink-50 p-3"><div className="text-xs text-ink-400">Already billed</div><div className="font-semibold">{inr(billed)}</div></div>
              <div className="rounded-xl bg-green-50 p-3"><div className="text-xs text-green-700">Billable now</div><div className="font-semibold text-green-800">{inr(Math.max(0, workDone - billed))}</div></div>
              <p className="col-span-3 text-xs text-ink-500">
                Work approved = awarded {inr(project.awardedCr * 1e7)} × {project.physical}% progress approved by the officer. Already billed = bills approved + bills under review.
                Billable now rises as more progress is approved.
              </p>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Your bill / invoice no."><input value={f.agencyBillNo} onChange={(e) => setF({ ...f, agencyBillNo: e.target.value })} placeholder="RA-004/2026" className={inputCls} /></Field>
            <Field label="Bill date"><input type="date" value={f.billDate} onChange={(e) => setF({ ...f, billDate: e.target.value })} className={inputCls} /></Field>
            <Field label="Amount claimed (₹)" hint={+f.amount > 0 ? inr(+f.amount) : undefined}><input value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') })} inputMode="decimal" className={inputCls} /></Field>
            <Field label="Work period from"><input type="date" value={f.periodFrom} onChange={(e) => setF({ ...f, periodFrom: e.target.value })} className={inputCls} /></Field>
            <Field label="Work period to"><input type="date" value={f.periodTo} onChange={(e) => setF({ ...f, periodTo: e.target.value })} className={inputCls} /></Field>
          </div>
          <Field label="Description" hint="What work this bill covers (min 10 characters)"><textarea rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className={inputCls} /></Field>
          <div className="space-y-2">
            <div className="text-sm font-medium text-ink-700">Documents (invoice, measurement sheet) *</div>
            <UploadButtons onFiles={(fl) => docs.add(fl, 5)} accept="application/pdf,image/jpeg,image/png" camera={false} docs />
            <UploadGrid files={docs.files} onRemove={docs.remove} />
          </div>
          {error && <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
        </div>
      )}
    </Modal>
  )
}

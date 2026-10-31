import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { AlertTriangle, ArrowLeft, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, XCircle } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import type { ImportResult } from '@/lib/types'
import { Button, Card, PageHeader } from '@/components/ui'

const STEPS = [
  { t: 'Download the template', d: 'It has drop-downs for scheme, category, circle, division, district and agency.' },
  { t: 'Fill Projects and Sites', d: 'One row per project (LOA), and one row per village on the Sites sheet. For running works, add each site’s physical % and the amount already paid.' },
  { t: 'Upload & check', d: 'You see every row’s result first. Nothing is saved until you confirm.' },
]

export default function ProjectImport() {
  const fileRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState<'template' | 'preview' | 'commit' | null>(null)
  const [error, setError] = useState('')

  const run = async (f: File, commit: boolean) => {
    setBusy(commit ? 'commit' : 'preview')
    setError('')
    try {
      setResult(await api.importProjects(f, commit))
    } catch (e) {
      setError((e as ApiError).message)
      if (!commit) setResult(null)
    } finally {
      setBusy(null)
    }
  }

  const pick = (f: File | undefined) => {
    if (!f) return
    setFile(f)
    run(f, false)
  }

  return (
    <div className="mx-auto max-w-5xl">
      <Link to="/projects" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-500 hover:text-ink-900"><ArrowLeft size={16} /> Projects</Link>
      <PageHeader eyebrow="IT Cell · bulk registration" title="Import projects from Excel" subtitle="Register many LOAs at once — new or already-running works. LOA number and date are required; milestones come from each category's template." />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        {STEPS.map((s, i) => (
          <Card key={s.t} className="p-5">
            <div className="grid h-8 w-8 place-items-center rounded-full bg-volt-50 text-sm font-bold text-volt-700">{i + 1}</div>
            <div className="mt-3 font-semibold text-ink-900">{s.t}</div>
            <div className="mt-1 text-sm text-ink-500">{s.d}</div>
            {i === 0 && (
              <Button variant="secondary" className="mt-4 w-full" disabled={busy === 'template'}
                onClick={async () => { setBusy('template'); await api.downloadImportTemplate().catch((e) => setError(e.message)); setBusy(null) }}>
                {busy === 'template' ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} Download template (.xlsx)
              </Button>
            )}
          </Card>
        ))}
      </div>

      <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
      <button
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]) }}
        className="flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-ink-200 bg-white py-10 text-ink-500 transition hover:border-volt-500 hover:bg-volt-50/50 hover:text-volt-700"
      >
        {busy === 'preview' ? <Loader2 size={28} className="animate-spin" /> : <FileSpreadsheet size={28} />}
        <span className="text-sm font-semibold">{file ? `${file.name} — choose another file` : 'Drop the filled template here, or click to choose'}</span>
        <span className="text-xs text-ink-400">.xlsx · up to 300 projects · 5 MB</span>
      </button>

      {error && <div className="mt-4 flex items-start gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"><AlertTriangle size={16} className="mt-0.5 shrink-0" /> {error}</div>}

      {result && (
        <Card className="mt-6 overflow-hidden">
          <div className={clsx('flex flex-wrap items-center gap-4 border-b px-5 py-4', result.committed ? 'border-green-100 bg-green-50' : result.failed ? 'border-amber-100 bg-amber-50' : 'border-ink-100 bg-ink-50')}>
            <div className="flex-1">
              <div className="font-display text-lg font-bold text-ink-900">
                {result.committed ? `${result.valid} project${result.valid !== 1 ? 's' : ''} imported` : result.failed ? `${result.failed} of ${result.total} rows need fixing` : `All ${result.total} rows are valid`}
              </div>
              <div className="text-sm text-ink-500">
                {result.committed ? 'They are live now. Agencies can start reporting progress.' : result.failed ? 'Correct them in Excel and upload again. Nothing has been saved yet.' : 'Check the preview, then confirm. Codes shown are the ones that will be assigned.'}
              </div>
            </div>
            {!result.committed && result.failed === 0 && result.orphanSiteRows.length === 0 && file && (
              <Button onClick={() => run(file, true)} disabled={!!busy} className="bg-volt-500 text-ink-950 hover:bg-volt-400">
                {busy === 'commit' ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} Import {result.valid} project{result.valid !== 1 && 's'}
              </Button>
            )}
            {result.committed && <Link to="/projects?sort=updated"><Button>View projects</Button></Link>}
          </div>
          {result.orphanSiteRows.length > 0 && <div className="border-b border-amber-100 bg-amber-50 px-5 py-2.5 text-sm text-amber-800">Sites sheet rows {result.orphanSiteRows.join(', ')} don't match any Project ref. Fix or delete them before importing.</div>}
          <div className="max-h-[520px] overflow-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="sticky top-0 bg-white"><tr className="text-left text-xs uppercase text-ink-400"><th className="px-4 py-2">Row</th><th className="px-4 py-2">Ref</th><th className="px-4 py-2">Project</th><th className="px-4 py-2">Scheme</th><th className="px-4 py-2">Sites</th><th className="px-4 py-2">Code</th><th className="px-4 py-2">Result</th></tr></thead>
              <tbody>
                {result.rows.map((r) => (
                  <tr key={r.row} className={clsx('border-t border-ink-50 align-top', !r.ok && 'bg-red-50/40')}>
                    <td className="px-4 py-3 tabular-nums text-ink-400">{r.row}</td>
                    <td className="px-4 py-3 font-mono text-xs text-ink-600">{r.ref}</td>
                    <td className="px-4 py-3 font-medium text-ink-900">{r.name}</td>
                    <td className="px-4 py-3 text-ink-600">{r.scheme}</td>
                    <td className="px-4 py-3 tabular-nums text-ink-600">{r.sites}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-ink-700">{r.code ?? '—'}</td>
                    <td className="px-4 py-3">
                      {r.ok ? <span className="flex items-center gap-1 font-medium text-green-700"><CheckCircle2 size={14} /> {result.committed ? 'Imported' : 'OK'}</span> : (
                        <ul className="space-y-0.5 text-red-700">{r.errors.map((e, i) => <li key={i} className="flex items-start gap-1"><XCircle size={13} className="mt-0.5 shrink-0" /> {e}</li>)}</ul>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}

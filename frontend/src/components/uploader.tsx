import { useRef, useState } from 'react'
import { AlertTriangle, Camera, Check, FileText, ImagePlus, Loader2, Trash2, Video } from 'lucide-react'
import { api, type UploadMeta } from '@/lib/api'

export interface Upload { key: string; name: string; preview: string; kind: 'PHOTO' | 'VIDEO' | 'DOCUMENT'; size: number; state: 'uploading' | 'done' | 'error'; id?: string; error?: string }

/** Uploads files straight away (with optional GPS) and tracks their state. */
export function useUploads(meta: () => UploadMeta | null, getGeo?: () => Promise<{ lat: number; lng: number; acc: number } | null>) {
  const [files, setFiles] = useState<Upload[]>([])
  const add = async (list: FileList | File[] | null, max = 10) => {
    // Copy the files before any await: the input is cleared right after selection,
    // which empties a live FileList.
    const picked = Array.from(list ?? []).slice(0, Math.max(0, max - files.length))
    const m = meta()
    if (!picked.length || !m) return
    const g = getGeo ? await getGeo() : null
    const items: Upload[] = picked.map((f) => ({
      key: crypto.randomUUID(), name: f.name, preview: URL.createObjectURL(f), size: f.size, state: 'uploading',
      kind: f.type.startsWith('video') ? 'VIDEO' : f.type.startsWith('image') ? 'PHOTO' : 'DOCUMENT',
    }))
    setFiles((prev) => [...prev, ...items])
    await Promise.all(picked.map(async (f, i) => {
      try {
        const r = await api.uploadMedia(f, { ...m, lat: g?.lat, lng: g?.lng, accuracy: g?.acc })
        setFiles((prev) => prev.map((x) => (x.key === items[i].key ? { ...x, state: 'done', id: r.id } : x)))
      } catch (e) {
        setFiles((prev) => prev.map((x) => (x.key === items[i].key ? { ...x, state: 'error', error: (e as Error).message } : x)))
      }
    }))
  }
  const remove = (u: Upload) => {
    setFiles((prev) => prev.filter((x) => x.key !== u.key))
    if (u.id) api.deleteMedia(u.id).catch(() => {})
  }
  const done = files.filter((f) => f.state === 'done').map((f) => f.id!)
  const busy = files.some((f) => f.state === 'uploading')
  return { files, add, remove, done, busy, reset: () => setFiles([]) }
}

export function UploadButtons({ onFiles, accept, camera = true, docs = false }: { onFiles: (f: File[]) => void; accept: string; camera?: boolean; docs?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <input ref={ref} type="file" accept={accept} {...(camera ? { capture: 'environment' as const } : {})} multiple hidden onChange={(e) => { onFiles(Array.from(e.target.files ?? [])); e.target.value = '' }} />
      <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onFiles(Array.from(e.dataTransfer.files)) }} className="grid grid-cols-2 gap-3">
        {camera && (
          <button type="button" onClick={() => ref.current?.click()} className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-ink-200 py-6 text-ink-500 transition hover:border-volt-500 hover:bg-volt-50 hover:text-volt-700">
            <Camera size={24} /><span className="text-sm font-semibold">Take photo / video</span>
          </button>
        )}
        <button type="button" onClick={() => ref.current?.click()} className={`flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-ink-200 py-6 text-ink-500 transition hover:border-grid-500 hover:bg-grid-500/5 hover:text-grid-700 ${camera ? '' : 'col-span-2'}`}>
          {docs ? <FileText size={24} /> : <ImagePlus size={24} />}<span className="text-sm font-semibold">{docs ? 'Attach invoice / measurement sheet' : 'Upload from gallery'}</span>
        </button>
      </div>
    </>
  )
}

export function UploadGrid({ files, onRemove }: { files: Upload[]; onRemove: (u: Upload) => void }) {
  if (!files.length) return null
  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
      {files.map((f) => (
        <div key={f.key} className="group relative aspect-square overflow-hidden rounded-xl bg-ink-100 ring-1 ring-ink-100">
          {f.kind === 'PHOTO' ? <img src={f.preview} alt={f.name} className="h-full w-full object-cover" /> : (
            <div className="grid h-full place-items-center p-2 text-center text-ink-500">{f.kind === 'VIDEO' ? <Video size={26} /> : <div><FileText size={26} className="mx-auto" /><div className="mt-1 line-clamp-2 text-[10px]">{f.name}</div></div>}</div>
          )}
          {f.state === 'uploading' && <div className="absolute inset-0 grid place-items-center bg-white/60"><Loader2 className="animate-spin text-ink-700" /></div>}
          {f.state === 'error' && <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-red-50/95 p-2 text-center text-[11px] font-medium text-red-700"><AlertTriangle size={16} />{f.error}</div>}
          {f.state === 'done' && <div className="absolute left-1.5 top-1.5 rounded-full bg-green-500 p-0.5 text-white"><Check size={12} /></div>}
          <button type="button" onClick={() => onRemove(f)} className="absolute right-1.5 top-1.5 rounded-lg bg-black/50 p-1.5 text-white" aria-label="Remove"><Trash2 size={13} /></button>
        </div>
      ))}
    </div>
  )
}

/** Browser geolocation as a promise; null if denied/unavailable. */
export function getLocation(): Promise<{ lat: number; lng: number; acc: number } | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null)
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10000 },
    )
  })
}

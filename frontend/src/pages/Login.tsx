import { useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { ArrowRight, Building2, Eye, EyeOff, HardHat, KeyRound, Loader2, Lock, Mail, ShieldCheck, UserCog } from 'lucide-react'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { Logo, inputCls } from '@/components/ui'

// Seeded demo accounts (backend/db/seed.ts) — shown only in development builds.
const DEMO = [
  { label: 'EEE', icon: UserCog, login: 'eee@sherghati', hint: 'Officer · Sherghati division — approves bills' },
  { label: 'AEE / JEE', icon: HardHat, login: 'aee@sherghati', hint: 'Engineer · Sherghati subdivision — reviews progress' },
  { label: 'Agency', icon: Building2, login: 'amit@shaktiinfra', hint: 'Shakti Infra Services — submits progress & bills' },
  { label: 'Admin', icon: ShieldCheck, login: 'admin', hint: 'IT Cell — users, masters, disbursement' },
]
const DEMO_PASSWORD = 'Sbpdcl@2026'
// Demo account shortcuts: always in development; in a deployed build only when VITE_DEMO=true.
const SHOW_DEMO = import.meta.env.DEV || import.meta.env.VITE_DEMO === 'true'

const NODES = [
  { x: 90, y: 120, n: 'Arrah' }, { x: 220, y: 90, n: 'Patna' }, { x: 340, y: 150, n: 'Nalanda' }, { x: 470, y: 110, n: 'Munger' },
  { x: 560, y: 170, n: 'Bhagalpur' }, { x: 260, y: 260, n: 'Gaya' }, { x: 120, y: 280, n: 'Sasaram' }, { x: 400, y: 280, n: 'Nawada' }, { x: 180, y: 360, n: 'Aurangabad' }, { x: 40, y: 220, n: 'Bhabhua' },
]
const EDGES = [[0, 1], [1, 2], [2, 3], [3, 4], [1, 5], [5, 6], [5, 7], [2, 7], [6, 8], [5, 8], [0, 6], [9, 6], [9, 0]]

function GridArt() {
  return (
    <svg viewBox="0 0 650 420" className="h-full w-full">
      <defs>
        <radialGradient id="glow"><stop offset="0%" stopColor="#ffcb47" stopOpacity=".9" /><stop offset="100%" stopColor="#ffcb47" stopOpacity="0" /></radialGradient>
        <linearGradient id="line" x1="0" x2="1"><stop offset="0%" stopColor="#38bdf8" /><stop offset="100%" stopColor="#f59e0b" /></linearGradient>
      </defs>
      {EDGES.map(([a, b], i) => (
        <g key={i}>
          <line x1={NODES[a].x} y1={NODES[a].y} x2={NODES[b].x} y2={NODES[b].y} stroke="rgba(148,163,184,.18)" strokeWidth="1.5" />
          <line x1={NODES[a].x} y1={NODES[a].y} x2={NODES[b].x} y2={NODES[b].y} stroke="url(#line)" strokeWidth="2" strokeDasharray="6 194" className="animate-flow" style={{ animationDelay: `${i * -0.37}s` }} />
        </g>
      ))}
      {NODES.map((p, i) => (
        <g key={p.n}>
          <circle cx={p.x} cy={p.y} r="22" fill="url(#glow)" opacity=".35">
            <animate attributeName="r" values="14;26;14" dur={`${3 + (i % 3)}s`} repeatCount="indefinite" />
          </circle>
          <circle cx={p.x} cy={p.y} r="5" fill="#0f1830" stroke="#ffcb47" strokeWidth="2" />
          <text x={p.x + 10} y={p.y - 9} fill="rgba(226,232,240,.6)" fontSize="11" fontFamily="Inter">{p.n}</text>
        </g>
      ))}
    </svg>
  )
}

export default function Login() {
  const { user, signIn } = useAuth()
  const nav = useNavigate()
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/'
  const [login, setLogin] = useState(SHOW_DEMO ? DEMO[0].login : '')
  const [password, setPassword] = useState(SHOW_DEMO ? DEMO_PASSWORD : '')
  const [show, setShow] = useState(false)
  const [challenge, setChallenge] = useState<{ id: string; sentTo: string; devCode?: string } | null>(null)
  const [otp, setOtp] = useState(['', '', '', '', '', ''])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const otpRefs = useRef<(HTMLInputElement | null)[]>([])

  if (user) return <Navigate to={from} replace />

  const submitCreds = async (e?: React.FormEvent) => {
    e?.preventDefault()
    setError('')
    setBusy(true)
    try {
      const r = await api.login(login.trim(), password)
      if (!r.mfaRequired) {
        signIn(r.accessToken, r.user)
        return nav(r.user.role === 'AGENCY' ? '/submit' : from)
      }
      setChallenge({ id: r.challengeId, sentTo: r.sentTo, devCode: r.devCode })
      setOtp(['', '', '', '', '', ''])
      setTimeout(() => otpRefs.current[0]?.focus(), 50)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const submitOtp = async (code = otp.join('')) => {
    if (!challenge || code.length !== 6) return
    setError('')
    setBusy(true)
    try {
      const r = await api.verifyOtp(challenge.id, code)
      signIn(r.accessToken, r.user)
      nav(r.user.role === 'AGENCY' && from === '/' ? '/submit' : from)
    } catch (err) {
      setError((err as Error).message)
      setOtp(['', '', '', '', '', ''])
      otpRefs.current[0]?.focus()
    } finally {
      setBusy(false)
    }
  }

  const setDigit = (i: number, v: string) => {
    const digits = v.replace(/\D/g, '')
    if (digits.length > 1) {
      // pasted full code
      const next = digits.slice(0, 6).padEnd(6, ' ').split('').map((c) => c.trim())
      setOtp(next)
      if (digits.length >= 6) submitOtp(digits.slice(0, 6))
      return
    }
    const next = [...otp]
    next[i] = digits
    setOtp(next)
    if (digits && i < 5) otpRefs.current[i + 1]?.focus()
    if (next.every(Boolean)) submitOtp(next.join(''))
  }

  return (
    <div className="flex min-h-screen bg-white">
      <section className="relative hidden w-[55%] overflow-hidden bg-ink-950 lg:flex lg:flex-col">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(56,189,248,.16),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(245,158,11,.18),transparent_55%)]" />
        <div className="absolute inset-0 opacity-[.07] [background-image:linear-gradient(#fff_1px,transparent_1px),linear-gradient(90deg,#fff_1px,transparent_1px)] [background-size:44px_44px]" />
        <div className="relative z-10 flex items-center gap-3 p-10">
          <Logo size={56} className="ring-2 ring-white/15" />
          <div>
            <div className="font-display text-lg font-extrabold text-white">South Bihar Power Distribution Company Ltd</div>
            <div className="text-xs text-ink-400">Government of Bihar Undertaking</div>
          </div>
        </div>
        <div className="relative z-10 px-10 pt-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-volt-500/30 bg-volt-500/10 px-3 py-1 text-xs font-medium text-volt-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-volt-400" /> Project Monitoring System
          </div>
          <h1 className="mt-5 max-w-xl font-display text-[44px] font-extrabold leading-[1.08] tracking-tight text-white">
            Every pole, every feeder,<br />
            <span className="bg-gradient-to-r from-volt-300 via-volt-400 to-grid-400 bg-clip-text text-transparent">every rupee — verified.</span>
          </h1>
          <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-ink-300">
            Agencies submit geo-tagged progress from site. SBPDCL engineers verify. Officers approve. One trusted record from field to boardroom.
          </p>
        </div>
        <div className="relative z-10 flex-1 px-6"><GridArt /></div>
        <div className="relative z-10 grid grid-cols-3 gap-px border-t border-white/10 bg-white/5">
          {[
            { t: 'Geo-tagged', l: 'Every photo checked against the site location' },
            { t: '3-step approval', l: 'Agency → Engineer → Officer' },
            { t: 'Full audit trail', l: 'Every action recorded, nothing deleted' },
          ].map((k) => (
            <div key={k.t} className="bg-ink-950/80 px-8 py-6">
              <div className="font-display text-lg font-extrabold text-white">{k.t}</div>
              <div className="mt-1 text-xs text-ink-400">{k.l}</div>
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-1 flex-col">
        <div className="flex items-center gap-3 p-6 lg:hidden">
          <Logo size={44} />
          <div className="font-display font-extrabold text-ink-900">SBPDCL · PMS</div>
        </div>
        <div className="flex flex-1 items-center justify-center px-6 py-10">
          <div className="w-full max-w-[420px] animate-rise">
            {!challenge ? (
              <>
                <Logo size={72} className="mb-5 hidden shadow-card lg:block" />
                <h2 className="font-display text-3xl font-extrabold tracking-tight text-ink-900">Welcome back</h2>
                <p className="mt-2 text-sm text-ink-500">Use your post login (e.g. <span className="font-mono">aee@sherghati</span>), email or employee ID.</p>

                {SHOW_DEMO && (
                  <div className="mt-7">
                    <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">Demo accounts</div>
                    <div className="grid grid-cols-4 gap-2 rounded-2xl bg-ink-50 p-1.5">
                      {DEMO.map(({ label, icon: Icon, login: l }) => (
                        <button key={l} type="button" onClick={() => { setLogin(l); setPassword(DEMO_PASSWORD); setError('') }}
                          className={clsx('flex flex-col items-center gap-1 rounded-xl py-2.5 text-xs font-semibold transition', login === l ? 'bg-white text-ink-900 shadow-card' : 'text-ink-400 hover:text-ink-700')}>
                          <Icon size={18} className={login === l ? 'text-volt-600' : ''} />
                          {label}
                        </button>
                      ))}
                    </div>
                    <p className="mt-2 text-center text-xs text-ink-400">{DEMO.find((d) => d.login === login)?.hint ?? 'Any seeded post, e.g. ese@gaya, jee@dobhi-1, gm.projects'}</p>
                  </div>
                )}

                <form onSubmit={submitCreds} className="mt-6 space-y-4">
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-ink-700">Login ID</label>
                    <div className="relative">
                      <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300" />
                      <input value={login} onChange={(e) => setLogin(e.target.value)} className={clsx(inputCls, '!pl-10')} autoComplete="username" placeholder="e.g. eee@bhabhua" required />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-ink-700">Password</label>
                    <div className="relative">
                      <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-300" />
                      <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} className={clsx(inputCls, '!px-10')} autoComplete="current-password" required />
                      <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-400 hover:text-ink-700" aria-label="Toggle password">
                        {show ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    <p className="mt-1.5 text-xs text-ink-400">Forgot your password? Contact the IT Cell to reset it.</p>
                  </div>
                  {error && <div className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
                  <button disabled={busy} className="group flex w-full items-center justify-center gap-2 rounded-xl bg-ink-900 py-3 text-sm font-semibold text-white shadow-lg shadow-ink-900/20 transition hover:bg-ink-800 disabled:opacity-60">
                    {busy ? <Loader2 size={16} className="animate-spin" /> : <>Continue <ArrowRight size={16} className="transition group-hover:translate-x-0.5" /></>}
                  </button>
                </form>
              </>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); submitOtp() }}>
                <div className="mb-6 grid h-14 w-14 place-items-center rounded-2xl bg-volt-50 text-volt-600"><KeyRound size={26} /></div>
                <h2 className="font-display text-3xl font-extrabold tracking-tight text-ink-900">Verify it's you</h2>
                <p className="mt-2 text-sm text-ink-500">Enter the 6-digit code sent to <b className="text-ink-700">{challenge.sentTo}</b>. It expires in 5 minutes.</p>
                <div className="mt-8 flex justify-between gap-2">
                  {otp.map((d, i) => (
                    <input
                      key={i}
                      ref={(el) => (otpRefs.current[i] = el)}
                      value={d}
                      inputMode="numeric"
                      autoComplete={i === 0 ? 'one-time-code' : 'off'}
                      onChange={(e) => setDigit(i, e.target.value)}
                      onKeyDown={(e) => e.key === 'Backspace' && !d && i > 0 && otpRefs.current[i - 1]?.focus()}
                      className="h-14 w-full rounded-xl border border-ink-200 text-center font-display text-xl font-bold text-ink-900 focus:border-volt-500 focus:outline-none focus:ring-4 focus:ring-volt-500/15"
                    />
                  ))}
                </div>
                {challenge.devCode && (
                  <p className="mt-3 rounded-lg bg-volt-50 px-3 py-2 text-xs text-volt-700">
                    Dev mode: SMS is not connected yet. Your code is <button type="button" className="font-mono font-bold underline" onClick={() => setDigit(0, challenge.devCode!)}>{challenge.devCode}</button>
                  </p>
                )}
                {error && <div className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
                <button disabled={busy} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-ink-900 py-3 text-sm font-semibold text-white hover:bg-ink-800 disabled:opacity-60">
                  {busy ? <Loader2 size={16} className="animate-spin" /> : 'Verify & sign in'}
                </button>
                <div className="mt-4 flex justify-between text-sm">
                  <button type="button" onClick={() => { setChallenge(null); setError('') }} className="font-medium text-ink-500 hover:text-ink-900">← Back</button>
                  <button type="button" onClick={() => submitCreds()} disabled={busy} className="font-semibold text-grid-600 hover:underline">Send a new code</button>
                </div>
              </form>
            )}

            <div className="mt-10 flex items-start gap-3 rounded-2xl border border-ink-100 bg-ink-50/60 p-4">
              <ShieldCheck size={18} className="mt-0.5 shrink-0 text-green-600" />
              <p className="text-xs leading-relaxed text-ink-500">
                This is a restricted Government system. Access is limited to authorised SBPDCL personnel and empanelled agencies. All activity is monitored and logged under the IT Act, 2000.
              </p>
            </div>
          </div>
        </div>
        <div className="px-6 pb-6 text-center text-xs text-ink-400">
          © {new Date().getFullYear()} SBPDCL · <a href="https://www.sbpdcl.co.in" className="hover:text-ink-700">sbpdcl.co.in</a> · Helpdesk 1912
        </div>
      </section>
    </div>
  )
}

export const cr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`
/** Rupee amount shown the way Indian accounts read it: ₹4.25 Cr / ₹38.6 lakh / ₹85,000 */
export const inr = (rupees: number) =>
  rupees >= 1e7 ? `₹${(rupees / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`
  : rupees >= 1e5 ? `₹${(rupees / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 2 })} lakh`
  : `₹${rupees.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
export const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
export const pct = (n: number) => `${Math.round(n)}%`
export const date = (s: string) => new Date(s).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
export const dateTime = (s: string) =>
  new Date(s).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

export function ago(s: string, now = new Date()) {
  const d = Math.round((now.getTime() - new Date(s).getTime()) / 86400000)
  if (d <= 0) return 'today'
  if (d === 1) return 'yesterday'
  return `${d} days ago`
}

/** Today's date (YYYY-MM-DD) on the user's own clock, for date inputs. */
export const today = () => new Date().toLocaleDateString('en-CA')

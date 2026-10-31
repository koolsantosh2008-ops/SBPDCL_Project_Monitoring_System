import type { BillStatus, ProjectStatus, Quality, SubmissionStatus } from './types'

export const QUALITY: Record<Quality, { label: string; chip: string; color: string }> = {
  GOOD: { label: 'Good', chip: 'bg-green-50 text-green-700 ring-green-600/20', color: '#16a34a' },
  SATISFACTORY: { label: 'Satisfactory', chip: 'bg-sky-50 text-sky-700 ring-sky-600/20', color: '#0284c7' },
  UNSATISFACTORY: { label: 'Unsatisfactory', chip: 'bg-red-50 text-red-700 ring-red-600/20', color: '#dc2626' },
}

// Validated data-viz palette (dataviz reference instance). Categorical slots are
// assigned in fixed order; status colours are reserved for status only.
export const SERIES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948']
export const STATUS_HEX = { good: '#0ca30c', warning: '#fab219', serious: '#ec835a', critical: '#d03b3b' }
export const AXIS = { grid: '#e9edf4', tick: '#7587a8' }

export const PROJECT_STATUS: Record<ProjectStatus, { label: string; color: string; chip: string }> = {
  ON_TRACK: { label: 'On track', color: STATUS_HEX.good, chip: 'bg-green-50 text-green-700 ring-green-600/20' },
  AT_RISK: { label: 'At risk', color: STATUS_HEX.warning, chip: 'bg-amber-50 text-amber-700 ring-amber-600/25' },
  DELAYED: { label: 'Delayed', color: STATUS_HEX.critical, chip: 'bg-red-50 text-red-700 ring-red-600/20' },
  COMPLETED: { label: 'Completed', color: '#52648a', chip: 'bg-ink-100 text-ink-700 ring-ink-600/20' },
  NOT_STARTED: { label: 'Not started', color: '#a9b6cf', chip: 'bg-ink-50 text-ink-500 ring-ink-400/20' },
  ON_HOLD: { label: 'On hold', color: '#7587a8', chip: 'bg-ink-50 text-ink-600 ring-ink-400/30' },
}

export const SUBMISSION_STATUS: Record<SubmissionStatus, { label: string; chip: string }> = {
  SUBMITTED: { label: 'With engineer', chip: 'bg-sky-50 text-sky-700 ring-sky-600/20' },
  VERIFIED: { label: 'Verified · with officer', chip: 'bg-teal-50 text-teal-700 ring-teal-600/20' },
  RETURNED: { label: 'Returned', chip: 'bg-amber-50 text-amber-700 ring-amber-600/25' },
  APPROVED: { label: 'Approved', chip: 'bg-green-50 text-green-700 ring-green-600/20' },
  REJECTED: { label: 'Rejected', chip: 'bg-red-50 text-red-700 ring-red-600/20' },
}

export const BILL_STATUS: Record<BillStatus, { label: string; chip: string }> = {
  SUBMITTED: { label: 'With engineer', chip: 'bg-sky-50 text-sky-700 ring-sky-600/20' },
  VERIFIED: { label: 'Verified · with officer', chip: 'bg-teal-50 text-teal-700 ring-teal-600/20' },
  RETURNED: { label: 'Returned', chip: 'bg-amber-50 text-amber-700 ring-amber-600/25' },
  APPROVED: { label: 'Approved · to disburse', chip: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20' },
  REJECTED: { label: 'Rejected', chip: 'bg-red-50 text-red-700 ring-red-600/20' },
  PAID: { label: 'Disbursed', chip: 'bg-green-50 text-green-700 ring-green-600/20' },
}

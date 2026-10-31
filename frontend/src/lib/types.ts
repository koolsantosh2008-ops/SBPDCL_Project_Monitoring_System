// Shapes returned by the Fastify API (backend/src/routes/*).

export type Role = 'AGENCY' | 'ENGINEER' | 'OFFICER' | 'ADMIN'

export interface User {
  id: string
  loginId: string
  email: string | null
  name: string
  designation: string | null
  role: Role
  mobile: string | null
  agencyId: string | null
  agencyName: string | null
  circleId: number | null
  divisionId: number | null
  subdivisionId: number | null
  sectionId: number | null
  officeName: string | null // "Sherghati division"; null = HQ / all
  mfaEnabled: boolean
}

export interface AdminUser extends User {
  employeeId: string | null
  isActive: boolean
  isLocked: boolean
  lastLoginAt: string | null
  mappedProjects: number
}

export type ProjectStatus = 'ON_TRACK' | 'AT_RISK' | 'DELAYED' | 'COMPLETED' | 'NOT_STARTED' | 'ON_HOLD'
export type Quality = 'GOOD' | 'SATISFACTORY' | 'UNSATISFACTORY'
export type SubmissionStatus = 'SUBMITTED' | 'VERIFIED' | 'RETURNED' | 'APPROVED' | 'REJECTED'
export type BillStatus = 'SUBMITTED' | 'VERIFIED' | 'RETURNED' | 'APPROVED' | 'REJECTED' | 'PAID'

// Office tree: circle → division → subdivision → section
export interface OfficeCircle {
  id: number
  code: string
  name: string
  divisions: { id: number; name: string; subdivisions: { id: number; name: string; sections: { id: number; name: string }[] }[] }[]
}

export interface Scheme {
  id: number
  code: string
  shortName: string
  projectPrefix: string
  name: string
  funding: 'CENTRAL' | 'STATE' | 'INTERNAL' | 'OTHER'
  nodalAgency: string | null
  description: string | null
  startYear: number | null
  endYear: number | null
  isActive: boolean
  projectCount: number
  sanctionedCr: number
  awardedCr: number
  spentCr: number
  physical: number
  planned: number
  delayed: number
  completed: number
}

export interface Agency {
  id: string
  name: string
  gstin: string | null
  contactPerson: string | null
  email: string | null
  phone: string | null
  address: string | null
  isActive: boolean
  projectCount: number
  awardedCr: number
  paidCr: number
  avgPhysical: number
  avgSlippage: number
  returnedCount: number
  submissionCount: number
  userCount: number
}

/** One milestone in a template. weight = points (total 100); startPct/endPct = timeline share. */
export interface TemplateMilestone { name: string; weight: number; startPct: number; endPct: number; criteria: string | null }

export interface Category {
  id: number
  name: string
  description: string | null
  milestones: TemplateMilestone[]
  isActive: boolean
  updatedAt: string
  updatedBy: string
  projectCount: number
}

export interface PlanRevision {
  id: number
  at: string
  reason: string
  by: string
  loginId: string
  targetBefore: string | null
  targetAfter: string | null
  before: { id: string | null; name: string; weight: number; plannedStart: string; plannedEnd: string; criteria: string | null }[]
  after: { id: string | null; name: string; weight: number; plannedStart: string; plannedEnd: string; criteria: string | null }[]
}

export interface Project {
  id: string
  code: string
  name: string
  category: string
  schemeId: number
  schemeCode: string
  scheme: string
  schemeName: string
  circleId: number
  circle: string
  divisionId: number
  division: string
  agencyId: string
  agencyName: string
  sanctionedCr: number
  awardedCr: number
  spentCr: number // disbursed
  approvedBillsCr: number
  pendingBillsCr: number
  startDate: string
  targetDate: string
  physical: number
  planned: number
  status: ProjectStatus
  lifecycle: string
  updatedAt: string
  siteCount: number
  district: string | null // of the first site
  lat: number | null
  lng: number | null
}

export interface Milestone {
  id: string
  seq: number
  name: string
  weight: number
  plannedStart: string
  plannedEnd: string
  actualEnd: string | null
  progress: number // across sites
  mediaCount: number
  criteria: string | null
  hasHistory: boolean // has progress updates → cannot be removed
}

export interface Site {
  id: string
  seq: number
  name: string
  lat: number
  lng: number
  geofenceM: number
  weight: number
  physical: number
  sectionId: number
  section: string
  subdivision: string
  division: string
  circle: string
  district: string
  progress: Record<string, number> // milestoneId → %
}

export interface ProjectDetail extends Project {
  description: string | null
  loaNumber: string | null
  loaDate: string | null
  loaUrl: string | null
  mediaCount: number
  inspectionCount: number
  latestQuality: Quality | null
  eeeLogins: string | null
  milestones: Milestone[]
  sites: Site[]
}

export interface MapSite {
  id: string
  name: string
  lat: number
  lng: number
  physical: number
  section: string
  subdivision: string
  division: string
  projectId: string
  projectCode: string
  projectName: string
  scheme: string
  status: ProjectStatus
  planned: number
  valueCr: number
}

export interface MediaItem {
  id: string
  kind: 'PHOTO' | 'VIDEO' | 'DOCUMENT'
  caption: string | null
  mime: string
  bytes: number
  takenAt: string | null
  uploadedAt: string
  lat: number | null
  lng: number | null
  milestoneId: string | null
  submissionId: string | null
  siteId: string | null
  originalName: string | null
  url: string
}

export interface Inspection {
  id: string
  date: string
  outcome: Quality
  photos: MediaItem[]
  notes: string
  inspector: string
  designation: string | null
  site: string | null
}

export interface Submission {
  id: string
  ref: string
  status: SubmissionStatus
  version: number
  remarks: string
  source: 'FIELD' | 'IMPORT'
  previousProgress: number
  reportedProgress: number
  geoMatch: boolean | null
  reviewMode: 'SITE_VISIT' | 'DESK' | null
  submittedAt: string
  updatedAt: string
  projectId: string
  projectCode: string
  projectName: string
  scheme: string
  siteId: string
  siteName: string
  section: string
  subdivision: string
  division: string
  circle: string
  milestoneId: string
  milestoneName: string
  agencyId: string
  agencyName: string
  submittedBy: string
  reviewedBy: string | null
  reviewerLogin: string | null
  approvedBy: string | null
  quality: Quality | null
  mediaCount: number
}

export interface TrailEntry {
  at: string
  from: string | null
  to: string
  remark: string | null
  amount?: number | null
  by: string
  designation: string | null
  loginId: string
}

export interface SubmissionDetail extends Submission {
  siteLat: number
  siteLng: number
  geofenceM: number
  trail: TrailEntry[]
  media: MediaItem[]
  reviewMedia: MediaItem[]
  allowedActions: SubmissionStatus[]
}

export interface Bill {
  id: string
  ref: string
  status: BillStatus
  version: number
  agencyBillNo: string
  billDate: string
  periodFrom: string | null
  periodTo: string | null
  description: string
  source: 'FIELD' | 'IMPORT'
  amountClaimed: number
  amountVerified: number | null
  amountApproved: number | null
  amountPaid: number | null
  paymentRef: string | null
  paidOn: string | null
  submittedAt: string
  updatedAt: string
  projectId: string
  projectCode: string
  projectName: string
  scheme: string
  agencyName: string
  division: string
  submittedBy: string
  documentCount: number
}

export interface BillDetail extends Bill {
  trail: TrailEntry[]
  documents: MediaItem[]
  finance: { awarded: number; workDone: number; approved: number; paid: number; physical: number } // ₹ rupees
  allowedActions: BillStatus[]
}

export interface Dashboard {
  kpis: {
    projectCount: number; completed: number; siteCount: number
    sanctionedCr: number; awardedCr: number; spentCr: number; approvedBillsCr: number; pendingBillsCr: number; workDoneCr: number
    physical: number; planned: number
    pendingReviews: number; oldestReviewDays: number | null; progressToApprove: number; billsToVerify: number; billsToApprove: number; billsToPay: number; toPayCr: number
  }
  byStatus: { status: ProjectStatus; count: number }[]
  byCircle: ({ id: number; circle: string; total: number; physical: number; financial: number } & Record<ProjectStatus, number>)[]
  byScheme: { id: number; code: string; scheme: string; projects: number; sanctioned: number; awarded: number; spent: number; physical: number; planned: number }[]
  monthly: { month: string; planned: number; actual: number; paid: number; submissions: number; approved: number }[]
  delayed: Project[]
  recent: { id: string; ref: string; status: SubmissionStatus; submittedAt: string; delta: number; siteName: string; projectId: string; projectName: string; agencyName: string }[]
  recentProjects: Project[]
  quality: { quality: Quality; count: number }[]
  issues: { quality: Quality; at: string; source: string; projectId: string; projectName: string; site: string | null; note: string }[]
}

export interface AuditRow {
  id: number
  at: string
  action: string
  entity: string
  entityId: string
  actorRole: Role | null
  actorName: string | null
  actorLogin: string | null
  ip: string | null
}

export interface MilestoneDraft {
  id?: string
  name: string
  weight: number
  plannedStart: string
  plannedEnd: string
  criteria?: string | null
}

export interface SiteDraft {
  name: string
  sectionId: number
  districtId: number
  lat: number
  lng: number
  geofenceM?: number
  weight?: number
}

export interface NewProject {
  name: string
  category: string
  description?: string | null
  schemeId: number
  divisionId: number
  agencyId: string
  loaNumber: string
  loaDate: string
  sanctionedCr: number
  awardedCr: number
  startDate: string
  targetDate: string
  sites: SiteDraft[]
  milestones: MilestoneDraft[]
}

export interface ImportResult {
  committed: boolean
  total: number
  valid: number
  failed: number
  orphanSiteRows: number[]
  rows: { row: number; ref: string; name: string; scheme: string; sites: number; code?: string; ok: boolean; errors: string[] }[]
}

export type OfficeLevel = 'HQ' | 'CIRCLE' | 'DIVISION' | 'SUBDIVISION' | 'SECTION'

// HTTP client for the Fastify API. The access token lives in memory only; the
// refresh token is an httpOnly cookie the browser sends to /api/v1/auth/*.
import type {
  AdminUser, Agency, AuditRow, Bill, BillDetail, BillStatus, Category, Dashboard, ImportResult, Inspection, MapSite, MediaItem, MilestoneDraft, NewProject, PlanRevision,
  OfficeCircle, OfficeLevel, Project, ProjectDetail, Role, Scheme, SiteDraft, Submission, SubmissionDetail, SubmissionStatus, Quality, User,
} from './types'

const BASE = '/api/v1'
let accessToken: string | null = null
let onSessionExpired: () => void = () => {}

export const setAccessToken = (t: string | null) => (accessToken = t)
export const setSessionExpiredHandler = (fn: () => void) => (onSessionExpired = fn)

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message)
  }
}

let refreshing: Promise<boolean> | null = null
async function refresh() {
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'same-origin' })
    .then(async (r) => {
      if (!r.ok) return false
      accessToken = (await r.json()).accessToken
      return true
    })
    .finally(() => (refreshing = null))
  return refreshing
}

async function request<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
  const isForm = body instanceof FormData
  const res = await fetch(BASE + path, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  })
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refresh()) return request<T>(method, path, body, false)
    onSessionExpired()
  }
  if (!res.ok) {
    const e = await res.json().catch(() => ({}))
    throw new ApiError(res.status, e.code ?? 'ERROR', e.message ?? `Request failed (${res.status})`)
  }
  return res.json() as Promise<T>
}

const get = <T>(p: string) => request<T>('GET', p)
const post = <T>(p: string, b?: unknown) => request<T>('POST', p, b ?? {})
const patch = <T>(p: string, b: unknown) => request<T>('PATCH', p, b)
const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]))
  return s.toString() ? `?${s}` : ''
}

export type LoginResult =
  | { mfaRequired: true; challengeId: string; sentTo: string; devCode?: string }
  | { mfaRequired: false; accessToken: string; user: User }

export interface ReportFilter { projectId?: string; schemeId?: number; divisionId?: number; sectionId?: number }
export interface ProjectQuery extends ReportFilter { q?: string; circleId?: number; agencyId?: string; status?: string; sort?: string; page?: number; pageSize?: number }

export type UploadMeta = { projectId: string; siteId?: string; milestoneId?: string; caption?: string; lat?: number; lng?: number; accuracy?: number; purpose?: 'LOA' }

export const api = {
  // auth
  login: (login: string, password: string) => post<LoginResult>('/auth/login', { login, password }),
  verifyOtp: (challengeId: string, code: string) => post<{ accessToken: string; user: User }>('/auth/otp', { challengeId, code }),
  restore: async () => ((await refresh()) ? get<User>('/auth/me') : null),
  logout: () => post('/auth/logout'),
  changePassword: (current: string, next: string) => post('/auth/change-password', { current, next }),

  // reference data
  offices: () => get<OfficeCircle[]>('/offices'),
  districts: () => get<{ id: number; name: string }[]>('/districts'),
  categories: (all = false) => get<Category[]>(`/categories${all ? '?all=true' : ''}`),
  createCategory: (b: Omit<Category, 'id' | 'updatedAt' | 'updatedBy' | 'projectCount'>) => post<{ id: number }>('/categories', b),
  updateCategory: (id: number, b: Omit<Category, 'id' | 'updatedAt' | 'updatedBy' | 'projectCount'>) => request<{ ok: true }>('PUT', `/categories/${id}`, b),
  schemes: () => get<Scheme[]>('/schemes'),
  createScheme: (b: Record<string, unknown>) => post<{ id: number }>('/schemes', b),
  agencies: () => get<Agency[]>('/agencies'),
  createAgency: (b: Record<string, unknown>) => post<{ id: string }>('/agencies', b),
  updateAgency: (id: string, b: Record<string, unknown>) => patch(`/agencies/${id}`, b),

  // projects
  projects: (f: ProjectQuery = {}) => get<{ items: Project[]; total: number; sanctionedCr: number }>(`/projects${qs({ ...f })}`),
  project: (id: string) => get<ProjectDetail>(`/projects/${id}`),
  projectCurve: (id: string) => get<{ label: string; planned: number; actual: number | null }[]>(`/projects/${id}/curve`),
  projectMedia: (id: string) => get<MediaItem[]>(`/projects/${id}/media`),
  projectInspections: (id: string) => get<Inspection[]>(`/projects/${id}/inspections`),
  createInspection: (b: { projectId: string; siteId?: string; inspectedOn: string; outcome: Quality; notes: string; mediaIds: string[] }) => post<{ id: string }>('/inspections', b),
  sites: () => get<MapSite[]>('/sites'),
  createProject: (b: NewProject) => post<{ id: string; code: string }>('/projects', b),
  addSite: (projectId: string, b: SiteDraft) => post<{ id: string }>(`/projects/${projectId}/sites`, b),
  planRevisions: (id: string) => get<PlanRevision[]>(`/projects/${id}/plan-revisions`),
  reviseMilestones: (id: string, b: { reason: string; targetDate?: string; milestones: MilestoneDraft[] }) => request<{ ok: true }>('PUT', `/projects/${id}/milestones`, b),
  updateProject: (id: string, b: Partial<{ name: string; sanctionedCr: number; awardedCr: number; targetDate: string; lifecycle: string; loaNumber: string; loaDate: string }>) => patch(`/projects/${id}`, b),
  downloadImportTemplate: async () => {
    const res = await fetch(`${BASE}/projects/import/template`, { headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} })
    if (!res.ok) throw new ApiError(res.status, 'ERROR', 'Could not download the template')
    const url = URL.createObjectURL(await res.blob())
    const a = Object.assign(document.createElement('a'), { href: url, download: 'SBPDCL-project-import-template.xlsx' })
    a.click()
    URL.revokeObjectURL(url)
  },
  importProjects: (file: File, commit: boolean) => {
    const fd = new FormData()
    fd.append('file', file)
    return request<ImportResult>('POST', `/projects/import?commit=${commit}`, fd)
  },

  dashboard: (f: ReportFilter = {}) => get<Dashboard>(`/dashboard${qs({ ...f })}`),

  // progress workflow
  submissions: (f: { status?: SubmissionStatus[]; open?: boolean; projectId?: string; siteId?: string; source?: 'FIELD' | 'IMPORT'; limit?: number } = {}) =>
    get<Submission[]>(`/submissions${qs({ status: f.status?.join(','), open: f.open, projectId: f.projectId, siteId: f.siteId, source: f.source, limit: f.limit })}`),
  submissionCounts: () => get<Record<SubmissionStatus, number>>('/submissions/counts'),
  submission: (id: string) => get<SubmissionDetail>(`/submissions/${id}`),
  createSubmission: (b: { projectId: string; siteId: string; milestoneId: string; reportedProgress: number; remarks: string; mediaIds: string[] }) =>
    post<{ id: string; ref: string }>('/submissions', b),
  transition: (id: string, b: { to: SubmissionStatus; version: number; remark?: string; reviewMode?: 'SITE_VISIT' | 'DESK'; quality?: Quality; reviewMediaIds?: string[]; reportedProgress?: number; remarks?: string; mediaIds?: string[] }) =>
    post<{ ok: true }>(`/submissions/${id}/transition`, b),

  // bills
  bills: (f: { status?: BillStatus[]; projectId?: string; limit?: number } = {}) => get<Bill[]>(`/bills${qs({ status: f.status?.join(','), projectId: f.projectId, limit: f.limit })}`),
  billCounts: () => get<Record<BillStatus, number>>('/bills/counts'),
  bill: (id: string) => get<BillDetail>(`/bills/${id}`),
  createBill: (b: { projectId: string; agencyBillNo: string; billDate: string; periodFrom?: string; periodTo?: string; description: string; amountClaimed: number; documentIds: string[] }) =>
    post<{ id: string; ref: string }>('/bills', b),
  billTransition: (id: string, b: { to: BillStatus; version: number; remark?: string; amountVerified?: number; amountApproved?: number; amountPaid?: number; paymentRef?: string; paidOn?: string; amountClaimed?: number; documentIds?: string[] }) =>
    post<{ ok: true }>(`/bills/${id}/transition`, b),

  uploadMedia: (file: File, meta: UploadMeta) => {
    const fd = new FormData()
    // Text fields must precede the file part (the server reads them before streaming the file).
    Object.entries({ ...meta, takenAt: new Date(file.lastModified || Date.now()).toISOString() }).forEach(([k, v]) => v !== undefined && fd.append(k, String(v)))
    fd.append('file', file)
    return request<{ id: string; url: string; bytes: number }>('POST', '/media', fd)
  },
  deleteMedia: (id: string) => request('DELETE', `/media/${id}`),

  // admin
  users: () => get<AdminUser[]>('/users'),
  createUser: (b: { loginId: string; name: string; role: Role; designation?: string; mobile?: string; email?: string; agencyId?: string | null; office?: { level: OfficeLevel; id?: number | null }; employeeId?: string }) =>
    post<{ id: string; temporaryPassword: string }>('/users', b),
  updateUser: (id: string, b: Partial<{ name: string; mobile: string; designation: string; email: string; isActive: boolean; mfaEnabled: boolean }>) => patch(`/users/${id}`, b),
  resetPassword: (id: string) => post<{ temporaryPassword: string }>(`/users/${id}/reset-password`),
  userProjects: (id: string) => get<{ restricted: boolean; candidates: { id: string; code: string; name: string; scheme: string; siteCount: number; mapped: boolean }[] }>(`/users/${id}/projects`),
  setUserProjects: (id: string, projectIds: string[]) => request<{ restricted: boolean; count: number }>('PUT', `/users/${id}/projects`, { projectIds }),
  audit: (limit = 100) => get<AuditRow[]>(`/audit${qs({ limit })}`),
}

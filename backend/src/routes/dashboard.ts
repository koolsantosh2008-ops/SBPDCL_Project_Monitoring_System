import type { FastifyInstance } from 'fastify'
import { one, Params, q } from '../db.js'
import { authenticate, projectScope, siteScope } from '../lib/auth.js'
import { PROJECT_COLS, PROJECT_FROM, ReportFilter, reportFilter } from './projects.js'

// Everything the dashboard needs in one round trip, all within the caller's scope.
export default async function dashboardRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authenticate)

  app.get('/dashboard', async (req) => {
    const f = ReportFilter.parse(req.query)
    const p = new Params()
    const scope = [projectScope(req.user, p), ...reportFilter(f, p)].join(' AND ')
    const v = p.values
    const scopedFrom = (cond: string) => `SELECT p.*, dv.circle_id, m.physical, m.planned, m.status, f.paid_cr, f.approved_cr, f.pending_cr
                    FROM projects p JOIN divisions dv ON dv.id = p.division_id
                    JOIN project_metrics m ON m.project_id = p.id JOIN project_finance f ON f.project_id = p.id
                    WHERE ${cond}`
    const scoped = scopedFrom(scope)
    // Queries that also filter by the engineer's own sites need their own parameter list.
    const p2 = new Params()
    const scope2 = [projectScope(req.user, p2), ...reportFilter(f, p2)].join(' AND ')
    const siteCond = siteScope(req.user, p2, 'st')
    const v2 = p2.values

    // Quality of work: engineers' ratings on verified progress, plus inspections.
    const ratings = (scopeSql: string) => `
      SELECT s.quality, s.reviewed_at AS at, 'Progress check' AS source, p.id AS "projectId", p.name AS "projectName", st.name AS site, s.remarks AS note
      FROM submissions s JOIN projects p ON p.id = s.project_id JOIN project_sites st ON st.id = s.site_id
      WHERE s.quality IS NOT NULL AND ${scopeSql}
      UNION ALL
      SELECT i.outcome, i.inspected_on + i.created_at::time, 'Inspection', p.id, p.name, st.name, i.notes
      FROM inspections i JOIN projects p ON p.id = i.project_id LEFT JOIN project_sites st ON st.id = i.site_id
      WHERE ${scopeSql}`

    const [kpis, byStatus, byCircle, byScheme, monthly, delayed, recent, recentProjects, quality, issues] = await Promise.all([
      one(
        `WITH x AS (${scopedFrom(scope2)})
         SELECT COUNT(*)::int AS "projectCount",
                COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
                (SELECT COUNT(*)::int FROM project_sites WHERE project_id IN (SELECT id FROM x)) AS "siteCount",
                COALESCE(SUM(sanctioned_cr), 0) AS "sanctionedCr",
                COALESCE(SUM(awarded_cr), 0) AS "awardedCr",
                COALESCE(SUM(paid_cr), 0) AS "spentCr",
                COALESCE(SUM(approved_cr), 0) AS "approvedBillsCr",
                COALESCE(SUM(pending_cr), 0) AS "pendingBillsCr",
                COALESCE(ROUND(SUM(awarded_cr * physical) / 100, 2), 0) AS "workDoneCr",
                COALESCE(ROUND(SUM(sanctioned_cr * physical) / NULLIF(SUM(sanctioned_cr), 0), 1), 0) AS physical,
                COALESCE(ROUND(SUM(sanctioned_cr * planned) / NULLIF(SUM(sanctioned_cr), 0), 1), 0) AS planned,
                (SELECT COUNT(*)::int FROM submissions s JOIN project_sites st ON st.id = s.site_id
                   WHERE s.project_id IN (SELECT id FROM x) AND s.status = 'SUBMITTED' AND ${siteCond}) AS "pendingReviews",
                (SELECT EXTRACT(DAY FROM now() - MIN(s.submitted_at))::int FROM submissions s JOIN project_sites st ON st.id = s.site_id
                   WHERE s.project_id IN (SELECT id FROM x) AND s.status = 'SUBMITTED' AND ${siteCond}) AS "oldestReviewDays",
                (SELECT COUNT(*)::int FROM submissions s WHERE s.project_id IN (SELECT id FROM x) AND s.status = 'VERIFIED') AS "progressToApprove",
                (SELECT COUNT(*)::int FROM bills b WHERE b.project_id IN (SELECT id FROM x) AND b.status = 'SUBMITTED') AS "billsToVerify",
                (SELECT COUNT(*)::int FROM bills b WHERE b.project_id IN (SELECT id FROM x) AND b.status = 'VERIFIED') AS "billsToApprove",
                (SELECT COUNT(*)::int FROM bills b WHERE b.project_id IN (SELECT id FROM x) AND b.status = 'APPROVED') AS "billsToPay",
                (SELECT COALESCE(SUM(amount_approved), 0) / 1e7 FROM bills b WHERE b.project_id IN (SELECT id FROM x) AND b.status = 'APPROVED') AS "toPayCr"
         FROM x`, v2),
      q(`WITH x AS (${scoped}) SELECT status, COUNT(*)::int AS count FROM x GROUP BY status`, v),
      q(`WITH x AS (${scoped})
         SELECT c.id, c.name AS circle, COUNT(x.id)::int AS total,
                COUNT(x.id) FILTER (WHERE x.status = 'ON_TRACK')::int AS "ON_TRACK",
                COUNT(x.id) FILTER (WHERE x.status = 'AT_RISK')::int AS "AT_RISK",
                COUNT(x.id) FILTER (WHERE x.status = 'DELAYED')::int AS "DELAYED",
                COUNT(x.id) FILTER (WHERE x.status = 'COMPLETED')::int AS "COMPLETED",
                COUNT(x.id) FILTER (WHERE x.status = 'NOT_STARTED')::int AS "NOT_STARTED",
                COALESCE(ROUND(SUM(x.sanctioned_cr * x.physical) / NULLIF(SUM(x.sanctioned_cr), 0), 1), 0) AS physical,
                COALESCE(ROUND(SUM(x.paid_cr) * 100 / NULLIF(SUM(x.awarded_cr), 0), 1), 0) AS financial
         FROM circles c JOIN x ON x.circle_id = c.id GROUP BY c.id ORDER BY c.name`, v),
      q(`WITH x AS (${scoped})
         SELECT s.id, s.code, s.short_name AS scheme, COUNT(x.id)::int AS projects,
                COALESCE(SUM(x.sanctioned_cr), 0) AS sanctioned, COALESCE(SUM(x.awarded_cr), 0) AS awarded, COALESCE(SUM(x.paid_cr), 0) AS spent,
                COALESCE(ROUND(SUM(x.sanctioned_cr * x.physical) / NULLIF(SUM(x.sanctioned_cr), 0), 1), 0) AS physical,
                COALESCE(ROUND(SUM(x.sanctioned_cr * x.planned) / NULLIF(SUM(x.sanctioned_cr), 0), 1), 0) AS planned
         FROM schemes s JOIN x ON x.scheme_id = s.id GROUP BY s.id ORDER BY sanctioned DESC`, v),
      // S-curve (₹ Cr of work at awarded value): planned from milestone dates, actual from approvals; plus cumulative paid.
      q(`WITH x AS (${scoped}),
              sw AS (SELECT project_id, SUM(weight) AS total FROM project_sites WHERE project_id IN (SELECT id FROM x) GROUP BY project_id),
              months AS (
                SELECT gs::date AS m, (gs + interval '1 month - 1 day')::date AS d
                FROM generate_series(date_trunc('month', CURRENT_DATE) - interval '11 months', date_trunc('month', CURRENT_DATE), interval '1 month') gs)
         SELECT to_char(mo.m, 'Mon') AS month,
                ROUND(COALESCE((SELECT SUM(x.awarded_cr * ms.weight / 100 *
                         LEAST(1, GREATEST(0, (mo.d - ms.planned_start)::numeric / NULLIF(ms.planned_end - ms.planned_start, 0))))
                       FROM x JOIN milestones ms ON ms.project_id = x.id), 0), 1) AS planned,
                ROUND(COALESCE((SELECT SUM(x.awarded_cr * ms.weight / 100 * (s.reported_progress - s.previous_progress) / 100 * st.weight / sw.total)
                       FROM submissions s JOIN x ON x.id = s.project_id JOIN milestones ms ON ms.id = s.milestone_id
                       JOIN project_sites st ON st.id = s.site_id JOIN sw ON sw.project_id = x.id
                       WHERE s.status = 'APPROVED' AND COALESCE(s.approved_at, s.reviewed_at)::date <= mo.d), 0), 1) AS actual,
                ROUND(COALESCE((SELECT SUM(b.amount_paid) / 1e7 FROM bills b JOIN x ON x.id = b.project_id
                       WHERE b.status = 'PAID' AND b.paid_on <= mo.d), 0), 1) AS paid,
                (SELECT COUNT(*) FROM submissions s JOIN x ON x.id = s.project_id
                  WHERE s.source = 'FIELD' AND s.submitted_at >= mo.m AND s.submitted_at < mo.d + 1)::int AS submissions,
                (SELECT COUNT(*) FROM submissions s JOIN x ON x.id = s.project_id
                  WHERE s.source = 'FIELD' AND s.status = 'APPROVED' AND COALESCE(s.approved_at, s.reviewed_at) >= mo.m AND COALESCE(s.approved_at, s.reviewed_at) < mo.d + 1)::int AS approved
         FROM months mo ORDER BY mo.m`, v),
      q(`SELECT ${PROJECT_COLS} ${PROJECT_FROM} WHERE ${scope} AND m.status = 'DELAYED'
         ORDER BY (m.planned - m.physical) DESC LIMIT 5`, v),
      q(`SELECT s.id, s.ref, s.status, s.submitted_at AS "submittedAt",
                s.reported_progress - s.previous_progress AS delta, st.name AS "siteName",
                p.id AS "projectId", p.name AS "projectName", a.name AS "agencyName"
         FROM submissions s JOIN projects p ON p.id = s.project_id JOIN project_sites st ON st.id = s.site_id
         JOIN agencies a ON a.id = p.agency_id
         WHERE ${scope2} AND ${siteCond} AND s.source = 'FIELD' ORDER BY s.submitted_at DESC LIMIT 8`, v2),
      q(`SELECT ${PROJECT_COLS} ${PROJECT_FROM} WHERE ${scope} ORDER BY p.updated_at DESC LIMIT 6`, v),
      q(`SELECT quality, COUNT(*)::int AS count FROM (${ratings(scope)}) r GROUP BY quality`, v),
      q(`SELECT * FROM (${ratings(scope)}) r WHERE quality = 'UNSATISFACTORY' ORDER BY at DESC LIMIT 5`, v),
    ])
    return { kpis, byStatus, byCircle, byScheme, monthly, delayed, recent, recentProjects, quality, issues }
  })
}

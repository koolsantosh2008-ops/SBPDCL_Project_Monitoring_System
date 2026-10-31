import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import type { ReactNode } from 'react'
import { useAuth } from '@/lib/auth'
import type { Role } from '@/lib/types'
import AppShell from '@/layouts/AppShell'
import { Logo } from '@/components/ui'
import Login from '@/pages/Login'
import Dashboard from '@/pages/Dashboard'
import Projects from '@/pages/Projects'
import ProjectDetail from '@/pages/ProjectDetail'
import ProjectForm from '@/pages/ProjectForm'
import ProjectImport from '@/pages/ProjectImport'
import Schemes from '@/pages/Schemes'
import Templates from '@/pages/Templates'
import SubmitProgress from '@/pages/SubmitProgress'
import WorkflowQueue from '@/pages/WorkflowQueue'
import Bills from '@/pages/Bills'
import MapView from '@/pages/MapView'
import Reports from '@/pages/Reports'
import Agencies from '@/pages/Agencies'
import Admin from '@/pages/Admin'

function Splash() {
  return (
    <div className="grid min-h-screen place-items-center bg-ink-950">
      <Logo size={88} className="animate-pulse ring-4 ring-white/10" />
    </div>
  )
}

function Guard({ roles, children }: { roles?: Role[]; children: ReactNode }) {
  const { user, ready } = useAuth()
  const loc = useLocation()
  if (!ready) return <Splash />
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />
  return <>{children}</>
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route element={<Guard><AppShell /></Guard>}>
        <Route index element={<Dashboard />} />
        <Route path="projects" element={<Projects />} />
        <Route path="projects/new" element={<Guard roles={['ADMIN']}><ProjectForm /></Guard>} />
        <Route path="projects/import" element={<Guard roles={['ADMIN']}><ProjectImport /></Guard>} />
        <Route path="projects/:id" element={<ProjectDetail />} />
        <Route path="schemes" element={<Schemes />} />
        <Route path="templates" element={<Templates />} />
        <Route path="map" element={<MapView />} />
        <Route path="submit" element={<Guard roles={['AGENCY']}><SubmitProgress /></Guard>} />
        <Route path="submissions" element={<Guard roles={['AGENCY']}><WorkflowQueue key="mine" mode="mine" /></Guard>} />
        <Route path="review" element={<Guard roles={['ENGINEER']}><WorkflowQueue key="review" mode="review" /></Guard>} />
        <Route path="progress-approvals" element={<Guard roles={['OFFICER']}><WorkflowQueue key="approve" mode="approve" /></Guard>} />
        <Route path="bills" element={<Guard roles={['AGENCY']}><Bills key="mine" mode="mine" /></Guard>} />
        <Route path="bill-review" element={<Guard roles={['ENGINEER']}><Bills key="review" mode="review" /></Guard>} />
        <Route path="bill-approvals" element={<Guard roles={['OFFICER']}><Bills key="approve" mode="approve" /></Guard>} />
        <Route path="disbursements" element={<Guard roles={['ADMIN']}><Bills key="disburse" mode="disburse" /></Guard>} />
        <Route path="reports" element={<Guard roles={['OFFICER', 'ENGINEER', 'ADMIN']}><Reports /></Guard>} />
        <Route path="agencies" element={<Agencies />} />
        <Route path="admin" element={<Guard roles={['ADMIN']}><Admin /></Guard>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

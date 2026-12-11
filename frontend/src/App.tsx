import { Suspense, lazy, useEffect, useState } from "react"
import { Routes, Route, Navigate } from "react-router-dom"
import { AuthProvider } from "@/auth/AuthProvider"
import { ProtectedRoute } from "@/auth/ProtectedRoute"
import { ProjectGuard } from "@/auth/ProjectGuard"
import { Layout } from "@/components/Layout"
import { Card } from "@/components/ui/card"
import { useAuth } from "@/auth/AuthContext"
import { api } from "@/api/client"

const LoginPage = lazy(() => import("@/pages/LoginPage").then((page) => ({ default: page.LoginPage })))
const MemoriesPage = lazy(() => import("@/pages/MemoriesPage").then((page) => ({ default: page.MemoriesPage })))
const ChangesPage = lazy(() => import("@/pages/ChangesPage").then((page) => ({ default: page.ChangesPage })))
const GraphPage = lazy(() => import("@/pages/GraphPage").then((page) => ({ default: page.GraphPage })))
const AuthPage = lazy(() => import("@/pages/AuthPage").then((page) => ({ default: page.AuthPage })))

function DashboardPage() {
  // 展示当前项目的类别数量，并加载待确认统计。
  // 项目标记和清理标记共同避免切换时展示旧项目数据。
  const { activeProject } = useAuth()
  const projectId = activeProject?.project_id || ""
  const [pending, setPending] = useState<{ projectId: string; count: number | null; failed: boolean } | null>(null)
  useEffect(() => {
    if (!projectId) return
    let cancelled = false
    api.changes.count().then(
      ({ count }) => { if (!cancelled) setPending({ projectId, count, failed: false }) },
      () => { if (!cancelled) setPending({ projectId, count: null, failed: true }) },
    )
    return () => { cancelled = true }
  }, [projectId])
  const currentPending = pending?.projectId === projectId ? pending : null
  return (
  <section className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
    <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
    <p className="text-sm text-muted-foreground">当前项目 · {activeProject?.display_name}{currentPending?.failed && <span role="alert"> · 待确认数量加载失败，请刷新重试</span>}</p>
    <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <Card className="p-5">
        <dt className="text-sm text-muted-foreground">记忆总数</dt>
        <dd className="mt-3 text-3xl font-semibold tabular-nums">—</dd>
      </Card>
      <Card className="p-5">
        <dt className="text-sm text-muted-foreground">待确认</dt>
        <dd className="mt-3 text-3xl font-semibold tabular-nums">{currentPending?.count?.toLocaleString("zh-CN") ?? "—"}</dd>
      </Card>
      <Card className="p-5">
        <dt className="text-sm text-muted-foreground">关联总数</dt>
        <dd className="mt-3 text-3xl font-semibold tabular-nums">—</dd>
      </Card>
      <Card className="p-5">
        <dt className="text-sm text-muted-foreground">类别数量</dt>
        <dd className="mt-3 text-3xl font-semibold tabular-nums">{activeProject?.categories.length.toLocaleString("zh-CN") ?? "—"}</dd>
      </Card>
    </dl>
    <Card className="space-y-4 p-5 sm:p-6">
      <h2 className="text-base font-semibold">每日活动</h2>
      <p className="text-sm text-muted-foreground">过去一年 · 每日 commit 热力图</p>
      <div className="flex min-h-40 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">活动数据待接入</div>
    </Card>
  </section>
  )
}

const dashboardPage = <DashboardPage />

function PageFallback() {
  // Why：页面按路由拆包后需要一个稳定高度占位，避免加载瞬间布局跳动。
  return <div className="h-24" />
}

export default function App() {
  return (
    <AuthProvider>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<ProtectedRoute />}>
            <Route element={<Layout />}>
              <Route path="/auth" element={<AuthPage />} />
              <Route element={<ProjectGuard />}>
                <Route path="/:profile/dashboard" element={dashboardPage} />
                <Route path="/dashboard" element={dashboardPage} />
                <Route path="/:profile/memories" element={<MemoriesPage />} />
                <Route path="/:profile/changes" element={<ChangesPage />} />
                <Route path="/:profile/graph" element={<GraphPage />} />
                <Route path="/memories" element={<MemoriesPage />} />
                <Route path="/changes" element={<ChangesPage />} />
                <Route path="/graph" element={<GraphPage />} />
              </Route>
            </Route>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </AuthProvider>
  )
}

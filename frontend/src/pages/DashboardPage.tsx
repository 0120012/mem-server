import { useEffect, useState } from "react"
import { api, type ProjectInfo } from "@/api/client"
import { useAuth } from "@/auth/AuthContext"
import { Card } from "@/components/ui/card"
import { MemoryActivityCalendar } from "@/components/MemoryActivityCalendar"
import { loadMemoryActivity } from "@/pages/dashboardActivity"

type Result<T> = { status: "loading" } | { status: "ready"; value: T } | { status: "error" }
type MemoryActivity = Awaited<ReturnType<typeof loadMemoryActivity>>

export default function DashboardPage() {
  const { activeProject } = useAuth()
  return activeProject && <ProjectDashboard key={activeProject.project_id} project={activeProject} />
}

function ProjectDashboard({ project }: { project: ProjectInfo }) {
  // 分别加载记忆活动、待确认数量和关系清单总数。
  // 不同请求独立处理结果，某项失败时其余统计仍可展示。
  const [today] = useState(() => new Date())
  const [memories, setMemories] = useState<Result<MemoryActivity>>({ status: "loading" })
  const [pending, setPending] = useState<Result<number>>({ status: "loading" })
  const [relations, setRelations] = useState<Result<number>>({ status: "loading" })

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    function load<T>(request: Promise<T>, update: (result: Result<T>) => void) {
      void request.then(
        (value) => { if (!signal.aborted) update({ status: "ready", value }) },
        () => { if (!signal.aborted) update({ status: "error" }) },
      )
    }

    load(loadMemoryActivity(today, signal), setMemories)
    load(api.changes.count().then(({ count }) => count), setPending)
    load(api.graph.inventory(0).then(({ total }) => total), setRelations)
    return () => controller.abort()
  }, [today])

  return (
    <section className="mx-auto w-full min-w-0 max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="mt-1 text-sm text-muted-foreground">当前项目 · {project.display_name}</p>
      </div>

      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Metric label="记忆总数" result={memories.status === "ready" ? { status: "ready", value: memories.value.total } : memories} />
        <Metric label="待确认" result={pending} />
        <Metric label="关联总数" result={relations} />
        <Metric label="类别数量" result={{ status: "ready", value: project.categories.length }} />
      </dl>

      <Card className="space-y-4 p-5 sm:p-6">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">每日记忆活动</h2>
          <p className="text-sm text-muted-foreground">近 365 天 · 按活跃记忆的创建日期和最近更新日期统计，同一条记忆每天计一次。</p>
        </div>
        {memories.status === "ready" ? (
          <MemoryActivityCalendar today={today} counts={memories.value.dailyCounts} />
        ) : (
          <p className="flex min-h-40 items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground" role={memories.status === "error" ? "alert" : "status"}>
            {memories.status === "error" ? "活动加载失败，请刷新重试" : "正在加载记忆活动…"}
          </p>
        )}
      </Card>
    </section>
  )
}

function Metric({ label, result }: { label: string; result: Result<number> }) {
  return (
    <Card className="p-5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-3 text-3xl font-semibold tabular-nums" aria-busy={result.status === "loading"}>
        {result.status === "ready" ? result.value.toLocaleString("zh-CN") : "—"}
        {result.status === "error" && <span className="mt-1 block text-xs font-normal text-muted-foreground" role="alert">加载失败</span>}
      </dd>
    </Card>
  )
}

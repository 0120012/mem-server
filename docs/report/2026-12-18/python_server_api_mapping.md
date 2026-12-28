# P0-3 Python Server API 实现映射与模块边界

- **日期**：2026-12-18；基于 P0-1/P0-2a 的源码核对结果。
- **本项交付**：31 个现有 Server 方法/路径与 11 个新增方法/路径的设计映射、服务职责和事务边界；工程及代码由阶段 1 单独实现。
- **2026-12-23 复核**：当前 Rust 31 个方法/路径与映射一致，前端 27 个封装无缺失，新增设计仍为 11 个方法/路径，见 [阶段 0 验收](../2026-12-23/phase0_acceptance.md)。
- **连接池实现设计补充**：Python 按 profile 延迟创建并复用一个池，服务/仓储共享该池，初始限制最多 2 并发连接、获取超时 10 秒，不新增原配置必填字段。当前 Rust 基线为 max=2、min=0、idle timeout=60 秒、acquire timeout=10 秒；其相对原源码基线的变化未改变路由或协议。
- **依据**：`docs/report/2026-12-12/mem_v2_contract.md`、`docs/report/2026-12-18/postgres_cli_compatibility.md`；执行进度见 `docs/cook/2026-12-18/dev_implementation_plan.md`。

## 1. 最小模块划分

以下是拟采用的模块，名称相对 `backend/app/`；请求模型先放对应 API 模块，共享时再提取。

| 模块 | 职责 |
| --- | --- |
| `main.py`、`config.py` | 挂载路由、生命周期、兼容 JSON 错误处理；加载现有配置语义与新增 app/llm/chat 配置 |
| `context.py`、`db.py` | session/项目依赖、profile 连接池与 SQLAlchemy async 连接；配置 URL 变化时不复用旧池 |
| `api/health.py`、`api/auth.py`、`api/projects.py` | 健康检查、鉴权交换与项目列表 |
| `api/memories.py`、`api/changes.py`、`api/trash.py` | 现有记忆生命周期与向量修复入口 |
| `api/graph.py`、`api/search.py` | 图谱与新增统一检索入口 |
| `api/documents.py`、`api/chat.py` | 资料/任务与问答/会话入口，阶段 2–3 实现 |
| `services/auth.py` | HMAC session、限流、300 秒 token/grant 与一次性消费；状态保留进程内语义 |
| `services/memory.py`、`services/graph.py` | 记忆创建/更新/审核/回收站；关系与图谱业务规则 |
| `services/embedding.py`、`services/search.py` | 向量准备/发布与源校验；两路候选、合并去重、重排和故障标识 |
| `services/ingest.py`、`services/chat.py` | 文件任务、解析切块与整篇发布；检索问答、引用校验与会话记录 |
| `repositories/memory.py`、`repositories/graph.py` | 兼容 public 记忆聚合、快照、向量和关系/AGE 查询，使用调用方事务连接 |
| `repositories/app.py` | 六张 mem 业务表的读写与来源映射 |
| `providers/embedding.py`、`providers/rerank.py`、`providers/answer.py` | 按既有配置调用模型；回答提供 OpenAI 兼容 Adapter/Stub，Stub 仅替代回答模型 |

API 负责解析/鉴权/响应，服务负责规则和事务，仓储负责参数化 SQL，Provider 负责模型调用。服务接受已验证的项目上下文，不解析浏览器 Cookie；后台任务保留项目和资料身份。

## 2. 现有 API 映射

调用链中 `api.*` 指 API 模块，右侧 `auth/memory/graph/embedding/search/ingest/chat` 指 services 同名模块；相关表含快照、级联与后台刷新依赖，SQL 规则以兼容核对结果为准。

- public 表缩写：M=memory_units，K=memory_keywords，S=memory_search_index，C=memory_changes，V=memory_embeddings，T=memory_embedding_targets，U=memory_usage，R=memory_relations，G=memory_graph_meta。
- mem 表缩写：D=documents，I=ingest_tasks，F=document_chunks，H=chat_sessions，B=chat_messages，L=request_logs。

| 方法 | 路径 | Python 调用链 | 相关数据 |
| --- | --- | --- | --- |
| GET | `/api/health` | `api.health.health` | 静态 JSON，保留旧结构 |
| POST | `/api/auth/verify` | `api.auth.verify → auth.verify` | 配置与进程内授权状态 |
| GET | `/api/auth/session` | `api.auth.session → auth.session` | 配置与 session 校验 |
| GET | `/api/auth/status` | `api.auth.status → auth.token_status` | 进程内 token 状态 |
| POST | `/api/auth/refresh` | `api.auth.refresh → auth.refresh` | 进程内 token/grant 状态 |
| POST | `/api/auth/refresh/force` | `api.auth.force_refresh → auth.refresh` | 与 refresh 同一实现 |
| POST | `/api/auth/grant` | `api.auth.grant → auth.issue_grant` | 一次性 token 与 Ed25519 grant |
| POST | `/api/auth/grant/consume` | `api.auth.consume → auth.consume_grant` | 一次性 grant |
| GET | `/api/projects` | `api.projects.list → context.list_projects` | 配置与 profile 连接池 |
| GET | `/api/memories` | `api.memories.list → memory.list` | M/K/S/C |
| POST | `/api/create_memory` | `api.memories.create → memory.create` | M/K/S/C/R；init 授权规则保留 |
| PATCH | `/api/memories/{memory_uuid}` | `api.memories.update → memory.update` | M/K/S/C/R/G |
| GET | `/api/memories/categories/{category}/keywords` | `api.memories.category_keywords → memory.category_keywords` | M/K |
| GET | `/api/trash` | `api.trash.list → memory.list_trash` | M/C，cleanup 配置 |
| GET | `/api/trash/{memory_uuid}` | `api.trash.detail → memory.get_trash` | M/C |
| POST | `/api/trash/{memory_uuid}/delete` | `api.trash.delete → memory.delete_trash` | M/C/G，关联记录级联清理 |
| POST | `/api/trash/{memory_uuid}/restore` | `api.trash.restore → memory.restore_trash` | M/K/S/C/R/G |
| GET | `/api/changes` | `api.changes.list → memory.list_changes` | M/C |
| GET | `/api/changes/count` | `api.changes.count → memory.count_changes` | M/C |
| GET | `/api/changes/{memory_uuid}` | `api.changes.detail → memory.get_change；graph 补充候选` | M/C/K/R |
| POST | `/api/changes/{memory_uuid}/approve` | `api.changes.approve → memory.approve → embedding.refresh` | M/K/C/S/R/G；刷新另用 V/T |
| POST | `/api/changes/{memory_uuid}/reject` | `api.changes.reject → memory.reject` | M/K/S/C/R/G，create 级联清理 |
| GET | `/api/graph/status` | `api.graph.status → graph.status` | M/R/G |
| GET | `/api/graph/overview` | `api.graph.overview → graph.overview` | M/R |
| POST | `/api/graph/rebuild` | `api.graph.rebuild → graph.rebuild` | M/R/G 与 AGE 投影 |
| GET | `/api/graph/neighbors/{memory_uuid}` | `api.graph.neighbors → graph.neighbors` | M/R |
| POST | `/api/graph/relations` | `api.graph.add_relation → graph.add_relation` | M/K/R/C/G |
| GET | `/api/graph/relations/inventory/{page}` | `api.graph.inventory → graph.inventory` | M/R |
| PATCH | `/api/graph/relations/{relation_uuid}` | `api.graph.update_relation → graph.update_relation` | M/K/R/C/G 与 AGE 投影 |
| DELETE | `/api/graph/relations/{relation_uuid}` | `api.graph.delete_relation → graph.delete_relation` | M/K/R/C/G |
| GET | `/api/graph/relations/suggest/{memory_uuid}` | `api.graph.suggest → graph.suggest` | M/K/R/C |

保留原请求/响应与错误码。旧 health 返回原始 JSON，其余保持统一响应壳和成功 null；DELETE 不改为 204。auth 的 grant/consume 按授权交换验证，数据 API 按 session+必填项目头验证，projects 不要求项目头。

## 3. 新增 API 与内部调用

| 方法 | 路径 | Python 调用链 | 相关数据 |
| --- | --- | --- | --- |
| GET | `/api/app/health` | `api.health.app_health` | 服务级写开关/模型模式；免登录、不要求项目头，不选择或返回具体项目 |
| POST | `/api/search` | `api.search.search → search.search` | M/S/V；新三模式 |
| POST | `/api/memories/{memory_uuid}/refresh-embedding` | `api.memories.refresh_embedding → embedding.refresh` | M/K/R/V/T 与源快照 |
| POST | `/api/documents` | `api.documents.upload → ingest.submit` | D/I/F，文件存储；返回 202/去重 200 |
| GET | `/api/documents` | `api.documents.list → ingest.list_documents` | D/I |
| GET | `/api/documents/{document_id}` | `api.documents.detail → ingest.get_document` | D/I/F |
| GET | `/api/documents/{document_id}/chunks` | `api.documents.chunks → ingest.list_chunks` | D/F，完整来源位置 |
| GET | `/api/tasks/{task_id}` | `api.documents.task → ingest.get_task` | D/I |
| POST | `/api/tasks/{task_id}/retry` | `api.documents.retry → ingest.retry` | D/I/F，失败任务幂等重试 |
| POST | `/api/chat` | `api.chat.chat → chat.answer → search.search` | D/F/H/B/L；Answer Provider |
| GET | `/api/sessions/{session_id}` | `api.chat.session → chat.get_session` | H/B |

- `/api/search` 与问答共用 search 服务，支持 `vector_only/hybrid/hybrid_rerank`。通用检索默认 active/pending；文档问答在两路候选查询中限定本项目 ready 文档及 active 记忆，过滤发生在候选预算和 Top-K 之前。
- 搜索复用每路候选预算 40、交替合并/UUID 去重与重排条件；默认及上限 limit 为 8，正数超限按兼容策略截断，阶段 5 检索评测固定 K=5。必含/排除词仅约束关键词路，不更改 Rust CLI。
- search 返回实际命中、排序与故障标识；部分失败通过 data.errors 暴露，所需召回路全部失败报错。问答对任何检索故障停止回答，不以部分结果或证据不足掩盖故障。
- 资料与问答直接调用内部服务；它们和原有前端 API 共用记忆数据，不通过 HTTP 调用 Rust Server。

## 4. 服务接口与事务边界

| 服务操作 | 边界与必须保持的规则 |
| --- | --- |
| `memory.create/update/approve/reject/*trash` | 保留创建与更新不同查重范围、主体→变更锁顺序、revision 触发器、最早 before_state 与搜索投影；普通操作由 memory 服务开启事务 |
| `embedding.prepare/refresh/publish` | 源读取/目标登记使用短事务；模型调用不持 DB 锁；发布重新校验表 OID、源快照/revision、generation/model/dimension/policy，按块表原字段写入 |
| `memory.approve(wait_embedding)` | 先按现有规则提交审核；默认 false 后台刷新，true 同步等待刷新，失败返回 502 EMBEDDING_REFRESH_FAILED，已提交审核不回滚，可走 refresh-embedding 修复 |
| `ingest.publish_document` | ingest 开启一个整篇事务，调用记忆服务的事务内写入方法；全部向量、记忆索引、来源映射和文档/任务 ready 一起提交；仓储不自行 commit，失败另记 failed |
| `graph.*relation/rebuild` | 关系与主数据/变更/dirty 使用同一项目事务；保存后的 AGE 重建按原语义独立处理，失败保留已保存结果 |
| `chat.answer/get_session` | 资料检索和 Provider 调用之间不持长事务；app 仓储保存会话、引用、命中与请求日志，严格区分检索故障/模型故障/证据不足 |

文档发布先准备全部向量，再在发布事务内写入兼容记忆和最终源快照，绑定最终 revision 与生成目标；准备输入须和发布内容一致。文档 chunk 与记忆内 embedding chunk 是两层来源，不能按每条记忆单向量映射。

```text
原有前端 → api → memory/graph/auth → public 表

上传 → ingest → 解析/切块 → embedding.prepare（无长事务）
                            ↓
         [整篇事务：记忆+块向量+来源映射+ready] → 提交

问答 → chat → search（本项目 ready 文档）→ 回查来源
          → Answer Provider/Stub → 引用校验 → 会话/日志
```

## 5. 实现顺序与验收

- 阶段 1：config/db/context → health/auth/projects → 现有表仓储与记忆 API → 图谱 → embedding/search 和新增向量接口；每轮按单职责代码切片推进，不预写后续代码。
- 阶段 2：app 表、资料解析、任务/重试与整篇发布；阶段 3：问答/引用/会话；阶段 4：前端增量与统一部署。
- 本轮静态验收：现有 31 个路径与源码一一对应，新增 11 个路径与契约一致，关联表/服务/事务职责明确，原有 CLI 与前端协议保留。
- 运行验收：按 P0-2 的交叉用例与后续端到端测试执行；测试库由用户稍后配置，本轮不运行 HTTP/数据库测试。
- 后续直接进入阶段 1 工程与 API 实现；原 P0-4 的完整语料、查询与基线评测归入阶段 5，待上传/入库/检索实现后准备并冻结。

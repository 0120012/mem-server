# 契约：Python 接管 MEM012 Server API、文件知识库与知识问答

- **版本 / 日期**：v2 架构同步 / 2026-12-18
- **状态**：P0-1/P0-2a/P0-3 设计核对已完成，阶段 1 工程切片已开始；完整检索评测后移阶段 5，测试库与实机回归仍待后续准备，API 逻辑尚未实现。
- **所属计划**：`docs/plan/2026-12-12/ai_application_engineer_mvp_plan_v2.md`；实施与任务勾选见 `docs/cook/2026-12-18/dev_implementation_plan.md`。
- **代码基线**：`mem012@102cb33`、`012api@2396998`
- **历史核对依据**：原文已核对 Rust API、记忆创建/检索、数据库初始化/审核与前端 `client.ts`；本次接管须重新核对完整 Server 路由、数据库及 CLI 兼容边界，历史结论仅作参考。

---

## 1. 统一 API、鉴权与配置

### 1.1 部署与兼容边界
- `/` → `012api/frontend`；全部 `/api/*` → `012api/backend` Python FastAPI 后端。
- Python 接管原有健康检查、鉴权、项目、记忆、图谱、变更/审核、垃圾箱等 Server API，并新增资料、任务、问答与会话接口；不转发给 Rust Server。
- 现有前端路径、请求/响应、状态码、错误格式与权限行为以阶段 0 的兼容清单为准；新增前端入口为资料管理与知识问答。
- Rust CLI 继续使用原实现；Python API 与其兼容读写现有 PostgreSQL。测试使用独立库或现有 schema 的副本，演示服务可只配置 `demo`。

### 1.2 鉴权、Profile 与写开关
- Python 自行实现现有 HMAC session 算法、Cookie 属性及鉴权路由；不调用 Rust Server。协议见 1.5，已核对的配置与 CLI 数据边界见 4.0。
- 原登录与健康检查端点保持现有访问规则；新增资料、任务、问答与会话接口要求有效登录，失败返回 `401 UNAUTHORIZED`。
- 数据接口必须携带非空 `X-Mem-Project`，缺失返回 `400 PROJECT_REQUIRED`，未配置返回 `404 PROJECT_NOT_FOUND`；不默认补 `demo`。`/projects` 与 auth 不要求项目头；现有多 profile 能力保持兼容。
- 使用 `config.toml` 与 `config.example.toml`，不用 `.env`；仓库仅提交示例配置。`[app].allow_write` 默认 `false`，仅限制新增 `POST /api/documents` 与任务重试，返回 `403 WRITE_DISABLED`，前端据健康检查置灰对应按钮。
- Python 复用 Rust 现有九个配置段及其字段名、默认值、历史别名和必填校验；非空 `MEM012_CONFIG` 优先选择配置文件，未设置或为空时使用启动方提供的默认路径。新增能力通过增量配置段扩展，不改变原有配置语义。
- **配置兼容验收**：可由 Rust 正常加载的旧配置无需修改即可启动 Python 原有 API；缺少新增配置段时，新功能采用明确默认值或禁用状态，不阻断原有 API。上传与重试的写开关仍默认关闭；新增配置不影响 Rust CLI 加载和使用同一份配置。
- 上传/重试通过鉴权后，后台任务保存项目、任务和文档身份，通过 Python 内部记忆服务处理；不保存或透传用户 Cookie 到 Rust Server。

### 1.3 `config.example.toml` 新增功能配置示例
以下为增量示例；数据库映射与 server 字段已按 Rust 配置核对，需与既有 categories、embeddings、rerank、network、cleanup、client 和 debug 配置合并使用。Python 仅在连接层适配 SQLAlchemy 驱动，保留原 PostgreSQL 连接串语义。
```toml
[app]
business_schema = "mem"
allow_write = false
storage_dir = "./data/uploads"
max_file_size_bytes = 10485760
max_extracted_chars = 500000
ingest_timeout_seconds = 60

[server]
addr = "127.0.0.1:37778"
api_token = "" # 填写测试配置中的鉴权值
trusted_proxy_hops = 1

[database]
demo = "postgresql://demo:CHANGE_ME@127.0.0.1:5432/mem_demo"

[memory]
doc_category = "core"

[llm]
mode = "stub" # "stub" | "provider"
base_url = "https://api.example.com/v1"
model = "your-model-name"
api_key = ""
timeout_seconds = 60

[chat]
max_history_turns = 3
max_history_chars = 1500
max_evidence_chars = 6000
rewrite_recent_user_turns = 2
min_rerank_score = 0.0 # 由首批标注题实测标定
```

### 1.4 新增接口响应壳（与现有前端同构；原有接口保持兼容）
```json
{
  "state": "success",
  "data": { },
  "error": null,
  "meta": { "project": "demo", "request_id": "req_..." }
}
```
失败时：
```json
{
  "state": "failed",
  "data": null,
  "error": { "code": "ERROR_CODE", "message": "可读说明", "details": null },
  "meta": { "project": "demo", "request_id": "req_..." }
}
```

---

### 1.5 现有 Server API 与前端对照（P0-1 已源码核对，2026-12-18）

共 **31 个方法/路径**，现有前端封装使用 **27 个**，静态匹配无缺失；其余为健康检查、force 刷新及 CLI 授权交换。以下类型名与字段以 `frontend/src/api/client.ts:1` 为前端兼容目标，运行时数据回归仍待后续验收。

| 方法 | 路径 | 请求 / data 与调用方 |
| --- | --- | --- |
| GET | `/api/health` | 其他调用；原样返回 `status=ok, database=unconfigured` |
| POST | `/api/auth/verify` | 前端；`{key}` → `{authenticated:true}`，签发 Cookie |
| GET | `/api/auth/session` | 前端；`{authenticated:true}` |
| GET | `/api/auth/status` | 前端；`AuthTokenStatus`（`valid, expires_at`） |
| POST | `/api/auth/refresh` | 前端；`AuthRefreshResult`（`auth_token, expires_at`） |
| POST | `/api/auth/refresh/force` | 其他调用；兼容 refresh，语义相同 |
| POST | `/api/auth/grant` | Rust CLI 授权交换；`{auth_token}` → 签名 grant |
| POST | `/api/auth/grant/consume` | Rust CLI init；签名 grant → `{consumed:true}` |
| GET | `/api/projects` | 前端；`ProjectInfo[]`，只需登录，不要求项目头 |
| GET | `/api/memories` | 前端；列表查询 → `MemoryItem[]` |
| POST | `/api/create_memory` | 前端；`MemoryCreateInput` → `{memory_uuid,result:pending}` |
| PATCH | `/api/memories/{memory_uuid}` | 前端；`MemoryUpdateInput` → `null` |
| GET | `/api/memories/categories/{category}/keywords` | 前端；`string[]` |
| GET | `/api/trash` | 前端；`TrashItem[]` |
| GET | `/api/trash/{memory_uuid}` | 前端；`TrashDetail` |
| POST | `/api/trash/{memory_uuid}/delete` | 前端；无请求体 → `null` |
| POST | `/api/trash/{memory_uuid}/restore` | 前端；无请求体 → `null` |
| GET | `/api/changes` | 前端；`ChangeItem[]` |
| GET | `/api/changes/count` | 前端；`{count}` |
| GET | `/api/changes/{memory_uuid}` | 前端；`ChangeDetail` |
| POST | `/api/changes/{memory_uuid}/approve` | 前端；可空的关系确认输入 → `null` |
| POST | `/api/changes/{memory_uuid}/reject` | 前端；无请求体 → `null` |
| GET | `/api/graph/status` | 前端；`GraphStatus` |
| GET | `/api/graph/overview` | 前端；`GraphOverview`（`nodes, relations`） |
| POST | `/api/graph/rebuild` | 前端；`{graph:memory_graph}` |
| GET | `/api/graph/neighbors/{memory_uuid}` | 前端；`NeighborsResponse` |
| POST | `/api/graph/relations` | 前端；关系创建输入 → 对象 |
| GET | `/api/graph/relations/inventory/{page}` | 前端；`RelationInventory` |
| PATCH | `/api/graph/relations/{relation_uuid}` | 前端；关系修改输入 → 对象 |
| DELETE | `/api/graph/relations/{relation_uuid}` | 前端；`{deleted:true}` |
| GET | `/api/graph/relations/suggest/{memory_uuid}` | 前端；`SuggestedRelation[]` |

- **统一响应**：除旧 `/api/health` 外，现有 API 使用 `state/data/error/meta`；成功写操作可为 `data:null`，auth 与 projects 的 `meta.project` 可为 `null`。前端按 `body.state == failed` 抛 `ApiError(code,message)`，不单靠 HTTP 状态判断，Python 默认验证错误也须转换为兼容 JSON。
- **项目与鉴权**：数据接口先验证 session，再读取并 trim `X-Mem-Project`；缺失/空白为 `400 PROJECT_REQUIRED`，未配置为 `404 PROJECT_NOT_FOUND`，无有效 session 为 `401 UNAUTHORIZED`。不能默认补 `demo`。`/projects` 与 auth 不要求项目头，项目列表来自配置，`share` 保留 `is_share/db_scope/categories` 语义。
- **登录 Cookie**：`mem_session = base64url_no_pad(HMAC-SHA256(server.api_token, "mem012-session-v1"))`；属性 `HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`。Python 保持算法与配置含义；不新增一套不兼容的 session 格式。
- **登录限流**：按来源 IP 与匿名设备 Cookie 记录失败，5 次失败后锁定 3600 秒，返回 `429 TOO_MANY_ATTEMPTS` 与 `Retry-After`；保留 `trusted_proxy_hops` 和 `mem_verify_device` Cookie 的 30 天有效期语义。
- **CLI 授权接口**：refresh 生成 300 秒 token 并清理旧 grant；grant 用 token 交换 300 秒 Ed25519 一次性 `init:create` 授权，consume 校验并消费签名 grant。grant/consume 按该授权交换校验，不要求浏览器 session；只迁移 Server 实现，Rust CLI 不改。refresh/force 仍要求登录。
- **记忆列表**：`limit` 默认 12、范围 1–100，`offset` 默认 0 且非负；支持 `category/filter/date_field/date_from/date_to`。`filter` 为转义 `%/_/反斜杠` 后的文本匹配；日期为合法 `YYYY-MM-DD`，仅 `created_at/updated_at`，有日期而未传字段时用 `updated_at`；前端 camelCase 日期字段映射为上述 snake_case。
- **记忆写入**：创建字段为 `category?,title,content,summary,recall_when,keywords`；更新字段为 `expected_revision,title_norm,summary,recall_when,content,keywords`，更新成功返回 null，保留冲突与不可编辑语义；已核对的数据库规则见 4.0。
- **审核输入**：现有 approve 接受无请求体、`{}` 或 `supersedes_memory_uuid? / related_memory_uuids?`，拒绝未知字段；显式空关联数组与未传保持原语义。默认提交后异步刷新向量，不等待；`wait_embedding` 为 Python 新增能力，不能改变旧输入。
- **关系输入**：创建字段 `from_memory_uuid,to_memory_uuid,relation_type,weight?,note?`；修改字段 `relation_type?,weight?,note?`。weight 为可空 0–100 整数，关系类型保留六种枚举，禁止自环；修改保存后 AGE 重建失败不撤销响应，运行期回归仍待测试环境。

### 1.6 现有错误码与源码依据

| HTTP | 现有错误码 / 情形 |
| --- | --- |
| 400 | `BAD_REQUEST`、`PROJECT_REQUIRED`、`INVALID_PAGINATION`、`INVALID_DATE_FILTER`、`CATEGORY_REQUIRED` |
| 401 | `UNAUTHORIZED`，授权 grant 校验失败还可返回 `INVALID_INIT_GRANT` |
| 404 | `PROJECT_NOT_FOUND`、`MEMORY_NOT_EDITABLE`、`CHANGE_NOT_FOUND`、`TRASH_NOT_FOUND`、`RELATION_NOT_FOUND` |
| 409 | `MEMORY_UPDATE_CONFLICT`、`APPROVE_CONFLICT`、`DELETE_CHANGE_NOT_FOUND`、`TRASH_STATE_INVALID` |
| 429 | `TOO_MANY_ATTEMPTS`，附 `Retry-After` |
| 500 | 配置/连接池错误及各 handler 的原有失败码；迁移时不能一律改成新增接口的 502/503 |

- 路由与前端：`/Users/vw/git/012/mem012/src/api/mod.rs:79`；`frontend/src/api/client.ts:208`（请求与 Cookie）、`:223`（调用封装）。
- 响应与项目门禁：`mem012/src/api/utils.rs:12`、`:30`；项目列表 `mem012/src/api/projects.rs:12`；健康检查 `mem012/src/api/health.rs:5`。
- 鉴权：`mem012/src/api/auth.rs:165`（登录）、`:257`（状态）、`:291`（刷新）、`:324`（grant）、`:366`（consume）、`:528`（Cookie）、`:553`（session 算法）。
- 记忆：`mem012/src/api/memories.rs:17`（查询）、`:203`（更新）、`:334`（日期）、`:410`（分页）、`:522`（错误映射）。
- 审核/垃圾箱/图谱：`mem012/src/api/changes.rs:12`、`:124`、`:415`；`mem012/src/api/trash.rs:212`；`mem012/src/api/graph.rs:12`、`:150`、`:274`。

以上为源码级兼容契约；P0-2a 已记录数据规则与测试清单，用户确认测试库稍后配置，数据库交叉读写与 HTTP 实机基线尚未执行。

---

## 2. Python 公开 HTTP API 契约（`/api/*` 新增平级端点）

### 2.1 健康检查
- **`GET /api/app/health`**（免登录；原有 `GET /api/health` 由 Python 兼容实现）
  - 返回 data：`{ "status": "ok", "write_enabled": false, "llm_mode": "stub" | "provider" }`；沿用统一响应壳，`meta.project = null`。
  - 仅描述服务状态与功能配置，不要求项目头、不选择默认项目，data 不返回 `project`。项目列表仍由登录后的 `/api/projects` 提供，数据接口仍要求 `X-Mem-Project`。

### 2.2 文档与任务接口
- **`POST /api/documents`**（需登录 + `config.toml` `[app].allow_write = true`，`multipart/form-data`，单进程异步后台执行）
  - 请求字段：`file`（必填，仅允许 `.md` / `.txt` / `.pdf`）、`display_name`（可选，默认文件名）
  - 校验限制（均可配置）：最大文件大小（默认 `10 MiB`）、UTF-8 编码（MD/TXT）、最大提取文本量（默认 `500_000` 字符）、单文件处理超时（默认 `60s`）。
  - 幂等去重：同 `project` 下按原文件 `SHA-256` 去重。若已存在相同哈希记录，**不新建文档与任务**，直接返回 `200` 及已有 `document` 与最近 `task`（含 `deduplicated: true`）。
  - 成功响应（`202 Accepted` 或去重 `200 OK`）：
    ```json
    {
      "document_id": "uuid",
      "task_id": "uuid",
      "status": "queued",
      "deduplicated": false
    }
    ```
- **`GET /api/documents`**（需登录）
  - 查询参数：`status`（可选）、`limit`（默认 20，最大 100）、`offset`（默认 0）
  - 返回：`{ "items": [DocumentSummary], "total": 5 }`
- **`GET /api/documents/{document_id}`**（需登录）
  - 返回文档元信息、最新任务状态与 `chunk_count`。
- **`GET /api/documents/{document_id}/chunks`**（需登录）
  - 查询参数：`limit`（默认 50，最大 200）、`offset`（默认 0）
  - 返回按 `seq` 升序排列的 chunk 列表，含 `chunk_id`、`seq`、`memory_uuid`、`mem_status`、`content`、`token_count`、`source_location`。
- **`GET /api/tasks/{task_id}`**（需登录）
  - 返回：`task_id`、`document_id`、`status`（`queued | processing | ready | failed`）、`stage`（`validate | parse | chunk | embed | write_mem | publish | done`）、`attempt`、`error_code`、`error_message`、`total_chunks`、`written_chunks`、`published_chunks`、`created_at`、`updated_at`。
- **`POST /api/tasks/{task_id}/retry`**（需登录 + `config.toml` `[app].allow_write = true`）
  - 仅允许对 `status == "failed"` 的任务重试；复用原 `document_id`，不重复创建文档与 chunk，返回 `202` 与更新后的任务状态。非 `failed` 状态返回 `409 INVALID_TASK_STATE`。

### 2.3 问答与会话接口（非流式 JSON，先核对全部引用再返回）
- **`POST /api/chat`**（需登录，`application/json`）
  - 请求体：
    ```json
    {
      "question": "VPN 连接失败应该先检查什么？",
      "session_id": "uuid-or-null",
      "top_k": 5
    }
    ```
  - 响应 `data`：
    ```json
    {
      "session_id": "uuid",
      "message_id": "uuid",
      "outcome": "answered",
      "llm_mode": "stub",
      "answer": "根据《VPN 排障指南》...",
      "claims": [
        { "text": "连接失败时先核对客户端时间同步与 MFA 状态。", "citation_ids": ["c1"] }
      ],
      "refusal_reason": null,
      "citations": [
        {
          "citation_id": "c1",
          "chunk_id": "uuid",
          "memory_uuid": "uuid",
          "document_id": "uuid",
          "document_name": "vpn_troubleshooting.pdf",
          "document_version": 1,
          "quote": "命中原文片段...",
          "source_location": { "kind": "pdf_pages", "page_start": 2, "page_end": 2 },
          "score": 0.91
        }
      ],
      "hits": [
        { "memory_uuid": "uuid", "chunk_id": "uuid", "score": 0.91, "matched_fields": ["content"] }
      ],
      "timings_ms": { "retrieval": 120, "generation": 450, "total": 580 }
    }
    ```
  - `outcome` 枚举（严格区分，绝不混用）：
    - `answered`：检索正常、证据充分且全部事实引用核对通过（HTTP `200`）。
    - `insufficient_evidence`：检索正常完成，但无 `ready` 证据、证据不足或引用核对失败，明确拒答（HTTP `200`，`answer` 为拒答说明，`refusal_reason` 非空）。
    - 检索故障 / 模型故障**不走** `insufficient_evidence`，直接返回 `state: "failed"` 及独立错误码（见 2.4）。
  - **结构化引用核对与多轮检索规则**：
    - 多轮追问采用规则拼接：取“当前问题 + 最近 1~2 轮用户问题（受 `[chat].rewrite_recent_user_turns` 约束）”构造检索输入，不额外引入 LLM 改写调用（Stub 模式可完全一致复现多轮测试）。
    - LLM 须返回结构化 JSON：`{ "insufficient_evidence": bool, "refusal_reason": string | null, "answer": string, "claims": [{ "text": string, "citation_ids": string[] }] }`；Python 逐条核对每条 `claim` 的 `citation_ids` 非空且全部属于本次 `ready` 命中集合，任一不满足即拦截并转为 `outcome = "insufficient_evidence"`。
  - **测试数据维护**：新增资料页面不提供删除入口；必要的本机维护脚本仅操作测试库中确认的种子资料及关联数据，不作为 mem012 CLI 的 Python 迁移，Rust CLI 继续使用。
- **`GET /api/sessions/{session_id}`**（需登录）
  - 返回会话元信息及按时间序排列的历史轮次（含每轮 `outcome`、`answer`、`citations`、`llm_mode`、`created_at`）。

### 2.4 标准错误码表
| HTTP | `error.code` | 触发场景 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` / `PROJECT_REQUIRED` / `INVALID_FILE_TYPE` / `INVALID_ENCODING` | 参数校验失败、缺少项目头、不支持扩展名、非 UTF-8 文本 |
| 401 | `UNAUTHORIZED` | 缺失或无效的 `mem_session` Cookie |
| 403 | `WRITE_DISABLED` | 新增上传/重试写开关关闭 |
| 404 | `NOT_FOUND` / `PROJECT_NOT_FOUND` | 文档/任务/会话不存在，或 profile 未配置 |
| 409 | `INVALID_TASK_STATE` / `DUPLICATE_CHUNK_CONTENT` | 对非 `failed` 任务发起重试；跨文档出现与已有记忆完全相同的样板段（任务置 `failed`） |
| 413 | `FILE_TOO_LARGE` / `TEXT_LIMIT_EXCEEDED` | 文件体积或提取文本量超配额 |
| 422 | `UNSUPPORTED_EMPTY_PDF` / `PARSE_FAILED` | 扫描件/无文本 PDF 或解析异常（任务同步落盘为 `failed`） |
| 502 | `RETRIEVAL_ERROR` | Python 内部关键词/向量/rerank 服务任一环节失败或超时 |
| 502 | `MODEL_ERROR` | 回答模型 Provider 超时、5xx 或响应格式异常 |
| 502 | `EMBEDDING_REFRESH_FAILED` | 同步审核或独立记忆向量刷新失败 |
| 503 | `DATABASE_UNAVAILABLE` | Python 访问所选 PostgreSQL 不可用 |

---

## 3. Python Server API 接管与新增检索能力

### 3.1 现有 Server API 兼容实现
Python 实现现有 Server API，保留 `mem_session` 与 `X-Mem-Project` 语义；完整接口见 1.5，已核对的数据规则见 4.0。以下列出与新增功能相关的接口，不代表仅迁移这几个端点：
1. `GET /api/auth/session`：验证登录态。
2. `POST /api/create_memory`（对应 `create_memory.rs`）：
   - **已核对的强约束**（Python 写入前必须满足）：
     - Python 输入校验保持拒绝未知字段，仅允许字段：`category`、`title`、`content`、`summary`、`keywords`、`recall_when`。
     - 创建入口在当前数据库全部记忆（包括 trashed）中检查规范化 title 重复（`DUPLICATE_TITLE`）；数据库标题唯一索引仅覆盖 `(category,title_norm)` 的 pending/active，不能用索引替代前置校验。导入标题使用 `"{doc_stem}#{doc_id[:8]}-c{seq:04d}"`。
     - `content` 全局唯一（`DUPLICATE_CONTENT`）→ 仅存清洗后的正文（禁止把文件名拼进正文充当引用）；**已确认策略**：同文档内先去重，若跨文档仍命中完全相同样板段，不改正文也不静默忽略，任务置 `failed`（`DUPLICATE_CHUNK_CONTENT`）并回滚未发布片段。
     - `summary` 若非 null 必须全局唯一（`DUPLICATE_SUMMARY`）→ 首版传 `null` 或带 `[doc_id[:8]-c{seq:04d}]` 前缀。
     - `keywords` 必须为**非空**字符串数组且规范化后无重复 → Python 从标题路径与正文提取 2–6 个去重关键词（保底附加文档主题词）。
     - `category` 使用演示库允许的分类（默认 `"core"`）。
   - 返回：`{ "memory_uuid": "...", "result": "pending" }`（此时仅写 `memory_units` + `memory_search_index(status='pending')`，尚未生成 embedding）。
3. `POST /api/changes/{memory_uuid}/approve`：
   - 原网页端传 `{}`（默认 `wait_embedding: false`，保持异步刷向量不卡网页）；
   - **Python 扩展**：支持可选 `wait_embedding`；审核按原规则先提交，`true` 时同步等待向量生成并持久化，失败返 `502 EMBEDDING_REFRESH_FAILED`，已提交审核不回滚，可用 refresh-embedding 修复。仅扩展 Python API，Rust CLI 不变；文件导入使用第 5 节的内部整篇事务，不逐块调用此接口。
4. `POST /api/changes/{memory_uuid}/reject`：对 pending 新建记忆，在同一事务先显式删除 memory_changes，再删除 memory_units；外键级联清理关键词、搜索索引、向量、向量目标、使用记录及关系。memory_changes 没有该级联外键。

### 3.2 Python 新增接口：`POST /api/search`
由 Python 内部记忆服务实现兼容的关键词/向量召回、合并去重与重排，不修改 Rust Server 或 CLI：
- **鉴权与 Header**：与现有 `/api/memories` 一致，需 `X-Mem-Project` 及有效 `mem_session` Cookie。
- **请求体**（Python 严格校验，拒绝未知字段）：
  ```json
  {
    "query": "VPN 连接失败应该先检查什么",
    "terms": { "include": ["VPN", "连接"], "exclude": [] },
    "filters": ["title", "summary", "keywords", "content", "recall_when"],
    "limit": 10,
    "active_only": true,
    "mode": "hybrid_rerank"
  }
  ```
  - `limit`：可选正整数，默认 8、上限 8，超限按兼容策略截断；每路候选预算 40，三模式评测固定 K=5。
  - `active_only`：可选布尔，默认 `false`（兼容现有通用搜索的 `active/pending` 范围）；`true` 时两路召回及最终查询均仅包含 `active`。知识问答通过内部服务额外限定当前项目的 `ready` 文档，条件进入候选检索。
  - `mode`：可选字符串，默认 `"hybrid_rerank"`；支持 `"vector_only"`（仅向量召回）、`"hybrid"`（关键词+向量融合，不重排）、`"hybrid_rerank"`（完整混合+重排），供阶段 5 的三组检索基线同条件复跑。
  - `terms.include`：对问题轻量分词并提取 1–3 个核心词，完整自然语言保留在 `query`；必含词仅约束关键词召回路，向量候选不要求含这些词。两路独立召回后按 UUID 合并重排，保持现有检索语义。
- **响应体**（标准 `api_response` 壳）：
  ```json
  {
    "state": "success",
    "data": {
      "results": [
        {
          "memory_uuid": "uuid",
          "title_norm": "...",
          "status": "active",
          "summary": "...",
          "content_preview": "...",
          "updated_at": "...",
          "matched_fields": ["content"],
          "score": 0.91
        }
      ],
      "count": 1,
      "errors": []
    },
    "error": null,
    "meta": { "project": "demo" }
  }
  ```
- **局部故障透传约定（关键）**：
  - Python 检索服务保留故障标识：`keyword_recall_failed` / `vector_recall_failed` / `rerank_failed`，不可静默吞错。
  - `POST /api/search` 将故障明细暴露到 `data.errors`（请求所需召回路全部失败时返回 `502` + `state: "failed"`）。
  - 知识问答直接调用内部检索服务；检索失败或故障明细非空即返回 `RETRIEVAL_ERROR` 并停止回答，不能以部分结果伪装成成功或证据不足。

### 3.3 Python 新增接口：`POST /api/memories/{memory_uuid}/refresh-embedding`
- **用途**：修复历史或独立记忆的缺向量状态，由 Python 记忆服务生成并持久化兼容向量；文件导入仍按整篇发布事务处理，不以该接口串联部分发布。
- **鉴权与 Header**：同 `/api/memories`（`mem_session` Cookie + `X-Mem-Project`）。
- **行为**：仅对 `status == 'active'` 的记忆重新生成并写入 `memory_embeddings`；不存在或非 `active` 返回 `404` / `409`，embedding 失败返回 `502 EMBEDDING_REFRESH_FAILED`。

---

### 3.4 Python 实现映射与模块边界（P0-3）

- 31 个现有与 11 个新增方法/路径的模块、服务、仓储/Provider 和事务映射见 `docs/report/2026-12-18/python_server_api_mapping.md`。
- API 负责兼容协议与鉴权，服务负责业务规则和事务，仓储使用调用方连接；模型调用不持长事务。原有 API、资料入库与问答共用 Python 记忆服务。
- 普通审核保持提交后刷新语义；文档使用独立整篇发布事务，向量绑定最终源 revision，来源映射与 ready 同时提交。
- 本项是设计交付；工程与代码由阶段 1 的单职责切片实现，运行验收仍待兼容测试库，完整检索评测归入阶段 5。

## 4. PostgreSQL 兼容与新增业务表

保留现有记忆表所在 schema、结构、UUID、状态、revision/hash、索引与向量维度；Python 与 Rust CLI 使用同一兼容数据库。新增六张业务表位于 `mem` schema，Alembic 仅管理这些新增表，不重建现有记忆表。Python 账号须具有原 API 所需的记忆表与 `mem.*` 权限；测试使用独立库或兼容副本。

迁移与权限实现设计（2026-12-23 补充）：

- Alembic 的 metadata、schema 过滤及 autogenerate 限定六张 mem 业务表；技术版本表使用 `mem.alembic_version`，不计入六张业务表。现有 public 表、函数和触发器继续由 Rust 建库/迁移规则维护。
- 迁移使用当前 profile 的运行账号，使新增表与 identity sequence 归属明确；若后续使用不同迁移账号，须显式授予运行账号表 DML、schema USAGE 与所需 sequence 权限，并在实表验收中确认。
- 阶段 0 准备 mem schema，并用完整回滚的事务探针验证运行账号能力；阶段 2 创建实际业务表；阶段 5 核验迁移产物的实际权限与 C01–C10 跨端运行结果。探针和设计不替代后续实表或运行验收。

### 4.0 已核对的现有表与 CLI 数据边界（P0-2a）

- 详细表结构、创建/更新/审核/回收站、revision/hash、向量与检索规则，以及测试库准备清单、10 条交叉用例与两条合成样本见 `docs/report/2026-12-18/postgres_cli_compatibility.md`。
- 原记忆主体、关键词、搜索投影、向量、向量目标、使用记录、关系、变更与图谱元数据共九张 public 表均保持兼容；Alembic 不接管其迁移。
- revision 由原触发器递增；向量按 `(memory_uuid,chunk_index)` 存储，保留 source_revision 与生成目标校验。文件入库向量必须匹配最终发布 revision，不能沿用旧单向量写法。
- 当前配置未含 demo，用户确认测试库稍后配置；本轮不建库，数据库/CLI 交叉运行结果仍为待验收。

### 4.1 `mem.documents`（文档主表）
| 字段 | 类型 | 约束 / 说明 |
| --- | --- | --- |
| `id` | `UUID` | PK |
| `project` | `TEXT` | NOT NULL，所属允许的 profile |
| `file_hash` | `CHAR(64)` | NOT NULL，SHA-256；唯一约束 `UNIQUE(project, file_hash)` |
| `display_name` | `TEXT` | NOT NULL |
| `format` | `TEXT` | NOT NULL，`md \| txt \| pdf` |
| `storage_path` | `TEXT` | NOT NULL，受管目录相对路径 |
| `file_size_bytes` | `BIGINT` | NOT NULL |
| `version` | `INT` | NOT NULL DEFAULT `1` |
| `status` | `TEXT` | NOT NULL，`queued \| processing \| ready \| failed` |
| `chunk_count` | `INT` | NOT NULL DEFAULT `0` |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | NOT NULL |

### 4.2 `mem.ingest_tasks`（导入任务与重试状态表）
| 字段 | 类型 | 约束 / 说明 |
| --- | --- | --- |
| `id` | `UUID` | PK |
| `document_id` | `UUID` | NOT NULL FK → `mem.documents(id)` |
| `status` | `TEXT` | NOT NULL，`queued \| processing \| ready \| failed` |
| `stage` | `TEXT` | NOT NULL，`validate \| parse \| chunk \| write_mem \| publish \| done` |
| `attempt` | `INT` | NOT NULL DEFAULT `1` |
| `total_chunks` / `written_chunks` / `published_chunks` | `INT` | NOT NULL DEFAULT `0` |
| `error_code` / `error_message` | `TEXT` | NULLABLE |
| `started_at` / `finished_at` / `created_at` / `updated_at` | `TIMESTAMPTZ` | |

### 4.3 `mem.document_chunks`（分块与来源映射表）
| 字段 | 类型 | 约束 / 说明 |
| --- | --- | --- |
| `id` | `UUID` | PK（稳定 `chunk_id`） |
| `document_id` | `UUID` | NOT NULL FK → `mem.documents(id)` |
| `seq` | `INT` | NOT NULL，从 `1` 递增；唯一约束 `UNIQUE(document_id, seq)` |
| `content` | `TEXT` | NOT NULL，chunk 原文 |
| `content_hash` | `CHAR(64)` | NOT NULL |
| `token_count` | `INT` | NOT NULL |
| `source_location` | `JSONB` | NOT NULL（结构见 4.6） |
| `memory_uuid` | `UUID` | NULLABLE，唯一索引 `UNIQUE(memory_uuid) WHERE memory_uuid IS NOT NULL` |
| `mem_status` | `TEXT` | NOT NULL，`not_written \| pending \| active_no_embedding \| active \| rejected`；`active_no_embedding` 仅作历史/独立记忆兼容，不代表文件发布成功 |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | NOT NULL |

### 4.4 `mem.chat_sessions` & `mem.chat_messages`（有限会话与消息表）
- `mem.chat_sessions`：`id (UUID PK)`、`project (TEXT)`、`title (TEXT NULL)`、`created_at`、`updated_at`。
- `mem.chat_messages`：`id (UUID PK)`、`session_id (UUID FK)`、`turn_index (INT)`、`role (user | assistant)`、`content (TEXT)`、`outcome (TEXT NULL)`、`llm_mode (TEXT NULL)`、`refusal_reason (TEXT NULL)`、`citations (JSONB NULL)`、`hits (JSONB NULL)`、`created_at`。

### 4.5 `mem.request_logs`（评测与排障审计表）
- 字段：`id (UUID PK)`、`request_id (TEXT)`、`endpoint (TEXT)`、`project (TEXT)`、`session_id (UUID NULL)`、`document_id (UUID NULL)`、`http_status (INT)`、`outcome (TEXT NULL)`、`error_code (TEXT NULL)`、`llm_mode (TEXT NULL)`、`retrieval_ms (INT NULL)`、`generation_ms (INT NULL)`、`total_ms (INT)`、`created_at`。

### 4.6 `source_location` JSON 规范（含跨页、超长段与 overlap）
统一带 `kind` 与 `has_overlap` 字段，便于前端精确定位与回跳：

- **Markdown（标题路径 + 起止行号）**：
  ```json
  {
    "kind": "markdown_lines",
    "heading_path": ["VPN 故障排查", "认证失败"],
    "line_start": 42,
    "line_end": 68,
    "char_start": 0,
    "char_end": 920,
    "has_overlap": true,
    "overlap_chars": 80
  }
  ```
- **TXT（段落与起止行号）**：
  ```json
  {
    "kind": "text_lines",
    "line_start": 10,
    "line_end": 24,
    "char_start": 0,
    "char_end": 780,
    "has_overlap": false,
    "overlap_chars": 0
  }
  ```
- **文字型 PDF（支持跨页范围）**：
  ```json
  {
    "kind": "pdf_pages",
    "page_start": 2,
    "page_end": 3,
    "page_spans": [
      { "page": 2, "char_start": 610, "char_end": 1120 },
      { "page": 3, "char_start": 0, "char_end": 290 }
    ],
    "has_overlap": true,
    "overlap_chars": 64
  }
  ```
  - 超长单段切分时，同一段产生的子块保留相同 `line_start/line_end`（或 `page_start/page_end`），并通过 `char_start/char_end` 与 `overlap_chars` 明确标注区间和重叠量。

---

## 5. 文件入库、整篇发布与失败重试

```text
上传 → 项目内 SHA-256 去重 → 文档/任务 queued
  → 校验/解析/切块 → mem.document_chunks 保存原文与来源
  → embed：准备全部向量（尚不发布到通用记忆索引）
  → write_mem/publish：同一 PostgreSQL 事务
       ├─ 写入兼容的记忆、关键词/搜索索引与向量
       ├─ 所有 chunk 置 active，关联 memory_uuid 与来源
       └─ documents/ingest_tasks 置 ready → 提交后整体可见
失败 → 发布事务回滚 → 任务 failed；重试复用文档与 chunk 身份
```

- **内部调用**：文件导入直接调用 Python 记忆服务，不逐个调用 HTTP create/approve；普通记忆 API 的 `pending → approve/reject` 语义保持兼容。
- **可见性**：全部向量准备前，仅存未发布资料与 chunk；记忆索引、向量、映射和 `ready` 在同一事务提交，失败不留下可检索残片。知识问答在候选召回前限定当前项目的 `ready` 文档，避免其他记忆挤占 Top-K。
- **并发防重**：`UNIQUE(project, file_hash)` 兜底；冲突后复用原文档与最新任务。发布阶段按稳定 chunk 身份防重，重试先核对实际提交状态，已 `ready` 的文档不重复发布。
- **重复内容**：同文档先去重；跨文档仍违反现有 `DUPLICATE_CONTENT` 约束时记录 `DUPLICATE_CHUNK_CONTENT`，发布事务整体回滚，不篡改正文或静默忽略冲突。
- **重启恢复**：首版单服务后台任务；启动时将残留 `processing` 任务置 `failed`（`INTERRUPTED_BY_RESTART`），允许重试。
- **重试**：仅对失败任务操作，复用 `document_id`；未提交的记忆写入已回滚，按已保存的原文件与 chunk 重新准备向量和发布，不以逐块 `active_no_embedding` 作为文件发布成功。

## 6. 兼容验收

- [ ] 不运行 Rust Server，原有前端及 API 的项目、鉴权、记忆、图谱、变更/审核等流程可用。
- [ ] Python 与 Rust CLI 交叉读写、审核、检索同一兼容测试库，已有 schema、UUID、状态、revision/hash 与向量维度不变。
- [ ] 三格式上传、并发去重、失败重试与整篇发布通过；异常无可检索残片，来源与引用可回查。
- [ ] Stub/真实模型问答、引用校验及检索故障/模型故障/证据不足区分通过；统一执行与归档见实施计划。

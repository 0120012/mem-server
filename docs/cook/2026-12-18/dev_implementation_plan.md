# 开发实施计划：Python 接管 MEM012 Server API + 文件知识库

- **日期**：2026-12-18
- **状态**：阶段 0 的兼容契约、实现设计与 demo 测试环境已完成验收（2026-12-23），见 [验收报告](../../report/2026-12-23/phase0_acceptance.md)；P1-1.1 工程元数据已存在。六张业务表落地保留阶段 2，实表权限、跨端运行与完整检索评测保留阶段 5。
- **Git 基线**：`012api`：`2396998727dbb01d2f8e42343395c3be209b1ec8`；`mem012`：`102cb337f3f340a68c45a2b78111a9511b8b1bd2`。
- **关联文档**：`docs/plan/2026-12-12/ai_application_engineer_mvp_plan_v2.md`、`docs/report/2026-12-12/mem_v2_contract.md`；兼容源码与模块映射已完成，运行回归与完整评测在后期测试环节执行。

## 1. 目标与边界

1. Python 接管 `mem012 server` 的后端 API，兼容在用 PostgreSQL 数据与现有前端。
2. CLI 继续使用 Rust；Python API 与 Rust CLI 共用兼容的数据模型，不迁移 CLI。
3. 新增资料管理与知识问答，重点打通“上传文件 → 解析切块 → 向量入库 → 检索问答 → 引用回跳”。

```text
原有前端 + 资料管理/知识问答 → Python API → 现有 PostgreSQL
                                             ↑
                                      Rust CLI 继续使用
```

## 2. 关键约束

- **工程**：后端位于 `012api/backend`，使用 `uv`、FastAPI、SQLAlchemy/Alembic、PyMuPDF；配置使用 `config.toml` 与 `config.example.toml`。前端复用 `012api/frontend`。
- **配置兼容**：复用 Rust 现有九个配置段、字段、默认值、历史别名与必填校验；非空 `MEM012_CONFIG` 优先于启动方默认路径。配置层采用标准库 `tomllib` + Pydantic v2（`frozen=True`、`strict=True`、`extra="ignore"`），基于文件 `stat` 签名实现变更感知热重载，重载失败底层直接抛错不静默回退。旧配置无需修改即可启动原有 API；缺少新增段时采用明确默认值或禁用新功能，上传/重试默认禁止写入。增量配置不影响 Rust CLI 使用同一份文件。
- **API 兼容**：核对并保留现有路由、请求/响应、错误码、Cookie 鉴权与 `X-Mem-Project` 语义；Python 自行实现 Server API 和内部记忆服务，不依赖常驻 Rust Server，不新增转发它的 `MEM012Client`。
- **数据库兼容**：保留现有 schema、记忆表、UUID、状态、revision/hash、向量维度及检索语义；新增业务表放在 `mem` schema，Alembic 仅管理新增表。Python 账号须能访问现有记忆表与新增业务表。
- **资料入库**：首版支持 UTF-8 MD/TXT 与文字型 PDF；原文件按项目内 SHA-256 去重，保留文档、chunk、记忆与页码/行号的来源映射；非法文件、无文本 PDF、重复冲突和任务失败明确返回错误。
- **发布与检索**：整篇向量准备完成后，在同一数据库事务内发布 chunk 并置文档 `ready`；失败不留下可检索残片，重试保持幂等。知识问答候选检索限定当前项目的 `ready` 文档，通用记忆检索保留原语义。
- **问答**：非流式 JSON，结构化回答与引用校验；区分检索故障、模型故障与证据不足。Stub 仅替代回答模型，文件入库与检索仍使用真实服务。
- **写开关与测试环境**：`[app].allow_write` 默认 `false`，约束新增上传与重试，不改变原有 API 权限；兼容验证使用独立测试库或现有 schema 的副本与 `demo` profile。
- **代码切片**：每轮单职责、逻辑 diff 通常 `< 35` 行，完成后报告并等待确认；单片仅静态审阅，全部切片完成后统一测试。复杂函数/模块包含 What、Why 两条中文注释。
- **提交**：本计划类任务仅按用户明确要求提交主线变更。

## 3. 开发步骤与验收

### 阶段 0：兼容契约与实现设计

- [x] **P0-1**：已对照 31 个 Server 方法/路径与前端 27 个封装，更新契约 1.5–1.6 的接口、鉴权、项目头、输入/响应与错误码；静态匹配无缺失，运行时回归仍待后续验收（2026-12-18）。
  - [x] **P0-1 补充设计确认**：新增 `/api/app/health` 仅返回服务状态与功能配置，data 不含 `project`，`meta.project = null`；免登录、不要求项目头，不选择默认项目。项目列表与数据接口保留原有门禁（2026-12-18）；本项仅确认契约，未实现接口。
- [x] **P0-2**：PostgreSQL/Rust CLI 兼容契约与测试环境准备。
  - [x] **P0-2a**：完成九张现有表、profile、创建/更新/审核、revision/hash、向量与搜索规则的源码核对；准备测试库清单、10 条交叉用例及两条样本，见 `docs/report/2026-12-18/postgres_cli_compatibility.md`（2026-12-18）。
  - [x] **P0-2b**：测试环境就绪与运行验收设计。
    - [x] **P0-2b.1**：demo → mem_demo 已配置并连通，完成九张 public 表的字段/约束/索引、扩展、函数/触发器、现有权限与序列权限的只读核验；两个标题规范化样本通过，见 [实库核验报告](../../report/2026-12-23/demo_postgres_validation.md)（2026-12-23）。
    - [x] **P0-2b.2**：新增业务 schema 与运行账号权限就绪。
      - [x] **P0-2b.2a**：在 demo → mem_demo 创建并提交空 mem schema，当前运行账号持有且 USAGE/CREATE 有效，schema 对象数为 0，见 [准备报告](../../report/2026-12-23/demo_mem_schema_preparation.md)（2026-12-23）。
      - [x] **P0-2b.2b**：事务探针实测 mem CRUD 与 identity sequence USAGE/SELECT/UPDATE，探针表和序列完整回滚，schema 对象数 0 → 0，见 [验收报告](../../report/2026-12-23/phase0_acceptance.md)（2026-12-23）；六张实表迁移及迁移后权限验收分别保留 P2-1/P5-1b。
    - [x] **P0-2b.3**：固定 C01–C10 步骤/断言和 A/B 两条合法输入；demo Rust CLI 只读 search_memory 成功（exit=0、state=success、error=null）。实际 A/B 创建、UUID/revision/hash 采集及跨端用例保留 P5-1a，C07 跨 profile 部分在运行前准备额外隔离目标（2026-12-23）。
- [x] **P0-3 Python Server API 实现映射与模块边界**：完成 31 个现有与 11 个新增方法/路径、服务/仓储/Provider、共享记忆服务及事务的设计映射，见 `docs/report/2026-12-18/python_server_api_mapping.md`（2026-12-18）；本项不编写后端代码，实际实现从阶段 1 开始。
- **原 P0-4 已后移**：完整语料、查询冻结与检索基线归入阶段 5 的 P5-2a，不作为当前工程实现的前置。

验收：兼容清单、数据库边界与新功能契约明确，旧计划中的 HTTP Client、鉴权转发与仅访问业务表的权限假设已纠正。

阶段归属（2026-12-23）：本阶段验收契约、实现设计与独立测试环境就绪。六张业务表落地沿用 P2-1；实际迁移对象权限与依赖 Python API 的交叉运行分别由 P5-1b/P5-1a 承接，均保持未完成，不以本阶段设计与探针结果替代实测。

### 阶段 1：Python Server API 接管

- [ ] **P1-1**：工程、配置、数据库连接、健康检查、兼容鉴权与项目选择。
  - [x] **P1-1.1**：创建 `backend/pyproject.toml`，声明 Python >=3.11 与 FastAPI/Uvicorn，按单一配置段完成工程元数据切片（2026-12-18）。
  - [ ] **P1-1.2**：复用 Rust 配置结构与读取规则，实现 `config.toml` 配置读取，随后按单职责切片补齐结构、默认值、历史别名与校验；新增配置段保持可选（已复制 `backend/config.toml` 并加入 `.gitignore`，空脚手架 `backend/app/{__init__,config}.py` 已创建）。
    - [ ] **P1-1.2a**：路径解析（非空 `MEM012_CONFIG` 优先）、`tomllib` UTF-8 读取与基于文件 `stat` 签名的惰性热重载缓存（不启后台线程；全程 `with self._lock:` 覆盖检查/读盘/成对更新以防惊群与乱序覆盖；慢路径基于同一打开句柄 `os.fstat(f.fileno())` + 读取以消除 TOCTOU；失败直接抛错且不污染缓存）。
    - [ ] **P1-1.2b**：基于 Pydantic v2（`frozen`/`strict`/`extra="ignore"`）实现 Rust 九个既有配置段结构、默认值、历史别名与必填校验。
    - [ ] **P1-1.2c**：补齐与 Rust 一致的运行时派生访问方法（`database`、`api_token`、`client_base_url`、`cleanup` 下限、`rerank_settings`、`embedding_settings`、`provider_proxy` 等）。
    - [ ] **P1-1.2d**：补齐可选增量配置段（`[app]`、`[memory]`、`[llm]`、`[chat]`，`allow_write` 默认 `false`）及 `backend/config.example.toml`。
  - [ ] **P1-1.3**：服务入口、健康检查、数据库连接与兼容鉴权/项目依赖，按单函数或配置段继续拆分。
- [ ] **P1-2**：现有记忆表的数据访问层及与 Rust CLI 一致的状态、revision/hash 处理。
- [ ] **P1-3**：按兼容清单分组实现项目/鉴权、记忆、图谱、变更/审核等现有前端 API。
- [ ] **P1-4**：实现 embedding、关键词/向量召回、合并去重与 rerank；在 Python 中增加搜索三模式、可选 `approve(wait_embedding)` 与缺向量刷新能力。

验收：不运行 Rust Server 时原有前端流程可用；Python API 与 Rust CLI 在同一兼容测试库交叉读写、审核与检索，已有数据无需重建，项目隔离与冲突处理保持兼容。

配置验收：使用一份可由 Rust 正常加载且不含新增段的旧配置启动 Python 原有 API；验证非空 `MEM012_CONFIG` 优先、未设置或为空时回退默认路径，上传/重试默认关闭。补充新增功能配置后，Rust CLI 仍可正常加载和使用该文件；运行验证统一在阶段 5 执行。

```text
backend/app/config.py（单文件内两个 class，分离“有状态加载”与“不可变快照”）

  MEM012_CONFIG / 默认路径 ──► 路径解析 resolve_config_path()
                                       │
                                       ▼
  ┌────────────────── class ConfigLoader（有状态，惰性检查、无后台线程）─────────────┐
  │  持有：_lock、_cached_sig (path, st_ino, st_mtime_ns, st_size)、_cached_cfg    │
  │                                                                                │
  │  with self._lock: （防惊群重复解析、防乱序旧值覆盖，保证 sig/cfg 成对一致）      │
  │    stat() 计算当前签名                                                          │
  │      ├── 签名未变（零读盘）──► 直接返回已有快照 ref_1（单次请求内复用，防撕裂）   │
  │      └── 签名变化 ──► open() 拿同一 fd：os.fstat(fd) 取签名 + 读盘(防 TOCTOU)   │
  │                       ──► tomllib.loads ──► 构造新 Config 快照                 │
  │                         ├── 校验失败 ──► 直接抛错，不覆盖 _cached_sig          │
  │                         └── 校验成功 ──► 成对更新 (_cached_sig, _cached_cfg)   │
  └───────────────────────────────────────┬────────────────────────────────────────┘
                                          │ 产出不可变快照
                                          ▼
  ┌────────────────── class Config(BaseModel)（无状态、只读）──────────────────────┐
  │  ConfigDict(frozen=True, strict=True, extra="ignore")                          │
  │  · 既有 9 段必填 / 默认值 / 历史别名 + 新增 4 段可选缺省                        │
  │  · 提供运行时派生只读视图（老请求安全读 ref_1，新请求读 ref_2）                  │
  └────────────────────────────────────────────────────────────────────────────────┘
```

### 阶段 2：上传文件转知识库与资料管理

- [ ] **P2-1**：使用 Alembic 新增 `documents`、`ingest_tasks`、`document_chunks`、`chat_sessions`、`chat_messages`、`request_logs` 六张业务表；迁移对象限定 mem，技术版本表放在 mem.alembic_version，遵循契约中的账号归属与 schema 过滤规则。
- [ ] **P2-2**：文件上传与受管存储、校验去重、任务状态机与重启恢复；解析三种格式并保留来源位置。
- [ ] **P2-3**：结构切块、稳定 chunk 身份、向量生成与整篇发布；直接调用 Python 内部记忆服务，支持幂等重试~~~~。
- [ ] **P2-4**：资料列表/详情、chunk 查看、任务查询与重试 API，接入新增功能写开关。

验收：三种格式可上传入库并追溯来源；失败无可检索残片，并发上传与重试无重复 chunk，仅整篇成功后可用于问答。

### 阶段 3：知识问答

- [ ] **P3-1**：OpenAI 兼容 Provider 与明确标识的 Stub。
- [ ] **P3-2**：当前项目已入库文件检索、最近 1–2 轮问题辅助检索与上下文预算控制。
- [ ] **P3-3**：结构化回答、逐条引用校验与证据不足处理；问答/会话 API 和请求日志。

验收：基于上传资料回答并提供可回查引用；检索故障、模型故障与证据不足明确区分，Stub 和真实模型流程均可验证。

### 阶段 4：前端与部署

- [ ] **P4-1**：保持原有页面兼容，新增资料管理页：上传、任务状态、错误、原文与 chunk 查看。
- [ ] **P4-2**：新增知识问答页：回答、引用、证据栏与回跳，区分回答/拒答/故障状态。
- [ ] **P4-3**：统一 `/api/*` 接入 Python，记录配置与服务切换/回退步骤；测试数据维护不改变 Rust CLI。

验收：原有前端无回归，完整走通上传→入库→问答→引用回跳，无需同时运行 Rust Server。

### 阶段 5：统一测试与收尾

- [ ] **P5-1**：统一执行 API/前端、PostgreSQL/Rust CLI 兼容与文件入库异常回归。
  - [ ] **P5-1a**：Python API 实现后执行 [兼容清单](../../report/2026-12-18/postgres_cli_compatibility.md) 的 C01–C10，按固定 A/B 输入实际创建并记录 UUID/revision/hash；C07 跨 profile 部分先准备额外隔离目标，不以阶段 0 的设计与 CLI 空库检查替代运行结果。
  - [ ] **P5-1b**：Alembic 迁移完成后核验六张实表、mem.alembic_version 与其 identity sequence 的实际运行账号权限，验证 public/mem 边界，不能以阶段 0 的事务探针替代实表验收。
- [ ] **P5-2**：在上传、入库和检索实现后统一准备、冻结并执行评测。
  - [ ] **P5-2a（原 P0-4）**：准备 50–100 条合成 IT 语料与 30 条查询，验证现有 Rust/Python 兼容行为并评测 Python 三检索模式（K=5）；记录 Recall@5、MRR@5、nDCG@5、P95 与错误数，不预填结果。
  - [ ] **P5-2b**：冻结 5 份合成 IT 文档与 20 条标注题（12 事实、4 无答案、4 多轮），记录 Stub/真实模型的引用、拒答、召回与延迟。
- [ ] **P5-3**：归档失败分析与可复现启动、迁移、部署/回退和评测文档。

P1-1.1 已完成；下一切片为 P1-1.2a（路径解析、`tomllib` 读取与 `stat` 变更感知缓存）。后续本地 CLI 拟收口为纯 HTTP（`POST + JSON` over HTTPS）并增加 CLI 专属 Key 与应用层加密信封（防受污染证书/TLS 终结代理抓包），作为独立后续切片推进，不破坏现有 Web 前端，也不阻塞阶段 1 配置与 API 接管。原 P0-4 已归入阶段 5 的 P5-2a，P0-2b 测试库与实测仍待后续准备。工单 MCP、Word/OCR、文档版本替换不纳入本次验收。

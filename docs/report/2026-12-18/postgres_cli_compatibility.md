# P0-2 PostgreSQL / Rust CLI 兼容核对与测试库准备清单

- **日期**：2026-12-18。
- **源码基线**：`mem012@102cb337f3f340a68c45a2b78111a9511b8b1bd2`。
- **本轮结果**：P0-2a 源码规则、测试库准备清单与交叉读写样本已完成；用户确认测试库稍后配置，未建库、未运行交叉读写。
- **实施计划**：`docs/cook/2026-12-18/dev_implementation_plan.md`；接口契约：`docs/report/2026-12-12/mem_v2_contract.md`。

## 1. 现有 PostgreSQL 数据模型

原记忆表位于 `public`，Python 必须访问这些表并保持约束；新增资料/问答六张表位于 `mem`，Alembic 仅管理新增表。

| 表 | 主键 / 关键字段与约束 |
| --- | --- |
| `public.memory_units` | `uuid`；`category,title_norm,content,summary,revision,status,recall_when,trashed_at,created_at,updated_at`；revision 初始 1，状态仅 `pending/active/trashed` |
| `public.memory_embeddings` | 联合主键 `(memory_uuid,chunk_index)`；正文 UTF-8 字节起止、`title_path,embedding,embedding_model,embedding_dimension,source_revision,embedding_policy,target_generation,embedded_at` |
| `public.memory_embedding_targets` | `memory_uuid`；identity `generation` 与源 revision、模型、维度、策略，用于防止旧生成任务发布 |
| `public.memory_keywords` | `uuid`；唯一 `(memory_uuid,keyword_norm)`；可空整数 weight 为 0–100 |
| `public.memory_search_index` | `memory_uuid`；status 与 title/summary/keywords/content/recall_when/all_text 文本投影，`indexed_at` |
| `public.memory_usage` | `memory_uuid`；`use_count >= 0`，`last_used_at` |
| `public.memory_relations` | `uuid`；唯一 `(from_memory_uuid,to_memory_uuid,relation_type)`；禁止自环，六种类型，可空整数 weight 为 0–100 |
| `public.memory_changes` | `uuid == memory_uuid`，每条记忆至多一条；`action,before_state,after_state,created_at,updated_at`；没有关联记忆的级联外键 |
| `public.memory_graph_meta` | `graph_name`；`dirty,updated_at`；现有 AGE 投影需继续兼容 |

- 保留 `normalize_title(text)`：数据库 lower/trim/空白折叠；保留 `memory_units_revision_bump`，每次 UPDATE 自动令 revision 加 1，不能由 ORM 再加一次，也不能在 reject 时写回旧 revision。
- 标题索引为 `(category,title_norm)`，仅覆盖 `pending/active`；这不等于创建入口的全部查重规则。`trashed` 与 `trashed_at IS NOT NULL` 必须一致。
- 向量维度以配置及实际列类型一致为准；源码默认、当前本地配置均为 1024，实际库尚未核验。保留 cosine HNSW、`pg_trgm` 与 AGE 依赖。
- 关键词、关系、向量、向量目标、使用记录及搜索索引由关联记忆的外键级联清理；`memory_changes` 必须在同一事务内显式删除。

## 2. API 与 Rust CLI 必须保持的规则

- **profile**：配置 `[database]` 是 profile→连接串映射，按 profile 选池；现有 Rust 建库规则为 role=`profile`、库名=`mem_<profile>`。`share` 库只允许 category=`share`，普通库禁止该 category；日常配置与测试配置分开。
- **创建**：生成 UUID，规范化 title；在当前数据库所有记忆（包括 trashed）中依次检查 title、正文、非空摘要重复；写入 `pending` 主体、关键词、搜索投影与 create 变更。Python 不能把创建查重简化为部分唯一索引。
- **前端更新**：仅编辑 active；先锁主体，再锁变更，验证 expected_revision；查重排除自身并限定 pending/active。保留最早 before_state、更新 after_state；主体、关键词、搜索投影、变更与图谱 dirty 在同一事务提交。
- **CLI 更新**：继续使用 Rust；其锁定后先校验 revision，再校验字段 hash，支持的工作态与前端更新不同，不能通过改表把 CLI 行为收窄。
- **hash**：CLI 对紧凑 JSON 的 UTF-8 字节做 SHA-256，结果为 `0x` 前缀的小写十六进制，区分 null/空串/数组。快照关键词按 keyword_norm、关系按 created_at/uuid 排序；字段与数组顺序保留现有语义。
- **approve/reject**：create 审核置 active，默认向量刷新异步；reject create 先删变更再删主体。其他 reject 恢复 before_state 的内容/关键词/关系与投影，revision 仍递增；不能直接删 change 而不恢复数据。
- **回收站**：trashed 的 delete 变更进入 trash、从普通 changes 隐藏；恢复原 active 会清除删除变更，恢复原 pending 会恢复 create 变更；保留期与到期清理由现有 cleanup 配置决定。
- **向量发布**：保留源 revision、表 OID、generation/model/dimension/policy 校验与锁顺序；块索引必须连续覆盖正文 UTF-8 字节、维度匹配且向量有限非零。按块表字段发布，不能套用旧的单向量 INSERT/ON CONFLICT(memory_uuid)。
- **搜索**：Rust CLI 两路均允许 active/pending；必含/排除词只过滤关键词路，向量按 query 独立召回。每路候选预算 40，交替合并并按 UUID 去重，超过一条才重排；最终 limit 默认 8、上限 8。向量只使用 source_revision 与主体一致、模型/维度匹配且距离达标的块，按记忆取最小距离。
- **检索故障**：CLI 单路/重排失败可返回部分结果与顶层 error，双路失败为 `state:error`；不改 Rust 输出协议。Python 新增搜索 API 的 data.errors 与问答拒答规则仍按接口契约单独实现。
- **文件入库扩展**：只在内部记忆服务新增整篇事务，不改变普通创建/审核或 Rust CLI；最终向量 source_revision 必须匹配发布后的主体 revision，投影和来源映射与 ready 一起提交。

## 3. 测试库准备清单（均待执行）

- [ ] 按现有 Rust 建库/迁移流程准备独立 `demo` profile、`mem_demo` 库及对应账号；测试多 profile/share 时使用额外的隔离测试目标。
- [ ] 核验九张 public 表、字段/约束/外键/索引、normalize_title 与 revision 触发器，以及 vector/pg_trgm/AGE；记录实际 Rust CLI 版本和数据库版本。
- [ ] 复用既有 embeddings/rerank 配置语义，核验模型、维度、距离阈值和重排阈值；独立测试配置保留 server 鉴权及 client.base_url 的含义。
- [ ] 在测试库新增 mem schema；运行账号具备 public 与 mem 的所需 DML、schema USAGE 和 identity sequence 权限，Alembic 仅管理新增业务表。
- [ ] 准备两条下述合成记忆，保存运行时返回的 UUID/revision/hash；后续 Python API 实现后执行交叉读写，不以源码核对代替运行结果。
- [ ] 归档命令、配置字段、原始响应与断言结果；测试资料维护范围仅为该隔离测试目标。

当前配置尚无 demo；DBX 钥匙串访问失败，环境未安装 psql。按用户确认，本轮交付清单，不创建或修改数据库。

## 4. 交叉读写用例（均未运行）

| ID | 操作顺序 | 验收点 |
| --- | --- | --- |
| C01 | Rust CLI 创建 A → Python changes 读取/approve → CLI 读取与检索 | 同 UUID，pending→active，字段与关键词一致 |
| C02 | Python 创建 B → CLI read_memory/read_memory_hash → CLI 更新 → Python 审核 | 同一工作态与变更可继续操作，revision 正确递增 |
| C03 | CLI 先读 revision/hash → Python 更新 → CLI 用旧值更新 | 旧 revision/hash 被拒绝，无覆盖 |
| C04 | Python 先读 revision → CLI 更新 → Python PATCH 用旧值 | 409 MEMORY_UPDATE_CONFLICT，无覆盖 |
| C05 | CLI 创建 → Python reject | 主体、投影、关键词及显式 change 清理，无可检索残片 |
| C06 | 多次更新 → reject；active/pending 各自删除后 restore | 最早内容正确恢复，revision 不回退，变更类型与回收站一致 |
| C07 | 同名/同内容跨 category、跨状态及跨测试 profile 创建/更新 | 创建查重、更新查重、部分索引及数据库隔离各守原边界 |
| C08 | 多块向量 → 修改源内容/生成目标 → 尝试发布旧向量 | source_revision/OID/generation 不匹配时拒绝，旧块不冒充当前向量 |
| C09 | 两路搜索、部分故障、filter 与 limit 边界 | CLI 协议保持原样，Python 扩展单独验收，向量不受 include 必含约束 |
| C10 | 关键词/关系更新、审核与回滚 → 图谱/原前端查看 | 搜索投影、关系、dirty 与原页面一致，AGE 可重建 |

## 5. 合成输入样本

测试配置须允许 core 分类；A 用于 Rust CLI，B 用于 Python POST /api/create_memory。UUID/revision/hash 从实际响应读取。

```json
{
  "category": "core",
  "title": "compat-p02-rust-001",
  "content": "兼容样本 A：VPN 登录前检查客户端时间与 MFA 状态。",
  "summary": null,
  "recall_when": null,
  "keywords": ["vpn", "mfa"]
}
```

```json
{
  "category": "core",
  "title": "compat-p02-python-001",
  "content": "兼容样本 B：IT 工单提交时注明设备编号与故障发生时间。",
  "summary": null,
  "recall_when": null,
  "keywords": ["工单", "设备"]
}
```

## 6. 必要源码依据

- 表/索引/触发器：`mem012/src/psql/init_db.rs:28`、`:305`、`:389`、`:481`、`:559`、`:585`、`:617`、`:657`、`:683`、`:734`。
- 配置/profile：`mem012/src/config.rs:6`、`:106`、`:239`；`mem012/src/psql/profile.rs:221`、`:341`、`:352`、`:384`。
- 创建/更新：`mem012/src/tools/create_memory.rs:39`、`:118`、`:162`；`mem012/src/psql/memories.rs:1`、`:73`、`:114`。
- 快照/hash/锁：`mem012/src/psql/relations.rs:198`；`mem012/src/tools/read_memory.rs:140`、`:157`；`mem012/src/tools/update_memory.rs:329`、`:354`、`:371`。
- 审核/回收站/向量：`mem012/src/psql/changes.rs:268`、`:345`、`:389`、`:435`、`:483`、`:520`、`:570`、`:660`。
- 搜索/投影：`mem012/src/tools/search_memory.rs:8`、`:90`、`:123`、`:219`、`:265`、`:371`、`:470`、`:531`；`mem012/src/psql/search_index.rs:1`。

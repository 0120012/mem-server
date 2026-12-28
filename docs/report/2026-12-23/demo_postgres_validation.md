# P0-2b：demo PostgreSQL 只读核验

- **日期**：2026-12-23。
- **范围**：按用户确认，仅核验 `demo`；`mem` 尚未加入当前配置。
- **首次核验结论**：首次完成现有记忆库的关键兼容项只读核验，当时 P0-2b 尚未完成。
- **阶段 0 收尾**：后续 schema 准备、事务权限探针与 CLI 就绪检查已通过，整体设计与就绪验收见 [验收报告](phase0_acceptance.md)；实际业务表与跨端运行保留阶段 2/5。
- **后续进展**：同日后续切片已完成 [空 mem schema 准备](demo_mem_schema_preparation.md)，由当前运行账号持有且 USAGE/CREATE 有效。下文环境与原始响应保留首次只读核验时的快照。
- **关联**：[兼容清单](../2026-12-18/postgres_cli_compatibility.md)、[实施计划](../../cook/2026-12-18/dev_implementation_plan.md)。

## 1. 首次只读核验的环境与验证边界

| 项目 | 实测值 |
| --- | --- |
| 生效配置 | `/Users/vw/git/012/mem012/config.toml`，由非空 `MEM012_CONFIG` 指定 |
| profile / 数据库 | `demo` / `mem_demo` |
| PostgreSQL | `18.6 (Debian 18.6-1.pgdg12+2)` |
| Rust CLI | `/usr/local/bin/mem012`，`mem012 2.6.0` |
| CLI SHA-256 | `b0b370d2433de7076cf1da315f59c7d91e664f7ec8aabba425624dcb532c835f` |
| mem012 源码 HEAD | `9cf02f3839735f5aafa778bb24d2b0bedae1ed5d` |
| 012api 核验前 HEAD | `258c7ba29cc05b858c72403d8a1bdc77259deee88fe04f1e43e4f7ac632d8c84` |
| 扩展 | `age 1.8.0`、`pg_trgm 1.6`、`vector 0.8.7` |
| 当前记忆数量 | `memory_units` 按状态聚合返回空数组，合计 0 条 |

DBX 仍因钥匙串访问失败而不可用，当前环境没有 `psql`。本次通过 `uv run --no-project --with 'psycopg[binary]>=3.2,<4'` 的临时 Python 环境查询数据库。每次连接显式执行 `BEGIN READ ONLY`，设置 10 秒 statement timeout，完成后 `ROLLBACK`。

首次核验只读取配置中的必要字段、数据库元数据与记忆数量；此次只读核验未执行建库、DDL、DML、样本创建、审核、向量生成或模型请求。后续 schema 准备的单一 DDL 另见准备报告。原始连接字符串、认证令牌和 API key 不进入报告。

## 2. 首次只读核验结果

| 核验项 | 结果及依据 |
| --- | --- |
| 现有表、字段和索引 | 九张 `public` 表、63 个字段、101 条约束及 32 个索引；约束计数包含 PostgreSQL 18 的 `NOT NULL` 约束 |
| public 权限 | `USAGE/CREATE` 为 true；九张表的 `SELECT/INSERT/UPDATE/DELETE` 均为 true，属于权限查询结果 |
| 运行角色 | 非 superuser，无 CREATEDB/CREATEROLE，当前数据库 CREATE 权限为 true |
| identity sequence | `memory_embedding_targets_generation_seq` 的 `USAGE/SELECT/UPDATE` 均为 true；generation 为 GENERATED ALWAYS identity |
| 主键与关联清理 | 九张表均有主键；七条外键均为 `ON DELETE CASCADE`；`memory_changes` 没有外键，保持同事务显式清理契约 |
| 变更唯一性 | `memory_changes.memory_uuid` 唯一，且有 `uuid = memory_uuid` 检查约束 |
| 状态与回收站 | 状态限定 `pending/active/trashed`；`trashed` 与 `trashed_at IS NOT NULL` 保持一致 |
| revision | 默认值为 1；触发器及函数定义为每次 UPDATE 设置 `OLD.revision + 1`，本轮未执行实际 UPDATE |
| 标题规范化 | 函数定义与当前 Rust 源码一致；英文大小写/多空格、中文 tab/换行两个输入样本均通过 |
| 标题查重索引 | `(category,title_norm)` 部分唯一索引仅覆盖 `pending/active`；创建入口的完整查重仍须运行验证 |
| 向量与生成目标 | `vector(1024)`、维度检查约束及 cosine HNSW 存在；source_revision、policy、generation 字段与约束齐全 |
| 关键词与关系 | 关键词唯一键、关系唯一键、关系禁自环/类型限制和 nullable 整数 weight 0–100 约束存在 |
| 检索投影 | `memory_search_index` 文本投影字段、status 约束和各字段 trigram GIN 索引存在 |
| 新增业务 schema | 首次核验时 `mem` 尚不存在；后续空 schema 已准备，见准备报告；新增六张业务表及其权限尚待核验 |

两组标题输入/输出：

- `"  Compat_ALPHA   Note  "` → `"compat_alpha note"`。
- `"  兼容\t样本\n二  "` → `"兼容 样本 二"`。

当前非敏感 Provider 配置为：embedding 模型 `BAAI/bge-m3`、维度 1024、fallback 最大距离 0.47；rerank 已启用，模型 `BAAI/bge-reranker-v2-m3`、最低分数 0.4。配置维度与实库列类型一致，Provider 可用性和检索行为仍待后续运行验收。

源码对照：`mem012/src/psql/init_db.rs:541` 的标题规范化函数、`:769` 的 revision 函数与 `:784` 的触发器；完整规则沿用关联兼容清单。

## 3. 后续实现与运行验收（阶段 2/5）

- 空 `mem` schema 已准备；由后续 Alembic 迁移创建新增业务表，再核验运行账号对新增对象的 DML、schema USAGE 和 identity sequence 权限。
- 在 Python API 实现后，创建合成样本 A/B，运行 C01–C10 的交叉读写、审核、冲突、回收站、向量发布、搜索与图谱用例。
- 多 profile 的 C07 用例需要额外隔离目标；用户确认的 `mem` profile 尚未加入当前配置。
- 阶段 0 已结合 schema 准备、权限实测与 CLI 就绪检查完成整体设计验收；上述实表与跨端运行项继续保留阶段 2/5，不能用本报告的首次只读结果替代。

## 4. 可复现查询与原始响应

先确认 `MEM012_CONFIG` 仍指向上述配置。下面两个查询脚本均使用同一条命令启动；将各自脚本放入标准输入，或作为 Python 的 `-c` 参数：

```text
uv run --no-project --with 'psycopg[binary]>=3.2,<4' python -
```

<details>
<summary>首次查询：版本、现有表权限、扩展、触发器与向量类型</summary>

```python
import json, os, sys, tomllib
import psycopg
from psycopg.rows import dict_row
# What：只读核验 demo 的数据库版本、表、扩展和权限。
# Why：运行时元数据才能证明兼容，且不应改变测试库。
with open(os.environ["MEM012_CONFIG"], "rb") as f: cfg = tomllib.load(f)
queries = {
"database": "SELECT current_database() AS database, current_setting('server_version') AS version, has_database_privilege(current_user,current_database(),'CONNECT') AS can_connect",
"schemas": "SELECT nspname AS schema, has_schema_privilege(current_user,oid,'USAGE') AS usage, has_schema_privilege(current_user,oid,'CREATE') AS can_create FROM pg_namespace WHERE nspname IN ('public','mem') ORDER BY nspname",
"tables": "SELECT table_name,has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'SELECT') AS select,has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'INSERT') AS insert,has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'UPDATE') AS update,has_table_privilege(current_user,format('%I.%I',table_schema,table_name),'DELETE') AS delete FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name",
"extensions": "SELECT extname,extversion FROM pg_extension WHERE extname IN ('vector','pg_trgm','age') ORDER BY extname",
"normalize_title": "SELECT n.nspname AS schema,p.proname,pg_get_function_identity_arguments(p.oid) AS arguments FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.proname='normalize_title'",
"revision_trigger": "SELECT t.tgname,pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='memory_units' AND NOT t.tgisinternal",
"embedding_type": "SELECT format_type(a.atttypid,a.atttypmod) AS type FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='memory_embeddings' AND a.attname='embedding'"
}
try:
    with psycopg.connect(cfg["database"]["demo"],connect_timeout=8,autocommit=True,row_factory=dict_row) as conn:
        conn.execute("BEGIN READ ONLY")
        conn.execute("SET LOCAL statement_timeout = '10s'")
        result = {name: conn.execute(sql).fetchall() for name,sql in queries.items()}
        conn.execute("ROLLBACK")
    print(json.dumps({"profile":"demo","checks":result},ensure_ascii=False,default=str))
except Exception as exc:
    print(json.dumps({"profile":"demo","error_type":type(exc).__name__,"sqlstate":getattr(exc,"sqlstate",None)}))
    sys.exit(1)
```

</details>

<details>
<summary>第二次查询：字段、约束、索引、序列权限与标题规范化</summary>

```python
import json, os, sys, tomllib
import psycopg
from psycopg.rows import dict_row
# What：读取 demo 的完整兼容元数据，并验证标题规范化。
# Why：表存在不能证明字段与约束兼容，核验全程保持只读。
with open(os.environ["MEM012_CONFIG"], "rb") as f: cfg = tomllib.load(f)
queries = {
"columns": "SELECT c.relname AS table,a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS not_null,pg_get_expr(d.adbin,d.adrelid) AS default,a.attidentity AS identity FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname='public' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum",
"constraints": "SELECT r.relname AS table,c.conname AS name,c.contype AS type,pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='public' ORDER BY r.relname,c.conname",
"indexes": "SELECT tablename AS table,indexname AS name,indexdef AS definition FROM pg_indexes WHERE schemaname='public' ORDER BY tablename,indexname",
"sequences": "SELECT c.relname AS name,has_sequence_privilege(current_user,c.oid,'USAGE') AS usage,has_sequence_privilege(current_user,c.oid,'SELECT') AS select,has_sequence_privilege(current_user,c.oid,'UPDATE') AS update FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='S' AND n.nspname='public' ORDER BY c.relname",
"functions": "SELECT p.proname AS name,pg_get_functiondef(p.oid) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('normalize_title','bump_memory_units_revision') ORDER BY p.proname",
"role": "SELECT rolsuper AS superuser,rolcreatedb AS create_database,rolcreaterole AS create_role,has_database_privilege(current_user,current_database(),'CREATE') AS create_schema FROM pg_roles WHERE rolname=current_user",
"memory_counts": "SELECT status,count(*) AS count FROM public.memory_units GROUP BY status ORDER BY status"
}
try:
    with psycopg.connect(cfg["database"]["demo"],connect_timeout=8,autocommit=True,row_factory=dict_row) as conn:
        conn.execute("BEGIN READ ONLY")
        conn.execute("SET LOCAL statement_timeout = '10s'")
        result = {name: conn.execute(sql).fetchall() for name,sql in queries.items()}
        result["normalization"] = []
        for source,expected in [("  Compat_ALPHA   Note  ","compat_alpha note"),("  兼容\t样本\n二  ","兼容 样本 二")]:
            actual = conn.execute("SELECT public.normalize_title(%s) AS normalized",(source,)).fetchone()["normalized"]
            result["normalization"].append({"expected":expected,"actual":actual,"passed":actual==expected})
        conn.execute("ROLLBACK")
    print(json.dumps({"profile":"demo","checks":result},ensure_ascii=False,default=str))
except Exception as exc:
    print(json.dumps({"profile":"demo","error_type":type(exc).__name__,"sqlstate":getattr(exc,"sqlstate",None)}))
    sys.exit(1)
```

</details>

<details>
<summary>第二次查询原始 JSON（完整，仅调整排版）</summary>

```json
{
  "profile": "demo",
  "checks": {
    "columns": [
      {"table":"memory_changes","name":"uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_changes","name":"memory_uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_changes","name":"action","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_changes","name":"before_state","type":"jsonb","not_null":false,"default":null,"identity":""},
      {"table":"memory_changes","name":"after_state","type":"jsonb","not_null":false,"default":null,"identity":""},
      {"table":"memory_changes","name":"created_at","type":"timestamp with time zone","not_null":true,"default":null,"identity":""},
      {"table":"memory_changes","name":"updated_at","type":"timestamp with time zone","not_null":true,"default":null,"identity":""},
      {"table":"memory_embedding_targets","name":"memory_uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_embedding_targets","name":"generation","type":"bigint","not_null":true,"default":null,"identity":"a"},
      {"table":"memory_embedding_targets","name":"source_revision","type":"bigint","not_null":true,"default":null,"identity":""},
      {"table":"memory_embedding_targets","name":"embedding_model","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_embedding_targets","name":"embedding_dimension","type":"integer","not_null":true,"default":null,"identity":""},
      {"table":"memory_embedding_targets","name":"embedding_policy","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"memory_uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"chunk_index","type":"integer","not_null":true,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"content_start_byte","type":"bigint","not_null":true,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"content_end_byte","type":"bigint","not_null":true,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"title_path","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"embedding","type":"vector(1024)","not_null":true,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"embedding_model","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"embedding_dimension","type":"integer","not_null":true,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"source_revision","type":"bigint","not_null":true,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"embedding_policy","type":"text","not_null":false,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"target_generation","type":"bigint","not_null":false,"default":null,"identity":""},
      {"table":"memory_embeddings","name":"embedded_at","type":"timestamp with time zone","not_null":true,"default":null,"identity":""},
      {"table":"memory_graph_meta","name":"graph_name","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_graph_meta","name":"dirty","type":"boolean","not_null":true,"default":null,"identity":""},
      {"table":"memory_graph_meta","name":"updated_at","type":"timestamp with time zone","not_null":true,"default":null,"identity":""},
      {"table":"memory_keywords","name":"uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_keywords","name":"memory_uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_keywords","name":"keyword_norm","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_keywords","name":"weight","type":"integer","not_null":false,"default":null,"identity":""},
      {"table":"memory_keywords","name":"created_at","type":"timestamp with time zone","not_null":true,"default":null,"identity":""},
      {"table":"memory_relations","name":"uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_relations","name":"from_memory_uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_relations","name":"to_memory_uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_relations","name":"relation_type","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_relations","name":"weight","type":"integer","not_null":false,"default":null,"identity":""},
      {"table":"memory_relations","name":"note","type":"text","not_null":false,"default":null,"identity":""},
      {"table":"memory_relations","name":"created_at","type":"timestamp with time zone","not_null":true,"default":null,"identity":""},
      {"table":"memory_search_index","name":"memory_uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_search_index","name":"status","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_search_index","name":"title_text","type":"text","not_null":true,"default":"''::text","identity":""},
      {"table":"memory_search_index","name":"summary_text","type":"text","not_null":true,"default":"''::text","identity":""},
      {"table":"memory_search_index","name":"keywords_text","type":"text","not_null":true,"default":"''::text","identity":""},
      {"table":"memory_search_index","name":"content_text","type":"text","not_null":true,"default":"''::text","identity":""},
      {"table":"memory_search_index","name":"recall_when_text","type":"text","not_null":true,"default":"''::text","identity":""},
      {"table":"memory_search_index","name":"all_text","type":"text","not_null":true,"default":"''::text","identity":""},
      {"table":"memory_search_index","name":"indexed_at","type":"timestamp with time zone","not_null":true,"default":null,"identity":""},
      {"table":"memory_units","name":"uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_units","name":"category","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_units","name":"title_norm","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_units","name":"content","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_units","name":"summary","type":"text","not_null":false,"default":null,"identity":""},
      {"table":"memory_units","name":"revision","type":"bigint","not_null":true,"default":"1","identity":""},
      {"table":"memory_units","name":"status","type":"text","not_null":true,"default":null,"identity":""},
      {"table":"memory_units","name":"recall_when","type":"text","not_null":false,"default":null,"identity":""},
      {"table":"memory_units","name":"trashed_at","type":"timestamp with time zone","not_null":false,"default":null,"identity":""},
      {"table":"memory_units","name":"created_at","type":"timestamp with time zone","not_null":true,"default":null,"identity":""},
      {"table":"memory_units","name":"updated_at","type":"timestamp with time zone","not_null":true,"default":null,"identity":""},
      {"table":"memory_usage","name":"memory_uuid","type":"uuid","not_null":true,"default":null,"identity":""},
      {"table":"memory_usage","name":"use_count","type":"integer","not_null":true,"default":"0","identity":""},
      {"table":"memory_usage","name":"last_used_at","type":"timestamp with time zone","not_null":false,"default":null,"identity":""}
    ],
    "constraints": [
      {"table":"memory_changes","name":"memory_changes_action_check","type":"c","definition":"CHECK ((action = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text, 'restore'::text])))"},
      {"table":"memory_changes","name":"memory_changes_action_not_null","type":"n","definition":"NOT NULL action"},
      {"table":"memory_changes","name":"memory_changes_created_at_not_null","type":"n","definition":"NOT NULL created_at"},
      {"table":"memory_changes","name":"memory_changes_memory_uuid_key","type":"u","definition":"UNIQUE (memory_uuid)"},
      {"table":"memory_changes","name":"memory_changes_memory_uuid_not_null","type":"n","definition":"NOT NULL memory_uuid"},
      {"table":"memory_changes","name":"memory_changes_pkey","type":"p","definition":"PRIMARY KEY (uuid)"},
      {"table":"memory_changes","name":"memory_changes_updated_at_not_null","type":"n","definition":"NOT NULL updated_at"},
      {"table":"memory_changes","name":"memory_changes_uuid_matches_memory_uuid","type":"c","definition":"CHECK ((uuid = memory_uuid))"},
      {"table":"memory_changes","name":"memory_changes_uuid_not_null","type":"n","definition":"NOT NULL uuid"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_embedding_dimension_check","type":"c","definition":"CHECK (((embedding_dimension >= 1) AND (embedding_dimension <= 2000)))"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_embedding_dimension_not_null","type":"n","definition":"NOT NULL embedding_dimension"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_embedding_model_check","type":"c","definition":"CHECK ((embedding_model <> ''::text))"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_embedding_model_not_null","type":"n","definition":"NOT NULL embedding_model"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_embedding_policy_check","type":"c","definition":"CHECK ((embedding_policy <> ''::text))"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_embedding_policy_not_null","type":"n","definition":"NOT NULL embedding_policy"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_generation_not_null","type":"n","definition":"NOT NULL generation"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_memory_uuid_fkey","type":"f","definition":"FOREIGN KEY (memory_uuid) REFERENCES memory_units(uuid) ON DELETE CASCADE"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_memory_uuid_not_null","type":"n","definition":"NOT NULL memory_uuid"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_pkey","type":"p","definition":"PRIMARY KEY (memory_uuid)"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_source_revision_check","type":"c","definition":"CHECK ((source_revision > 0))"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_source_revision_not_null","type":"n","definition":"NOT NULL source_revision"},
      {"table":"memory_embeddings","name":"memory_embeddings_check","type":"c","definition":"CHECK ((content_end_byte >= content_start_byte))"},
      {"table":"memory_embeddings","name":"memory_embeddings_check1","type":"c","definition":"CHECK (((target_generation IS NULL) OR (embedding_policy IS NOT NULL)))"},
      {"table":"memory_embeddings","name":"memory_embeddings_chunk_index_check","type":"c","definition":"CHECK ((chunk_index >= 0))"},
      {"table":"memory_embeddings","name":"memory_embeddings_chunk_index_not_null","type":"n","definition":"NOT NULL chunk_index"},
      {"table":"memory_embeddings","name":"memory_embeddings_content_end_byte_not_null","type":"n","definition":"NOT NULL content_end_byte"},
      {"table":"memory_embeddings","name":"memory_embeddings_content_start_byte_check","type":"c","definition":"CHECK ((content_start_byte >= 0))"},
      {"table":"memory_embeddings","name":"memory_embeddings_content_start_byte_not_null","type":"n","definition":"NOT NULL content_start_byte"},
      {"table":"memory_embeddings","name":"memory_embeddings_embedded_at_not_null","type":"n","definition":"NOT NULL embedded_at"},
      {"table":"memory_embeddings","name":"memory_embeddings_embedding_dimension_check","type":"c","definition":"CHECK ((embedding_dimension = 1024))"},
      {"table":"memory_embeddings","name":"memory_embeddings_embedding_dimension_not_null","type":"n","definition":"NOT NULL embedding_dimension"},
      {"table":"memory_embeddings","name":"memory_embeddings_embedding_model_check","type":"c","definition":"CHECK ((embedding_model <> ''::text))"},
      {"table":"memory_embeddings","name":"memory_embeddings_embedding_model_not_null","type":"n","definition":"NOT NULL embedding_model"},
      {"table":"memory_embeddings","name":"memory_embeddings_embedding_not_null","type":"n","definition":"NOT NULL embedding"},
      {"table":"memory_embeddings","name":"memory_embeddings_embedding_policy_check","type":"c","definition":"CHECK ((embedding_policy <> ''::text))"},
      {"table":"memory_embeddings","name":"memory_embeddings_memory_uuid_fkey","type":"f","definition":"FOREIGN KEY (memory_uuid) REFERENCES memory_units(uuid) ON DELETE CASCADE"},
      {"table":"memory_embeddings","name":"memory_embeddings_memory_uuid_not_null","type":"n","definition":"NOT NULL memory_uuid"},
      {"table":"memory_embeddings","name":"memory_embeddings_pkey","type":"p","definition":"PRIMARY KEY (memory_uuid, chunk_index)"},
      {"table":"memory_embeddings","name":"memory_embeddings_source_revision_check","type":"c","definition":"CHECK ((source_revision > 0))"},
      {"table":"memory_embeddings","name":"memory_embeddings_source_revision_not_null","type":"n","definition":"NOT NULL source_revision"},
      {"table":"memory_embeddings","name":"memory_embeddings_target_generation_check","type":"c","definition":"CHECK ((target_generation > 0))"},
      {"table":"memory_embeddings","name":"memory_embeddings_title_path_not_null","type":"n","definition":"NOT NULL title_path"},
      {"table":"memory_graph_meta","name":"memory_graph_meta_dirty_not_null","type":"n","definition":"NOT NULL dirty"},
      {"table":"memory_graph_meta","name":"memory_graph_meta_graph_name_check","type":"c","definition":"CHECK ((graph_name <> ''::text))"},
      {"table":"memory_graph_meta","name":"memory_graph_meta_graph_name_not_null","type":"n","definition":"NOT NULL graph_name"},
      {"table":"memory_graph_meta","name":"memory_graph_meta_pkey","type":"p","definition":"PRIMARY KEY (graph_name)"},
      {"table":"memory_graph_meta","name":"memory_graph_meta_updated_at_not_null","type":"n","definition":"NOT NULL updated_at"},
      {"table":"memory_keywords","name":"memory_keywords_created_at_not_null","type":"n","definition":"NOT NULL created_at"},
      {"table":"memory_keywords","name":"memory_keywords_keyword_norm_check","type":"c","definition":"CHECK ((keyword_norm <> ''::text))"},
      {"table":"memory_keywords","name":"memory_keywords_keyword_norm_not_null","type":"n","definition":"NOT NULL keyword_norm"},
      {"table":"memory_keywords","name":"memory_keywords_memory_uuid_fkey","type":"f","definition":"FOREIGN KEY (memory_uuid) REFERENCES memory_units(uuid) ON DELETE CASCADE"},
      {"table":"memory_keywords","name":"memory_keywords_memory_uuid_keyword_norm_key","type":"u","definition":"UNIQUE (memory_uuid, keyword_norm)"},
      {"table":"memory_keywords","name":"memory_keywords_memory_uuid_not_null","type":"n","definition":"NOT NULL memory_uuid"},
      {"table":"memory_keywords","name":"memory_keywords_pkey","type":"p","definition":"PRIMARY KEY (uuid)"},
      {"table":"memory_keywords","name":"memory_keywords_uuid_not_null","type":"n","definition":"NOT NULL uuid"},
      {"table":"memory_keywords","name":"memory_keywords_weight_check","type":"c","definition":"CHECK (((weight IS NULL) OR ((weight >= 0) AND (weight <= 100))))"},
      {"table":"memory_relations","name":"memory_relations_check","type":"c","definition":"CHECK ((from_memory_uuid <> to_memory_uuid))"},
      {"table":"memory_relations","name":"memory_relations_created_at_not_null","type":"n","definition":"NOT NULL created_at"},
      {"table":"memory_relations","name":"memory_relations_from_memory_uuid_fkey","type":"f","definition":"FOREIGN KEY (from_memory_uuid) REFERENCES memory_units(uuid) ON DELETE CASCADE"},
      {"table":"memory_relations","name":"memory_relations_from_memory_uuid_not_null","type":"n","definition":"NOT NULL from_memory_uuid"},
      {"table":"memory_relations","name":"memory_relations_from_memory_uuid_to_memory_uuid_relation_t_key","type":"u","definition":"UNIQUE (from_memory_uuid, to_memory_uuid, relation_type)"},
      {"table":"memory_relations","name":"memory_relations_pkey","type":"p","definition":"PRIMARY KEY (uuid)"},
      {"table":"memory_relations","name":"memory_relations_relation_type_check","type":"c","definition":"CHECK ((relation_type = ANY (ARRAY['related_to'::text, 'supersedes'::text, 'depends_on'::text, 'conflicts_with'::text, 'elaborates'::text, 'applies_to'::text])))"},
      {"table":"memory_relations","name":"memory_relations_relation_type_not_null","type":"n","definition":"NOT NULL relation_type"},
      {"table":"memory_relations","name":"memory_relations_to_memory_uuid_fkey","type":"f","definition":"FOREIGN KEY (to_memory_uuid) REFERENCES memory_units(uuid) ON DELETE CASCADE"},
      {"table":"memory_relations","name":"memory_relations_to_memory_uuid_not_null","type":"n","definition":"NOT NULL to_memory_uuid"},
      {"table":"memory_relations","name":"memory_relations_uuid_not_null","type":"n","definition":"NOT NULL uuid"},
      {"table":"memory_relations","name":"memory_relations_weight_check","type":"c","definition":"CHECK (((weight IS NULL) OR ((weight >= 0) AND (weight <= 100))))"},
      {"table":"memory_search_index","name":"memory_search_index_all_text_not_null","type":"n","definition":"NOT NULL all_text"},
      {"table":"memory_search_index","name":"memory_search_index_content_text_not_null","type":"n","definition":"NOT NULL content_text"},
      {"table":"memory_search_index","name":"memory_search_index_indexed_at_not_null","type":"n","definition":"NOT NULL indexed_at"},
      {"table":"memory_search_index","name":"memory_search_index_keywords_text_not_null","type":"n","definition":"NOT NULL keywords_text"},
      {"table":"memory_search_index","name":"memory_search_index_memory_uuid_fkey","type":"f","definition":"FOREIGN KEY (memory_uuid) REFERENCES memory_units(uuid) ON DELETE CASCADE"},
      {"table":"memory_search_index","name":"memory_search_index_memory_uuid_not_null","type":"n","definition":"NOT NULL memory_uuid"},
      {"table":"memory_search_index","name":"memory_search_index_pkey","type":"p","definition":"PRIMARY KEY (memory_uuid)"},
      {"table":"memory_search_index","name":"memory_search_index_recall_when_text_not_null","type":"n","definition":"NOT NULL recall_when_text"},
      {"table":"memory_search_index","name":"memory_search_index_status_check","type":"c","definition":"CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'trashed'::text])))"},
      {"table":"memory_search_index","name":"memory_search_index_status_not_null","type":"n","definition":"NOT NULL status"},
      {"table":"memory_search_index","name":"memory_search_index_summary_text_not_null","type":"n","definition":"NOT NULL summary_text"},
      {"table":"memory_search_index","name":"memory_search_index_title_text_not_null","type":"n","definition":"NOT NULL title_text"},
      {"table":"memory_units","name":"memory_units_category_check","type":"c","definition":"CHECK ((category <> ''::text))"},
      {"table":"memory_units","name":"memory_units_category_check1","type":"c","definition":"CHECK ((category ~ '^[a-z][a-z0-9_]*$'::text))"},
      {"table":"memory_units","name":"memory_units_category_check2","type":"c","definition":"CHECK ((category <> 'share'::text))"},
      {"table":"memory_units","name":"memory_units_category_not_null","type":"n","definition":"NOT NULL category"},
      {"table":"memory_units","name":"memory_units_check","type":"c","definition":"CHECK (((status = 'trashed'::text) = (trashed_at IS NOT NULL)))"},
      {"table":"memory_units","name":"memory_units_content_not_null","type":"n","definition":"NOT NULL content"},
      {"table":"memory_units","name":"memory_units_created_at_not_null","type":"n","definition":"NOT NULL created_at"},
      {"table":"memory_units","name":"memory_units_pkey","type":"p","definition":"PRIMARY KEY (uuid)"},
      {"table":"memory_units","name":"memory_units_revision_not_null","type":"n","definition":"NOT NULL revision"},
      {"table":"memory_units","name":"memory_units_status_check","type":"c","definition":"CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'trashed'::text])))"},
      {"table":"memory_units","name":"memory_units_status_not_null","type":"n","definition":"NOT NULL status"},
      {"table":"memory_units","name":"memory_units_title_norm_check","type":"c","definition":"CHECK ((title_norm <> ''::text))"},
      {"table":"memory_units","name":"memory_units_title_norm_check1","type":"c","definition":"CHECK ((title_norm = normalize_title(title_norm)))"},
      {"table":"memory_units","name":"memory_units_title_norm_not_null","type":"n","definition":"NOT NULL title_norm"},
      {"table":"memory_units","name":"memory_units_updated_at_not_null","type":"n","definition":"NOT NULL updated_at"},
      {"table":"memory_units","name":"memory_units_uuid_not_null","type":"n","definition":"NOT NULL uuid"},
      {"table":"memory_usage","name":"memory_usage_memory_uuid_fkey","type":"f","definition":"FOREIGN KEY (memory_uuid) REFERENCES memory_units(uuid) ON DELETE CASCADE"},
      {"table":"memory_usage","name":"memory_usage_memory_uuid_not_null","type":"n","definition":"NOT NULL memory_uuid"},
      {"table":"memory_usage","name":"memory_usage_pkey","type":"p","definition":"PRIMARY KEY (memory_uuid)"},
      {"table":"memory_usage","name":"memory_usage_use_count_check","type":"c","definition":"CHECK ((use_count >= 0))"},
      {"table":"memory_usage","name":"memory_usage_use_count_not_null","type":"n","definition":"NOT NULL use_count"}
    ],
    "indexes": [
      {"table":"memory_changes","name":"memory_changes_memory_uuid_key","definition":"CREATE UNIQUE INDEX memory_changes_memory_uuid_key ON public.memory_changes USING btree (memory_uuid)"},
      {"table":"memory_changes","name":"memory_changes_pkey","definition":"CREATE UNIQUE INDEX memory_changes_pkey ON public.memory_changes USING btree (uuid)"},
      {"table":"memory_changes","name":"memory_changes_updated_at_idx","definition":"CREATE INDEX memory_changes_updated_at_idx ON public.memory_changes USING btree (updated_at)"},
      {"table":"memory_embedding_targets","name":"memory_embedding_targets_pkey","definition":"CREATE UNIQUE INDEX memory_embedding_targets_pkey ON public.memory_embedding_targets USING btree (memory_uuid)"},
      {"table":"memory_embeddings","name":"memory_embeddings_embedded_at_idx","definition":"CREATE INDEX memory_embeddings_embedded_at_idx ON public.memory_embeddings USING btree (embedded_at)"},
      {"table":"memory_embeddings","name":"memory_embeddings_embedding_hnsw_idx","definition":"CREATE INDEX memory_embeddings_embedding_hnsw_idx ON public.memory_embeddings USING hnsw (embedding vector_cosine_ops)"},
      {"table":"memory_embeddings","name":"memory_embeddings_pkey","definition":"CREATE UNIQUE INDEX memory_embeddings_pkey ON public.memory_embeddings USING btree (memory_uuid, chunk_index)"},
      {"table":"memory_graph_meta","name":"memory_graph_meta_pkey","definition":"CREATE UNIQUE INDEX memory_graph_meta_pkey ON public.memory_graph_meta USING btree (graph_name)"},
      {"table":"memory_keywords","name":"memory_keywords_keyword_norm_memory_uuid_idx","definition":"CREATE INDEX memory_keywords_keyword_norm_memory_uuid_idx ON public.memory_keywords USING btree (keyword_norm, memory_uuid)"},
      {"table":"memory_keywords","name":"memory_keywords_keyword_norm_trgm_idx","definition":"CREATE INDEX memory_keywords_keyword_norm_trgm_idx ON public.memory_keywords USING gin (keyword_norm gin_trgm_ops)"},
      {"table":"memory_keywords","name":"memory_keywords_memory_uuid_keyword_norm_key","definition":"CREATE UNIQUE INDEX memory_keywords_memory_uuid_keyword_norm_key ON public.memory_keywords USING btree (memory_uuid, keyword_norm)"},
      {"table":"memory_keywords","name":"memory_keywords_pkey","definition":"CREATE UNIQUE INDEX memory_keywords_pkey ON public.memory_keywords USING btree (uuid)"},
      {"table":"memory_relations","name":"memory_relations_from_memory_uuid_idx","definition":"CREATE INDEX memory_relations_from_memory_uuid_idx ON public.memory_relations USING btree (from_memory_uuid)"},
      {"table":"memory_relations","name":"memory_relations_from_memory_uuid_to_memory_uuid_relation_t_key","definition":"CREATE UNIQUE INDEX memory_relations_from_memory_uuid_to_memory_uuid_relation_t_key ON public.memory_relations USING btree (from_memory_uuid, to_memory_uuid, relation_type)"},
      {"table":"memory_relations","name":"memory_relations_pkey","definition":"CREATE UNIQUE INDEX memory_relations_pkey ON public.memory_relations USING btree (uuid)"},
      {"table":"memory_relations","name":"memory_relations_relation_type_idx","definition":"CREATE INDEX memory_relations_relation_type_idx ON public.memory_relations USING btree (relation_type)"},
      {"table":"memory_relations","name":"memory_relations_to_memory_uuid_idx","definition":"CREATE INDEX memory_relations_to_memory_uuid_idx ON public.memory_relations USING btree (to_memory_uuid)"},
      {"table":"memory_search_index","name":"memory_search_index_all_text_trgm_idx","definition":"CREATE INDEX memory_search_index_all_text_trgm_idx ON public.memory_search_index USING gin (all_text gin_trgm_ops)"},
      {"table":"memory_search_index","name":"memory_search_index_content_text_trgm_idx","definition":"CREATE INDEX memory_search_index_content_text_trgm_idx ON public.memory_search_index USING gin (content_text gin_trgm_ops)"},
      {"table":"memory_search_index","name":"memory_search_index_keywords_text_trgm_idx","definition":"CREATE INDEX memory_search_index_keywords_text_trgm_idx ON public.memory_search_index USING gin (keywords_text gin_trgm_ops)"},
      {"table":"memory_search_index","name":"memory_search_index_pkey","definition":"CREATE UNIQUE INDEX memory_search_index_pkey ON public.memory_search_index USING btree (memory_uuid)"},
      {"table":"memory_search_index","name":"memory_search_index_recall_when_text_trgm_idx","definition":"CREATE INDEX memory_search_index_recall_when_text_trgm_idx ON public.memory_search_index USING gin (recall_when_text gin_trgm_ops)"},
      {"table":"memory_search_index","name":"memory_search_index_status_idx","definition":"CREATE INDEX memory_search_index_status_idx ON public.memory_search_index USING btree (status)"},
      {"table":"memory_search_index","name":"memory_search_index_summary_text_trgm_idx","definition":"CREATE INDEX memory_search_index_summary_text_trgm_idx ON public.memory_search_index USING gin (summary_text gin_trgm_ops)"},
      {"table":"memory_search_index","name":"memory_search_index_title_text_trgm_idx","definition":"CREATE INDEX memory_search_index_title_text_trgm_idx ON public.memory_search_index USING gin (title_text gin_trgm_ops)"},
      {"table":"memory_units","name":"memory_units_category_status_idx","definition":"CREATE INDEX memory_units_category_status_idx ON public.memory_units USING btree (category, status)"},
      {"table":"memory_units","name":"memory_units_pending_active_title_unique","definition":"CREATE UNIQUE INDEX memory_units_pending_active_title_unique ON public.memory_units USING btree (category, title_norm) WHERE (status = ANY (ARRAY['pending'::text, 'active'::text]))"},
      {"table":"memory_units","name":"memory_units_pkey","definition":"CREATE UNIQUE INDEX memory_units_pkey ON public.memory_units USING btree (uuid)"},
      {"table":"memory_units","name":"memory_units_status_updated_at_idx","definition":"CREATE INDEX memory_units_status_updated_at_idx ON public.memory_units USING btree (status, updated_at)"},
      {"table":"memory_usage","name":"memory_usage_last_used_at_idx","definition":"CREATE INDEX memory_usage_last_used_at_idx ON public.memory_usage USING btree (last_used_at)"},
      {"table":"memory_usage","name":"memory_usage_pkey","definition":"CREATE UNIQUE INDEX memory_usage_pkey ON public.memory_usage USING btree (memory_uuid)"},
      {"table":"memory_usage","name":"memory_usage_use_count_idx","definition":"CREATE INDEX memory_usage_use_count_idx ON public.memory_usage USING btree (use_count)"}
    ],
    "sequences": [
      {"name":"memory_embedding_targets_generation_seq","usage":true,"select":true,"update":true}
    ],
    "functions": [
      {"name":"bump_memory_units_revision","definition":"CREATE OR REPLACE FUNCTION public.bump_memory_units_revision()\n RETURNS trigger\n LANGUAGE plpgsql\nAS $function$\n                BEGIN\n                    NEW.revision := OLD.revision + 1;\n                    RETURN NEW;\n                END;\n                $function$\n"},
      {"name":"normalize_title","definition":"CREATE OR REPLACE FUNCTION public.normalize_title(input text)\n RETURNS text\n LANGUAGE sql\n IMMUTABLE\nAS $function$\n            SELECT regexp_replace(lower(trim(input)), '[[:space:]]+', ' ', 'g');\n        $function$\n"}
    ],
    "role": [
      {"superuser":false,"create_database":false,"create_role":false,"create_schema":true}
    ],
    "memory_counts": [
    ],
    "normalization": [
      {"expected":"compat_alpha note","actual":"compat_alpha note","passed":true},
      {"expected":"兼容 样本 二","actual":"兼容 样本 二","passed":true}
    ]
  }
}
```

</details>

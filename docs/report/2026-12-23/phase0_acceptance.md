# 阶段 0：兼容契约与实现设计验收

- **日期**：2026-12-23。
- **状态**：阶段 0 已完成验收（兼容契约、实现设计与独立测试环境就绪）。
- **验收依据**：兼容清单、数据库边界与新功能契约明确，旧计划中的 HTTP Client、鉴权转发与仅访问业务表的权限假设已纠正。
- **测试目标**：`demo → mem_demo`；契约允许演示只配置 demo，额外 profile 不作为本阶段设计前置。

## 1. 本阶段交付与证据

| 项目 | 已完成结果 | 证据 |
| --- | --- | --- |
| P0-1 兼容契约 | 当前 Rust 31 个方法/路径与映射一致，前端 27 个封装全部覆盖；新增 11 个方法/路径已有设计 | [接口/模块映射](../2026-12-18/python_server_api_mapping.md)、[契约](../2026-12-12/mem_v2_contract.md) |
| P0-2a 数据边界 | 九张 public 表、状态/revision/hash、审核/回收站、搜索/向量规则已对照源码；实库字段与关键约束匹配 | [兼容清单](../2026-12-18/postgres_cli_compatibility.md)、[实库核验](demo_postgres_validation.md) |
| P0-2b 测试环境就绪 | demo 连通，现有 public 与 identity sequence 权限齐全；空 mem schema 已准备；事务探针实测 mem CRUD/identity sequence 权限并完整清理；CLI 只读调用成功 | [schema 准备](demo_mem_schema_preparation.md)、下文原始响应 |
| P0-2b 验收设计 | C01–C10 步骤和断言、A/B 两条合法 JSON 输入已固定；core 分类可用；运行时 UUID/revision/hash 留待用例实际创建时采集 | [合成输入与交叉用例](../2026-12-18/postgres_cli_compatibility.md) |
| P0-3 实现设计 | API、内部记忆服务、仓储、Provider、事务与模块边界明确；补充按 profile 复用有界连接池、Alembic schema/版本表与权限归属 | [实现映射](../2026-12-18/python_server_api_mapping.md)、[契约](../2026-12-12/mem_v2_contract.md) |

新增 app health 的免登录、无项目选择及 `meta.project = null` 保持设计约定；本阶段完成契约设计，接口实现属于后续阶段。

当前 Rust 相对原设计基线仅 `src/api/mod.rs` 的连接池参数与相应测试发生变化，接口方法/路径未变化。Rust 池基线为每 profile 最大 2、最小 0、idle timeout 60 秒、acquire timeout 10 秒；Python 设计按 profile 延迟复用池，以最大 2 并发连接、10 秒获取超时作为初始边界，不新增原配置必填字段。

## 2. 消除阶段间循环依赖

此前阶段 0 待办混入了后续实现产物。以下验收要求全部保留，当前均未标记为运行通过：

| 原待办 | 正确归属 | 当前状态 |
| --- | --- | --- |
| 六张业务表实际落地 | P2-1，以 Alembic 创建 mem 业务表与技术版本表 | 待实现 |
| 六张实表及其 sequence 的实际权限 | P5-1b，在迁移完成后核验运行账号权限 | 待执行 |
| C01–C10 Python/Rust 交叉用例、A/B 实际创建与 UUID/revision/hash 采集 | P5-1a，依赖阶段 1 的 Python API；C07 跨 profile 部分需要额外隔离目标 | 待执行 |

阶段 0 的验收是契约、实现设计与独立测试环境就绪。事务探针证明当前账号有创建与访问新增对象的能力，不能替代未来六张实表的迁移结果或运行验收。CLI 空库查询证明配置、连接和协议就绪，检索语义与跨端行为仍按原计划在阶段 5 验证。

A 的输入用于 C01 的 Rust CLI 创建，B 的输入用于 C02 的 Python 创建；本阶段固定输入，避免提前创建 B 改变 C02 的起始条件。

## 3. 收尾检查结果

- 接口静态对照无缺失；原 API 请求/响应、鉴权、项目头与错误码沿用已核对契约。
- 两个标题规范化样本通过；向量配置和列类型均为 1024。
- mem 探针 INSERT/SELECT/UPDATE/DELETE、identity sequence USAGE/SELECT/UPDATE 全部通过。
- 探针表与 identity sequence 已回滚移除，mem 对象数量 0 → 0；现有记忆数据未改动。
- Rust CLI `search_memory`：退出码 0、state=success、error=null，demo 空库结果为 0。
- 六张业务表与跨端运行测试继续保留为后续未完成验收项。

## 4. 原始响应与复现

接口静态对照：

```json
{
  "rust_methods": 31,
  "mapped_existing": 31,
  "mapped_new": 11,
  "frontend_wrappers": 27,
  "server_unmapped": [],
  "mapping_without_server": [],
  "frontend_without_server": []
}
```

事务权限探针：

```json
{
  "profile": "demo",
  "database": "mem_demo",
  "checks": {
    "insert": true,
    "select": true,
    "update": true,
    "delete": true,
    "sequence_usage": true,
    "sequence_select": true,
    "sequence_update": true,
    "table_removed": true,
    "sequence_removed": true,
    "schema_objects_unchanged": true
  },
  "objects_before": 0,
  "objects_after": 0,
  "rolled_back": true
}
```

CLI 就绪检查：

```json
{
  "exit_code": 0,
  "state": "success",
  "error": null,
  "tool": "search_memory",
  "profile": "demo",
  "count": 0,
  "result_count": 0,
  "elapsed_seconds": 1.525338469
}
```

CLI 命令：

```sh
mem012 --profile demo --args '{"tool":"search_memory","params":{"query":"阶段 0 demo 测试库就绪检查","limit":1,"terms":{"include":["p0_compatibility_ready_probe"]},"filters":["title"]}}'
```

权限探针通过临时环境执行，生效配置沿用 `MEM012_CONFIG`，连接字符串及密钥不输出：

```text
uv run --no-project --with 'psycopg[binary]>=3.2,<4' python -
```

```python
import json,os,sys,tomllib,uuid
import psycopg
from psycopg import sql
from psycopg.rows import dict_row
# What：在 demo 的 mem schema 中实测 CRUD 与 identity 序列权限。
# Why：使用独立探针并回滚全部对象，验证运行账号能力而不提前创建业务表。
with open(os.environ["MEM012_CONFIG"],"rb") as f: cfg=tomllib.load(f)
table="p0_permission_probe_"+uuid.uuid4().hex[:12]; target=sql.Identifier("mem",table); qualified="mem."+table
schema_sql="SELECT n.nspowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AS owned,has_schema_privilege(current_user,n.oid,'USAGE') AS usage,has_schema_privilege(current_user,n.oid,'CREATE') AS can_create,(SELECT count(*) FROM pg_class WHERE relnamespace=n.oid) AS objects FROM pg_namespace n WHERE n.nspname='mem'"
try:
    with psycopg.connect(cfg["database"]["demo"],connect_timeout=8,row_factory=dict_row) as conn:
        conn.execute("SET LOCAL statement_timeout='10s'")
        database=conn.execute("SELECT current_database() AS name").fetchone()["name"]
        if database!="mem_demo": raise RuntimeError("unexpected_database")
        before=conn.execute(schema_sql).fetchone()
        if not before or not all(before[k] for k in ("owned","usage","can_create")): raise RuntimeError("schema_not_ready")
        conn.execute(sql.SQL("CREATE TABLE {} (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,payload text NOT NULL)").format(target))
        identity=conn.execute(sql.SQL("INSERT INTO {} (payload) VALUES (%s) RETURNING id").format(target),("phase0",)).fetchone()["id"]
        selected=conn.execute(sql.SQL("SELECT payload FROM {} WHERE id=%s").format(target),(identity,)).fetchone()["payload"]=="phase0"
        updated=conn.execute(sql.SQL("UPDATE {} SET payload=%s WHERE id=%s RETURNING payload").format(target),("phase0-updated",identity)).fetchone()["payload"]=="phase0-updated"
        deleted=conn.execute(sql.SQL("DELETE FROM {} WHERE id=%s").format(target),(identity,)).rowcount==1
        sequence=conn.execute("SELECT pg_get_serial_sequence(%s,'id') AS name,has_sequence_privilege(current_user,pg_get_serial_sequence(%s,'id'),'USAGE') AS usage,has_sequence_privilege(current_user,pg_get_serial_sequence(%s,'id'),'SELECT') AS select,has_sequence_privilege(current_user,pg_get_serial_sequence(%s,'id'),'UPDATE') AS update",(qualified,qualified,qualified,qualified)).fetchone()
        conn.rollback()
        after=conn.execute(schema_sql).fetchone()
        cleanup=conn.execute("SELECT to_regclass(%s) IS NULL AS table_removed,to_regclass(%s) IS NULL AS sequence_removed",(qualified,sequence["name"])).fetchone()
        checks={"insert":isinstance(identity,int) and identity>0,"select":selected,"update":updated,"delete":deleted,"sequence_usage":sequence["usage"],"sequence_select":sequence["select"],"sequence_update":sequence["update"],"table_removed":cleanup["table_removed"],"sequence_removed":cleanup["sequence_removed"],"schema_objects_unchanged":before["objects"]==after["objects"]}
        if not all(checks.values()): raise RuntimeError("permission_probe_failed")
    print(json.dumps({"profile":"demo","database":database,"checks":checks,"objects_before":before["objects"],"objects_after":after["objects"],"rolled_back":True},ensure_ascii=False))
except Exception as exc:
    print(json.dumps({"error_type":type(exc).__name__,"sqlstate":getattr(exc,"sqlstate",None),"reason":str(exc) if type(exc) is RuntimeError else None}))
    sys.exit(1)
```

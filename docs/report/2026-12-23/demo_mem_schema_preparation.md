# P0-2b.2a：demo 测试库 mem schema 准备

- **日期**：2026-12-23。
- **状态**：空 mem schema 已创建并提交，归属与有效 USAGE/CREATE 权限核验通过；本轮逻辑切片完成。
- **阶段 0 收尾**：后续事务权限探针与 CLI 就绪检查也已通过，整体设计与测试环境已验收，见 [验收报告](phase0_acceptance.md)。
- **目标**：在 `demo → mem_demo` 中准备空的 `mem` schema，由当前运行账号持有并具备 USAGE/CREATE 权限。
- **依据**：`mem_v2_contract.md:17` 允许演示只配置 demo，`:340` 规定新增六张业务表位于 mem 且由 Alembic 管理。
- **关联**：[首次只读核验](demo_postgres_validation.md)、[兼容清单](../2026-12-18/postgres_cli_compatibility.md)、[实施计划](../../cook/2026-12-18/dev_implementation_plan.md)。

## 1. 本轮逻辑切片

唯一 DDL 为：

```sql
-- What：准备新增业务对象所需的命名空间。
-- Why：业务表由后续 Alembic 迁移管理，先确定 schema 与运行账号的边界。
CREATE SCHEMA IF NOT EXISTS mem AUTHORIZATION CURRENT_USER;
```

执行前检查生效配置的业务 schema 为 mem、实际数据库名为 mem_demo；已有同名 schema 必须由当前运行账号持有且为空。目标或已有对象不符时停止，交由用户确认。

使用当前 profile 账号创建，因此 schema 的 USAGE/CREATE 由拥有关系提供，无需额外修改 ACL。本轮范围限于 schema；新增业务表、样本、模型调用、原有 public 对象及其他 profile 配置均不在本切片内。

## 2. 验证与剩余范围

本切片静态审阅 SQL 与保护逻辑；执行时读取 schema 归属、有效 USAGE/CREATE 权限及对象数。后置条件通过后提交事务，异常时由连接上下文回滚。

本轮执行一条 CREATE SCHEMA，提交事务成功。执行前不存在 mem schema，执行后当前运行账号持有它，USAGE/CREATE 均为 true，schema 对象数为 0。

```json
{
  "profile": "demo",
  "database": "mem_demo",
  "created": true,
  "before": null,
  "after": {
    "owned_by_runtime_role": true,
    "usage": true,
    "can_create": true,
    "objects": 0
  },
  "committed": true
}
```

业务对象创建后仍须在阶段 5 核验实际 DML、schema USAGE 与 identity sequence 权限，并运行 Python/Rust 交叉用例。本报告仅记录 schema 准备，阶段 0 整体验收还包含后续权限探针、CLI 就绪和契约/设计复核，见关联验收报告。

## 3. 执行脚本

生效配置沿用 `MEM012_CONFIG`；通过临时 uv/psycopg 环境运行，连接字符串与 API key 不输出。

```text
uv run --no-project --with 'psycopg[binary]>=3.2,<4' python -
```

```python
import json, os, sys, tomllib
import psycopg
from psycopg.rows import dict_row
# What：为 demo 测试库准备空的 mem schema，并核验归属和权限。
# Why：隔离新增业务对象；目标或已有对象不符时停止，避免误改。
with open(os.environ["MEM012_CONFIG"], "rb") as f: cfg = tomllib.load(f)
schema_query = "SELECT n.nspowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AS owned_by_runtime_role,has_schema_privilege(current_user,n.oid,'USAGE') AS usage,has_schema_privilege(current_user,n.oid,'CREATE') AS can_create,(SELECT count(*) FROM pg_class WHERE relnamespace=n.oid) AS objects FROM pg_namespace n WHERE n.nspname='mem'"
try:
    if cfg.get("app",{}).get("business_schema","mem") != "mem": raise RuntimeError("configured_business_schema_mismatch")
    with psycopg.connect(cfg["database"]["demo"],connect_timeout=8,row_factory=dict_row) as conn:
        conn.execute("SET LOCAL statement_timeout = '10s'")
        database = conn.execute("SELECT current_database() AS name").fetchone()["name"]
        if database != "mem_demo": raise RuntimeError("unexpected_database")
        before = conn.execute(schema_query).fetchone()
        if before and not before["owned_by_runtime_role"]: raise RuntimeError("schema_owner_mismatch")
        if before and before["objects"] != 0: raise RuntimeError("schema_not_empty")
        created = before is None
        if created: conn.execute("CREATE SCHEMA IF NOT EXISTS mem AUTHORIZATION CURRENT_USER")
        after = conn.execute(schema_query).fetchone()
        if not after or not all(after[k] for k in ("owned_by_runtime_role","usage","can_create")) or after["objects"] != 0:
            raise RuntimeError("schema_postcondition_failed")
        conn.commit()
    print(json.dumps({"profile":"demo","database":database,"created":created,"before":before,"after":after,"committed":True},ensure_ascii=False))
except Exception as exc:
    print(json.dumps({"profile":"demo","error_type":type(exc).__name__,"sqlstate":getattr(exc,"sqlstate",None),"reason":str(exc) if type(exc) is RuntimeError else None}))
    sys.exit(1)
```

# 数据访问与初始化

SQL 数据库保存账号、扩展实例配置、图片记录、副本定位和后台任务进度，不保存图片字节。站点运行设置（品牌、并发限制、缓存与防盗链等）以及已安装主题的配置与启用状态保存在 `DATA_DIR/site-settings.json`，不在 SQL 数据库中。

## 数据与配置的关系

| 表域             | 主要表                                                                          | 保存内容                                                                                                  |
| ---------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 账号与鉴权       | `users`、`sessions`、`api_tokens`、`user_upload_profiles`、`daily_upload_usage` | 用户角色与配额、登录会话、API 令牌、可用上传配置授权与按日上传计数                                        |
| 插件实例         | `plugin_instances`                                                              | 路径、存储或处理步骤实例的配置 `config_json`、加密凭据 `secrets_encrypted` 与初始化错误 `init_error_json` |
| 存储组与上传配置 | `storage_groups`、`storage_group_members`、`upload_profiles`                    | 存储源编组与选源策略，以及绑定路径实例、存储组、上传/保存后处理链与公开前缀的上传配置                     |
| 处理链与步骤     | `pipelines`、`pipeline_steps`                                                   | 上传、访问（全局唯一）与保存后处理链，定义步骤顺序、不适用策略与开放请求参数                              |
| 文件、副本与任务 | `files`、`file_replicas`、`tasks`、`upload_sessions`                            | 公开路径与元数据、各存储源副本定位与状态、后台写入/保存后/删除任务进度及分片上传会话                      |
| 归类             | `tags`、`collections`、`file_tags`、`collection_files`                          | 注册用户的标签、集合及与文件的多对多关联                                                                  |
| 存储源清理       | `source_cleanup_jobs`、`source_cleanup_items`                                   | 按存储源批量删除或解除关联的任务、已清除图片计数 `removed_item_count` 及目标副本快照                      |

完整业务类型与仓储方法定义在 `src/persistence/port.ts`。

## 使用数据访问接口

核心服务持有 `Persistence`，通过回调获取事务作用域内的 `Repositories`：

```ts
import type { Persistence } from "../persistence/port";

export async function listEnabledProfiles(db: Persistence) {
  return db.read(async (r) => {
    const profiles = await r.profiles();
    return profiles.filter((profile) => profile.enabled);
  });
}
```

| 接口                       | 用途                                                     |
| -------------------------- | -------------------------------------------------------- |
| `db.read(callback)`        | 在一致的事务快照中读取数据                               |
| `db.transaction(callback)` | 在同一事务内复查前置条件并原子更新多条记录               |
| `Repositories`             | 业务数据访问方法集合；仅在当前回调内有效，不可跨回调缓存 |

状态变更须在事务内重新读取记录并核对前置条件；`saveFile(value, expectedStatus)` 等写方法会校验预期状态以拦截并发覆盖。涉及文件、副本与任务联动的操作应复用 `src/core/` 已有方法。

## 事务与外部操作

PostgreSQL 发生序列化冲突时，持久化层最多重试事务五次，并随机错开重试时间，减少重复冲突。遇到死锁时最多重试两次。**事务回调可能执行多次，内部只能包含纯数据库操作**。

存储读写、插件调用、网络通知和本地文件删除均须放在事务外：先在事务中登记或领取工作，在事务外执行外部操作，再开事务复查当前状态并提交结果。中断恢复与晚到结果处理见[文件、副本与任务状态机](./states.md)。

## 数据库共用实现

| 文件（`src/persistence/`）             | 职责                                                                       |
| -------------------------------------- | -------------------------------------------------------------------------- |
| `open.ts`                              | 配置 `DATABASE_URL` 时连接 PostgreSQL，否则打开 `DATA_DIR/database.sqlite` |
| `port.ts`                              | 业务数据模型与异步仓储接口                                                 |
| `repositories.ts`                      | 基于 Kysely 的双库共用查询与字段类型转换                                   |
| `store.ts`                             | 事务封装、唯一键/外键冲突转换与 PostgreSQL 序列化冲突重试                  |
| `sqlite/store.ts`、`postgres/store.ts` | 连接池/Worker 配置、初始表结构创建与 `schema_info` 校验                    |

SQLite 启用外键、WAL 和忙等待；PostgreSQL 读取事务使用 `repeatable read`，写入事务使用 `serializable`。布尔字段统一存为 `0/1` 整数，时间戳统一存为 Unix 毫秒整数，由 `repositories.ts` 与 `values.ts` 转换。

## 修改数据库结构

表结构定义在 `src/persistence/sqlite/001_initial.sql` 与 `src/persistence/postgres/001_initial.sql`，修改时同步更新两份 SQL、`port.ts`、`repositories.ts` 及相关业务逻辑。应用启动时会计算 SQL 文件 SHA-256 并与 `schema_info` 表比对，不一致时拒绝启动。

服务首次启动会自动初始化空数据库；也可在停止服务且配置好 `.env` 后手动执行 `bun run init-db`（该命令通过 `bootstrap` 完整打开应用，会一并加载插件并执行恢复流程）。

## 必要验证

运行 SQLite 持久化契约测试：

```sh
bun test tests/persistence.test.ts
```

修改共用查询或初始表结构后，需使用具备创建 schema 权限的测试库运行 PostgreSQL 契约与集成验证：

```sh
TEST_POSTGRES_URL=postgresql://picloom:password@127.0.0.1:5432/picloom_test bun run test:postgres
```

测试每次创建独立随机 schema 并在结束时清理。新增通用仓储方法时优先补充到双库共用的 `tests/persistence.contract.ts`；如需让基于 `tests/helpers.ts` `fixture()` 的业务单测改跑 PostgreSQL，可传入环境变量 `TEST_FIXTURE_POSTGRES_URL`。

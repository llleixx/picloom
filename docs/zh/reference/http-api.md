# HTTP API

脚本可使用 API 令牌上传和管理本人图库。账户和站点管理需要登录会话。

## 认证方式

| 凭证     | 用途                                                                                             | 携带方式                                                    |
| -------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| API 令牌 | 按授权范围上传、查询、归类、替换或删除本人图片                                                   | `Authorization: Bearer <token>`                             |
| 登录会话 | 全部管理操作，也可直接用于上传                                                                   | `session` Cookie；非 `GET`/`HEAD` 请求须携带 `X-CSRF-Token` |
| 分片密钥 | 上传分片、查询进度、完成或取消对应分片会话                                                       | `X-Upload-Key: <uploadKey>`                                 |
| 无凭证   | 公开图片与主题资源、`/api/client-settings`、`/api/theme`，以及匿名查询上传配置和已开放的游客上传 | 不携带认证头或会话 Cookie                                   |

### API 令牌权限

| 权限                            | 允许的请求                                                                                                                                                                                                             |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `files:upload`                  | `GET /api/upload-profiles`、`GET /api/upload-defaults`、`POST /api/files`、`POST /api/files/from-url`、`POST /api/uploads`                                                                                             |
| `files:read`                    | `GET /api/files`、`GET /api/files/:id`、`GET /api/files/by-path?path=...`、`GET` 或 `HEAD /api/files/:id/thumbnail`、`GET /api/tags`、`GET /api/collections`、`GET /api/collections/:id`、`GET /api/access-parameters` |
| `files:organize`                | 在 `/api/tags`、`/api/collections` 上用 `POST` 创建，在对应的 `/:id` 上用 `PATCH` 修改或 `DELETE` 删除。批量归类用 `POST /api/files/batch-tags` 或 `POST /api/files/batch-collections`                                 |
| `files:delete`                  | `DELETE /api/files/:id`、`POST /api/files/batch-delete`（仅整图删除，不能传 `sourceId`）                                                                                                                               |
| `files:upload` + `files:delete` | `POST /api/files/:id/replace`，新图的上传配置必须在授权范围内                                                                                                                                                          |

即使令牌由 Owner 或 Admin 创建，也只能访问本人名下的图片、标签和集合。访问他人或访客图片返回 `404`。其他受保护的接口需要登录会话，包括令牌管理、审核和副本管理。

缺少权限返回 `403 FORBIDDEN`。上传及查询上传配置时，凭证无效返回 `401`，缺少 `files:upload` 返回 `403`，两者都不会降级为游客。仅可使用账户和令牌共同允许的上传配置。API 请求若携带 `Origin` 头，且站点已配置 `publicOrigin`，两者必须完全一致。

## 上传一张图片

先[创建 API 令牌](../guide/access.md#api-令牌)并勾选「上传」。在 Bash 中查询可用的上传配置：

```sh
export PICLOOM_URL='https://pic.example.com'
export PICLOOM_TOKEN='YOUR_API_TOKEN'
curl --fail-with-body "$PICLOOM_URL/api/upload-profiles" \
  -H "Authorization: Bearer $PICLOOM_TOKEN"
```

选择响应数组中 `available: true` 的条目，将其 `id` 填入变量（也可在后台 **配置 → 上传配置** 复制 ID），上传本地 `photo.jpg`：

```sh
export PICLOOM_PROFILE_ID='YOUR_PROFILE_ID'

curl --fail-with-body "$PICLOOM_URL/api/files" \
  -H "Authorization: Bearer $PICLOOM_TOKEN" \
  -F "profileId=$PICLOOM_PROFILE_ID" \
  -F 'file=@photo.jpg'
```

`POST /api/files` 接收 `multipart/form-data`，每次上传一张图片（让客户端自动生成 `Content-Type` 与 boundary）：

| 表单字段       | 必填 | 内容                                                                               |
| -------------- | ---- | ---------------------------------------------------------------------------------- |
| `file`         | 是   | 图片文件，受全局、用户与上传配置大小上限约束                                       |
| `profileId`    | 否   | 上传配置 ID；省略时按[默认上传配置](#默认上传配置)解析                             |
| `organization` | 否   | 初始归类 JSON 字符串，如 `{"tagIds":["TAG_ID"],"collectionIds":["COLLECTION_ID"]}` |
| `params`       | 否   | 请求参数 JSON 字符串（≤ 8192 字符），对应参数须已在上传处理链步骤中勾选开放        |

multipart 文本字段单项不超过 64 KiB。`organization` 可关联本人已有的标签和集合，令牌仅需 `files:upload`。访客上传不支持归类；上传处理链与保存后处理链可继续调整注册用户图片的归类。若分片传输或导入期间某个目标分类被删除，发布时跳过该关联；初始提交无效或越权分类直接报错。

上传成功返回 HTTP `201`：

```json
{
  "id": "c95011dd-dba9-416d-a7b4-2812b2f7e87c",
  "url": "https://img.example.com/i/9b7c6d5e4f304162a8b9c0d1e2f34567.jpg"
}
```

返回时至少一份副本已完成写入并发布公开路径，其余副本写入与保存后处理链仍在后台异步执行。

## 请求参数的值

请求参数由处理插件的 `paramsSchema` 声明，并由管理员在上传处理链或访问处理链步骤中逐项开放。未声明或未开放的参数会被忽略；未传入的参数保持缺失，服务端不补入 Schema `default`。

- **上传 `params`**：使用真实 JSON 标量（如 `{"w":1600,"enabled":false}`），数值和布尔值不能传成字符串。
- **访问查询参数**：附加在图片 URL 查询字符串中（如 `?w=1600&enabled=false`），按声明类型解析，布尔值只接受 `true` 或 `false`，同一标量参数不可重复出现。可通过 `GET /api/access-parameters`（登录会话或 `files:read`）查询当前全局访问处理链已开放的参数定义。

## 从 URL 上传

`POST /api/files/from-url` 接收 JSON，仅执行上传处理链的固定配置（不接受 `params`），成功返回 `201` 与 `{ id, url }`：

| 字段           | 类型     | 必填 | 说明                                                        |
| -------------- | -------- | ---- | ----------------------------------------------------------- |
| `url`          | `string` | 是   | 远端图片 HTTP(S) URL，≤ 8192 字符，受地址安全与大小上限校验 |
| `profileId`    | `string` | 否   | 上传配置 ID；省略时按[默认上传配置](#默认上传配置)解析      |
| `organization` | `object` | 否   | `{ tagIds?: string[], collectionIds?: string[] }`           |

```sh
jq -n --arg profile "$PICLOOM_PROFILE_ID" \
  --arg url 'https://example.com/photo.jpg' \
  '{profileId: $profile, url: $url}' |
  curl --fail-with-body "$PICLOOM_URL/api/files/from-url" \
    -H "Authorization: Bearer $PICLOOM_TOKEN" \
    -H 'Content-Type: application/json' --data-binary @-
```

## 分片上传

全部分片上传合并后，统一进入处理链与存储写入流程。

| 步骤     | 请求                                | 输入 / 成功响应                                                                                                                                |
| -------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 创建会话 | `POST /api/uploads`                 | JSON：`size`（总字节数），可选 `profileId`、`name`、`params`（JSON 对象）、`organization`；`201` 返回 `{ id, uploadKey, partSize, expiresAt }` |
| 上传分片 | `PUT /api/uploads/:id/parts/:index` | 原始字节流（`index` 从 `0` 起，仅末片可短于 `partSize`）；返回 `200` `{ "ok": true }`                                                          |
| 查询进度 | `GET /api/uploads/:id`              | 返回会话状态、`partSize`、`expiresAt`（毫秒时间戳）与已接收索引数组 `parts`                                                                    |
| 完成上传 | `POST /api/uploads/:id/complete`    | 返回 `200` `{ id, url }`（最终文件 ID 与公开链接）                                                                                             |
| 取消会话 | `DELETE /api/uploads/:id`           | 返回 `200` `{ "ok": true }`                                                                                                                    |

创建后的四个接口仅需 `X-Upload-Key` 请求头。完成上传时会复核来源令牌仍有效、具备 `files:upload` 且允许使用该配置。以下顺序分片示例适用于 Bash、jq 与 GNU `split`：

```sh
set -euo pipefail
PICLOOM_PARTS_DIR=$(mktemp -d)
trap 'rm -rf "$PICLOOM_PARTS_DIR"' EXIT

jq -n --arg profile "$PICLOOM_PROFILE_ID" \
  --argjson size "$(wc -c < photo.jpg)" \
  '{profileId: $profile, size: $size, name: "photo.jpg"}' |
  curl --fail-with-body "$PICLOOM_URL/api/uploads" \
    -H "Authorization: Bearer $PICLOOM_TOKEN" \
    -H 'Content-Type: application/json' --data-binary @- \
    > "$PICLOOM_PARTS_DIR/session.json"

PICLOOM_SESSION_ID=$(jq -r '.id' "$PICLOOM_PARTS_DIR/session.json")
PICLOOM_UPLOAD_KEY=$(jq -r '.uploadKey' "$PICLOOM_PARTS_DIR/session.json")
PICLOOM_PART_SIZE=$(jq -r '.partSize' "$PICLOOM_PARTS_DIR/session.json")
split -b "$PICLOOM_PART_SIZE" -d -a 6 photo.jpg "$PICLOOM_PARTS_DIR/part-"
PICLOOM_PART_INDEX=0
for part in "$PICLOOM_PARTS_DIR"/part-*; do
  curl --fail-with-body \
    "$PICLOOM_URL/api/uploads/$PICLOOM_SESSION_ID/parts/$PICLOOM_PART_INDEX" \
    -X PUT -H "X-Upload-Key: $PICLOOM_UPLOAD_KEY" --data-binary "@$part"
  PICLOOM_PART_INDEX=$((PICLOOM_PART_INDEX + 1))
done
curl --fail-with-body \
  "$PICLOOM_URL/api/uploads/$PICLOOM_SESSION_ID/complete" \
  -X POST -H "X-Upload-Key: $PICLOOM_UPLOAD_KEY"
```

断点续传时先 `GET /api/uploads/:id`，仅补传 `parts` 中缺失的分片；并发度可参考 `GET /api/client-settings` 中的 `chunkedUpload.concurrency`。

## 默认上传配置

普通上传、URL 上传和创建分片会话省略 `profileId` 时，优先使用用户默认上传配置，未设置用户默认时使用站点默认。未配置任何默认项返回 `DEFAULT_PROFILE_REQUIRED`；已配置的默认项被删除、禁用或超出当前凭证权限时直接报错，不回退到其他配置。分片会话在创建时固定解析结果。

- `GET /api/upload-defaults`：返回 `{ defaultProfileId, userDefaultProfileId, siteDefaultProfileId }`（`siteDefaultProfileId` 仅在当前身份有权使用时非空）。
- `PUT /api/auth/upload-default`：登录会话设置当前用户的默认配置，JSON `{ "profileId": "..." }`（传 `null` 恢复跟随站点），返回最新 `UploadDefaults`。
- `PUT /api/site-upload-default`：管理员会话设置站点默认配置，格式同上（传 `null` 清除站点默认）。

## 登录、账户与用户管理

以下示例登录并读取 `csrfToken`：

```sh
set -euo pipefail
umask 077
PICLOOM_AUTH_DIR=$(mktemp -d)
trap 'rm -rf "$PICLOOM_AUTH_DIR"' EXIT
read -r -p 'Username: ' PICLOOM_USERNAME
read -r -s -p 'Password: ' PICLOOM_PASSWORD
printf '\n'
jq -n --arg username "$PICLOOM_USERNAME" --arg password "$PICLOOM_PASSWORD" \
  '{username: $username, password: $password}' |
  curl --fail-with-body "$PICLOOM_URL/api/auth/login" \
    -H 'Content-Type: application/json' --data-binary @- \
    -c "$PICLOOM_AUTH_DIR/cookies"
unset PICLOOM_PASSWORD

curl --fail-with-body "$PICLOOM_URL/api/auth/session" \
  -b "$PICLOOM_AUTH_DIR/cookies" > "$PICLOOM_AUTH_DIR/session.json"
PICLOOM_CSRF=$(jq -r '.csrfToken' "$PICLOOM_AUTH_DIR/session.json")
```

### 会话、令牌与用户接口

除登录和退出外，以下接口均要求有效的登录会话。使用会话执行写操作（包括退出有效会话）须带 `X-CSRF-Token`。

除退出登录外，校验 `session` Cookie 时发现会话无效或已过期，服务端会返回 `401 UNAUTHORIZED`，将 `error.details.reason` 设为 `SESSION_INVALID`，并通过 `Set-Cookie` 清除旧 Cookie。游客查询会话也会收到 `401`，但没有该标记。如果浏览器已删除 Cookie，仍带 `X-CSRF-Token` 的上传请求也会返回 `401`，避免图片意外归到游客名下。

网页检测到登录过期后会跳转到登录页并提示一次。重新登录可返回原页面，也可直接回到首页，按站点设置使用游客上传。

| 请求                           | 权限     | 输入与结果                                                                                                                                          |
| ------------------------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/login`         | 公开     | JSON `{ username, password }`；设置 `session` Cookie 并返回 `{ user }`                                                                              |
| `GET /api/auth/session`        | 登录会话 | 返回 `{ user: { id, username, role }, csrfToken }`                                                                                                  |
| `POST /api/auth/logout`        | 会话可选 | 撤销有效会话并清除 Cookie，返回 `200` 和 `{ "ok": true }`。会话已失效或不存在时也清除 Cookie 并返回相同结果。                                       |
| `POST /api/auth/password`      | 登录会话 | JSON `{ oldPassword, password }`（新密码 ≥ 6 字符）；修改密码并使所有会话失效，保留 API 令牌                                                        |
| `GET /api/tokens`              | 登录会话 | 列出当前用户的令牌（`id`、`name`、`hint`、`expiresAt`、`revokedAt`、`scopes`、`profileIds`）                                                        |
| `POST /api/tokens`             | 登录会话 | JSON `{ name, expiresAt?, scopes?, profileIds? }`，`expiresAt` 为毫秒时间戳，默认 90 天后，`null` 永不过期。`201` 返回 `{ id, token, expiresAt }`   |
| `DELETE /api/tokens/:id`       | 登录会话 | 撤销当前用户的指定令牌，返回 `{ "ok": true }`                                                                                                       |
| `GET /api/users`               | 管理员   | 查询 `limit`（默认 30，1–100）、`offset`（默认 0）、`q`（≤ 64 字符）、`status`（`active` \| `disabled`），返回 `{ items, total }`                   |
| `POST /api/users`              | 管理员   | JSON `{ username, password, role, status?, profileIds?, maxUploadBytes?, dailyUploadLimit? }`（`role` 为 `admin` \| `member`）；`201` 返回 `{ id }` |
| `PUT /api/users/:id`           | 管理员   | JSON `{ role, status?, profileIds?, maxUploadBytes?, dailyUploadLimit? }`，返回 `{ id }`；设为 `disabled` 会撤销其全部会话与令牌                    |
| `POST /api/users/:id/password` | 管理员   | JSON `{ password }`（≥ 6 字符），重置目标用户密码（登录会话失效，API 令牌保留），返回 `{ "ok": true }`                                              |
| `DELETE /api/users/:id`        | 管理员   | 删除用户账户、凭据、标签与集合，图片和公开链接保留，返回 `{ "ok": true }`                                                                           |

创建令牌时，`scopes` 须为非空数组，取值限上表四项权限且不能重复。省略时默认 `["files:upload"]`，旧令牌也仅保留上传权限。`profileIds` 只限制上传配置，可传非空且无重复的配置 ID 数组。未授予上传权限时只能省略该字段或传 `null`。非法组合返回 `400 INVALID_INPUT`。

Owner 可管理 `admin` 与 `member`，Admin 仅可管理 `member`；Owner 账户本身不可通过 `/api/users*` 修改、重置密码或删除。

## 图片、分类与存储管理

登录会话按角色授权。普通成员仅可管理自己的图片与分类，管理员可管理全站图片与配置。令牌查询不返回 `ownerName`、`guestIp` 或 `processingResults`。

### 文件列表与删除

```sh
curl --fail-with-body "$PICLOOM_URL/api/files?limit=20&offset=0&status=ready" \
  -b "$PICLOOM_AUTH_DIR/cookies"
```

响应体为 `FileView` 数组，总条数位于响应头 `X-Total-Count`：

| 查询参数                        | 用途                                                                                                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limit` / `offset`              | 默认 `50` / `0`，`limit` 范围 `1`–`100`                                                                                                                     |
| `status`                        | `preparing`、`ready`、`blocked`、`failed`、`deleting`、`delete_failed`、`deleted`，或 `attention`（已屏蔽、整图删除失败，或存在尚未处理的最终失败后台任务） |
| `mimeType` / `q`                | 按 MIME 类型或文件 ID／逻辑路径关键词筛选                                                                                                                   |
| `createdFrom` / `createdBefore` | 上传毫秒时间戳范围（前闭后开）                                                                                                                              |
| `owner`                         | 管理员会话可按用户 ID、`me` 或 `guest` 筛选。令牌默认查本人，仅可传 `me` 或本人 ID，其他值返回 `403`                                                        |
| `source`                        | 仅管理员会话可按存储源 ID 筛选存在未终结副本的图片                                                                                                          |
| `tag` / `tagMode`               | 标签 ID（可重复传多个），匹配 `all`（默认）或 `any`                                                                                                         |
| `collection`                    | 集合 ID                                                                                                                                                     |
| `untagged` / `uncollected`      | `true` 或 `false`，筛选未打标签或未加入集合的图片                                                                                                           |
| `sort` / `order`                | `sort=createdAt` 或 `size`（降序时未知大小排最后），`order=asc` 或 `desc`（默认）                                                                           |

分类筛选条件须属于同一用户，不能与冲突的 `owner` 或 `untagged=true` / `uncollected=true` 同时传入。

- **列表与详情共有字段**：均返回 `tags`、`collections`；管理员请求还返回 `ownerName` 与 `guestIp`（非访客图片为 `null`）。
- **列表专有字段**：`replicaIssue`（存在当前副本最终失败）、`postSaveIssue`（存在保存后处理最终失败）；传入 `source` 时额外包含 `backgroundPending`。
- **详情专有字段**（`GET /api/files/:id` 或 `GET /api/files/by-path?path=公开路径`）：`origin: { kind: "upload" | "import", userId, userName }`、`uploadProfileId`、`backgroundPending`；管理员详情还返回 `processingResults`（记录保存后处理链各已完成步骤的 `pass | replace | block | delete` 及 `details`）。

单图异步删除返回 `202` `{ id, status: "deleting" }`：

```sh
export PICLOOM_FILE_ID='YOUR_FILE_ID'
curl --fail-with-body "$PICLOOM_URL/api/files/$PICLOOM_FILE_ID" \
  -X DELETE -b "$PICLOOM_AUTH_DIR/cookies" \
  -H "X-CSRF-Token: $PICLOOM_CSRF"
```

### 替换图片

先上传新图并等待其后台任务全部完成（若新图配置了保存后替换，可用 `GET /api/files/by-path?path=...` 获取最终文件 ID），再调用 `POST /api/files/:id/replace`：

| JSON 字段         | 类型     | 必填 | 说明                   |
| ----------------- | -------- | ---- | ---------------------- |
| `replacementId`   | `string` | 是   | 新图当前文件 ID        |
| `replacementPath` | `string` | 是   | 新图 URL 的 `pathname` |

新旧图片均须处于可管理的 `ready` 状态且无未完成或待处理的当前失败任务。成功返回新图的 `id` 与原图保留的公开 `url`（归属、标签和集合保留，允许跨格式替换且路径后缀不变，旧图异步删除）。

### 标签和集合

列表返回数组并通过 `X-Total-Count` 返回总数，支持 `q`、`limit`（默认 50，1–100）、`offset`（默认 0）；管理员可传 `owner=用户ID`（省略为当前用户）。

| 请求                                | 输入与结果                                                               |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `GET /api/tags`                     | 按名称排序的标签列表                                                     |
| `POST /api/tags`                    | JSON `{ name, ownerId? }`，`201` 返回标签定义                            |
| `PATCH /api/tags/:id`               | JSON `{ name }`，返回更新后的标签定义                                    |
| `DELETE /api/tags/:id`              | 删除定义并解除关联，返回 `{ "ok": true }`                                |
| `GET /api/collections`              | 集合列表；可选 `sort=name\|createdAt`、`order=asc\|desc`（默认名称升序） |
| `GET /api/collections/:id`          | 集合详情（含 `description`、`readyFileCount` 与最新图片预览 `preview`）  |
| `POST /api/collections`             | JSON `{ name, description?, ownerId? }`，`201` 返回集合                  |
| `PATCH /api/collections/:id`        | JSON `{ name?, description? }`（空字符串清空描述），返回集合             |
| `DELETE /api/collections/:id`       | 删除集合定义并解除关联，保留图片，返回 `{ "ok": true }`                  |
| `POST /api/files/batch-tags`        | JSON `{ ids, add?, remove? }`                                            |
| `POST /api/files/batch-collections` | JSON `{ ids, add?, remove? }`                                            |

名称经首尾裁剪与 NFC 规范化，禁止控制字符，同一用户下不区分大小写唯一（冲突返回 `409`）；标签长 1–64 码点，集合长 1–100 码点，描述 ≤ 2000 码点。批量归类 `ids` 为 1–100 个不重复文件 ID，`add` 与 `remove` 不可重叠且每张图片最终不超过 100 个标签和 100 个集合；访客图片不支持分类，删除中的图片仅允许移除关联，返回 `{ results: [{ id, accepted, error? }] }`。

### 删除与解除关联的范围

- `POST /api/files/batch-delete`：JSON `{ ids, sourceId?, includeLast? }`（`ids` 为 1–100 个不同文件 ID；`sourceId` 与默认 `true` 的 `includeLast` 限管理员使用），逐项返回 `{ results: [{ id, accepted, error? }] }`。
- 管理员解除关联（不调用存储插件删除文件，直接结束管理并释放账面容量，JSON 须含 `"confirm": true`）：
  - `POST /api/files/:id/detach`：`{ confirm: true }`，返回 `{ "ok": true }`
  - `POST /api/files/:id/replicas/:replicaId/detach`：`{ confirm: true, includeLast?: boolean }`，返回 `{ "ok": true }`
  - `POST /api/files/batch-detach`：`{ confirm: true, ids, sourceId?, includeLast? }`，返回逐项 `results`

按源或单副本操作时，若存在其他 `ready` 副本则仅处理目标副本；否则 `includeLast: true`（默认）一并处理整张图片，设为 `false` 返回 `LAST_REPLICA`。关联任务运行期间返回 `409 BUSY`。

### 存储源清理任务

以下接口要求管理员会话，提交清理前须先从所有存储组中移除该存储源（否则返回 `409 SOURCE_IN_USE`）：

| 请求                                                  | 参数与结果                                                                                                                               |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/storage-sources/:id/cleanup-preview`        | 返回未终结副本总数 `total`、无其他可用副本数 `withoutOtherReady` 及引用中的存储组 `groups`                                               |
| `POST /api/storage-sources/:id/cleanups`              | JSON `{ mode?: "delete" \| "detach", includeLast?: boolean }`（默认 `"delete"`、`true`）；`202` 返回任务（已有活动任务时直接返回该任务） |
| `GET /api/storage-sources/:id/cleanups/latest`        | 返回最新任务，无记录时返回 `null`                                                                                                        |
| `GET /api/storage-sources/:id/cleanups/:jobId`        | 查询 `limit`（默认 25，1–100）、`offset`（默认 0），返回 `{ job, counts, items, remaining, groups }`                                     |
| `POST /api/storage-sources/:id/cleanups/:jobId/retry` | `202`；在无其他活动清理时重试该任务的 `failed` 明细                                                                                      |

清理任务固定提交时刻的未终结副本集合，重启后自动续跑；全部副本清理或解除后，仍需单独调用 `DELETE /api/storage-sources/:id` 删除存储源配置。

### 其他管理入口

除另有说明外，以下接口要求管理员会话（写操作须携带 `X-CSRF-Token`）：

| 请求                                                                                              | 用途                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/client-settings`                                                                        | 公开可读；返回前端所需的站点语言、品牌信息与上传／分片／像素限制                                                                                                                                                                                      |
| `GET /api/access-parameters`                                                                      | 登录会话或 `files:read` 可读；返回全局访问处理链已开放的参数定义                                                                                                                                                                                      |
| `GET /api/files/:id/thumbnail`                                                                    | 登录会话或 `files:read` 可读（支持 `HEAD` 与 `If-None-Match`）；返回后台缩略图                                                                                                                                                                        |
| `GET /api/files/:id/preview`                                                                      | 管理员读取原图内容流（支持 `HEAD`），可查看已屏蔽图片                                                                                                                                                                                                 |
| `GET /api/files/owners`                                                                           | 查询图片归属筛选项（含仍有图片的已删除用户 ID），支持 `q`（≤ 64 字符）与 `limit`（默认 30，1–100）                                                                                                                                                    |
| `GET /api/files/:id`、`GET /api/files/by-path?path=...`                                           | 登录会话或 `files:read` 读取文件详情                                                                                                                                                                                                                  |
| `GET /api/files/:id/operations`                                                                   | 查看文件的副本列表与后台任务详情                                                                                                                                                                                                                      |
| `DELETE /api/files/:id/replicas/:replicaId`                                                       | 删除单个副本，可选查询参数 `?includeLast=false`（默认 `true`）                                                                                                                                                                                        |
| `POST /api/files/:id/replicas/:replicaId/terminate`                                               | JSON `{ "confirm": true }`；将无运行中任务的 `delete_failed` 副本人工标记为 `deleted`                                                                                                                                                                 |
| `POST /api/files/:id/unblock`                                                                     | 解除 `blocked` 图片的访问封禁                                                                                                                                                                                                                         |
| `POST /api/tasks/:id/retry`                                                                       | 手动重试符合条件的 `failed` 后台任务                                                                                                                                                                                                                  |
| `GET /api/storage-sources`、`POST /api/storage-sources`                                           | 列出或创建存储源（创建返回 `201`）                                                                                                                                                                                                                    |
| `GET /api/storage-sources/:id`、`PUT /api/storage-sources/:id`、`DELETE /api/storage-sources/:id` | 读取、更新或删除存储源                                                                                                                                                                                                                                |
| `POST /api/storage-sources/:id/reinitialize`                                                      | 重新初始化存储源实例，返回最新 `InstanceView`                                                                                                                                                                                                         |
| `POST /api/storage-sources/:id/import`                                                            | 分页扫描导入已有对象，JSON：`publicPrefix`、`mimeTypes`，可选 `scope`、`cursor`、`stripDirectories`（默认 `0`）、`organization`；返回 `scanned`、`imported`、`skipped`（`= existing + unsupported`）、`conflicts`、`failed`、`issues` 与 `nextCursor` |
| `GET /api/storage-groups`、`POST /api/storage-groups`、`GET/PUT/DELETE /api/storage-groups/:id`   | 管理存储组（`replicaCount` 为 `1` 至成员数）                                                                                                                                                                                                          |
| `GET/PUT/DELETE /api/upload-profiles/:id`、`POST /api/upload-profiles`                            | 管理上传配置（编辑接口含内嵌路径插件配置 `path`）                                                                                                                                                                                                     |
| `GET /api/pipelines`、`POST /api/pipelines`、`GET/PUT/DELETE /api/pipelines/:id`                  | 管理上传、访问与保存后处理链                                                                                                                                                                                                                          |
| `POST /api/pipelines/:id/duplicate`                                                               | 复制指定处理链（含各步骤配置与密钥），`201` 返回新处理链                                                                                                                                                                                              |
| `GET /api/settings`、`PUT /api/settings`                                                          | 读取或全量保存运行设置（`PUT` 须提交完整 `DeliverySettings` 对象）                                                                                                                                                                                    |
| `GET /api/system/statistics`                                                                      | 查看统计概览；重复传 `boundary` 毫秒时间戳（`8`、`31` 或 `91` 个递增边界对应 7/30/90 天）                                                                                                                                                             |
| `GET /api/system/status`                                                                          | 查看数据库类型、运行时间、本地磁盘／缓存占用与后台任务状态                                                                                                                                                                                            |
| `POST /api/system/cache/clear`                                                                    | 清空服务端派生缓存，返回 `{ "ok": true }`                                                                                                                                                                                                             |
| `GET /api/system/backups`、`POST /api/system/backups`                                             | **Owner 专享**，列出或进入维护状态创建内置备份（创建返回 `201`）                                                                                                                                                                                      |
| `POST /api/system/backups/upload`                                                                 | **Owner 专享**，直传 `.tar.gz` 请求体（上限 5 GiB），`201` 返回 `BackupView`                                                                                                                                                                          |
| `GET /api/system/backups/:id`、`DELETE /api/system/backups/:id`                                   | **Owner 专享**，下载或删除指定备份包                                                                                                                                                                                                                  |
| `POST /api/system/backups/:id/restore`                                                            | **Owner 专享**，携带 `X-Confirm-Restore: restore` 进入维护状态恢复备份                                                                                                                                                                                |

整张图片进入 `deleted` 后立即清除文件记录、副本、任务、分片会话、分类关联与源清理明细并释放公开路径，后续查询返回 `404`。存储源、存储组、上传配置与处理链的更新通过 `expectedVersion` 校验乐观锁，冲突返回 `409 CONFLICT`。完整请求与响应类型见 [`shared/config.ts`](https://github.com/llleixx/picloom/blob/main/shared/config.ts)、[`shared/api.ts`](https://github.com/llleixx/picloom/blob/main/shared/api.ts) 与 [`shared/import.ts`](https://github.com/llleixx/picloom/blob/main/shared/import.ts)。

### 插件配置、敏感值与版本升级

存储源、上传配置中的 `path` 以及处理链 `steps` 均提交完整普通 `config` 对象，服务端不补入 Schema `default`。插件声明了 `localDirectory` 的本地目录字段，在保存和升级预览时以 `DATA_DIR`（应用数据目录）为基准解析为规范化非根绝对路径。

敏感字段通过 `secretEdits`（键为 JSON Pointer，如 `"/secretAccessKey"`）独立提交：

- `{ "action": "preserve" }`（省略时默认）：保留已存密钥（新建实例无旧值可保留）；
- `{ "action": "replace", "value": "..." }`：写入新密钥；
- `{ "action": "clear" }`：清除已存密钥。

直接在普通 `config` 中传入敏感字段会被忽略；读取响应仅通过 `secretPresence` 标记各敏感路径是否已设置。管理员可通过以下接口管理插件配置引用、查看密钥与升级外部插件版本：

| 请求                                                  | 用途                                                                                                       |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `GET /api/plugins/:id/configurations`                 | 列出该插件在存储源、上传配置路径与处理链步骤中的全部配置引用                                               |
| `POST /api/plugin-configurations/:id/reveal-secret`   | JSON `{ "path": "/..." }`，解密并返回 `{ "value": ... }`                                                   |
| `POST /api/plugin-configurations/:id/upgrade-preview` | JSON `{ "version": "目标版本" }`，执行 `migrateConfig` 并校验目标 Schema，返回 `{ configuration, fields }` |

完成升级预览后，在对应的存储源、上传配置或处理链保存请求中提交返回的 `configuration`（其中包含 `upgrade: { fromVersion, configVersion }`）即可原子完成版本切换。Schema 校验细则见 [配置表单与多语言](../development/schema.md#三类-schema-的边界)，主题配置规则见 [主题开发指南](../development/themes.md)。

## 插件包与主题包管理

除公开只读接口与管理员可读的 `GET /api/plugins` 外，以下接口均要求 **Owner 会话**（写操作须携带 `X-CSRF-Token`）：

### 插件包

| 方法与路径                                       | 说明                                                                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `GET /api/marketplace`                           | 获取插件与主题市场目录（内存缓存 15 分钟，`?refresh=1` 重新拉取）                                                 |
| `GET /api/plugins`                               | 管理员可读；列出内置与外部插件（含 `manifest`、加载状态与存储源实例摘要），`?status=loaded` 仅返回已加载插件      |
| `POST /api/plugins/inspect`                      | `multipart/form-data`（`file` 为 ZIP），校验并暂存 15 分钟，返回 `{ ticket, manifest, fileCount, expandedBytes }` |
| `POST /api/plugins/inspect-market`               | JSON `{ "id": "…", "version": "…" }`，按市场索引下载、核对 `sha256` 并暂存 15 分钟，返回同 `/api/plugins/inspect` |
| `POST /api/plugins/install`                      | JSON `{ "ticket": "…", "confirmTrusted": true }`，`201` 返回已安装插件信息                                        |
| `DELETE /api/plugins/staged/:ticket`             | 取消暂存安装包，返回 `{ "ok": true }`                                                                             |
| `POST /api/plugins/:id/versions/:version/reload` | 重新加载指定插件版本                                                                                              |
| `DELETE /api/plugins/:id/versions/:version`      | 卸载无任何配置引用的外部插件版本，返回 `{ "ok": true }`                                                           |

### 主题包

`GET /api/theme`（返回当前默认主题，默认 `builtin.default@1.0.0`；携带 `?theme=<id>@<version>` 时返回对应已启用主题）与静态资源 `/assets/themes/:id/:version/...` 公开可读；其余接口限 Owner：

| 方法与路径                                      | 说明                                                                                                             |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `GET /api/themes`                               | 列出全部已安装主题版本、兼容状态、启用与默认标记及已保存配置                                                     |
| `POST /api/themes/inspect`                      | `multipart/form-data`（`file` 为 ZIP），暂存 15 分钟，返回 `{ ticket, manifest, fileCount, expandedBytes }`      |
| `POST /api/themes/inspect-market`               | JSON `{ "id": "…", "version": "…" }`，按市场索引下载、核对 `sha256` 并暂存 15 分钟，返回同 `/api/themes/inspect` |
| `POST /api/themes/install`                      | JSON `{ "ticket": "…", "confirmTrusted": true }`，`201` 返回已安装主题信息                                       |
| `DELETE /api/themes/staged/:ticket`             | 取消暂存主题包，返回 `{ "ok": true }`                                                                            |
| `PUT /api/themes/:id/versions/:version/config`  | JSON `{ "config": { ... } }`，完整校验并保存该版本配置                                                           |
| `PUT /api/themes/:id/versions/:version/enabled` | JSON `{ "enabled": true \| false }`，切换该版本是否允许公开链接访问                                              |
| `GET /api/themes/:id/versions/:version/preview` | 读取该版本的已保存配置与预览入口信息                                                                             |
| `PUT /api/theme`                                | JSON `{ "id": "…", "version": "…" }` 设为默认主题并自动启用；`{ "id": null }` 恢复内置默认主题                   |
| `DELETE /api/themes/:id/versions/:version`      | 卸载未启用的外部主题版本                                                                                         |

## 错误响应

```json
{
  "error": {
    "code": "INVALID_INPUT",
    "message": "Expected JSON object",
    "requestId": "REQUEST_ID"
  }
}
```

`code` 为唯一的机器可读错误码，`message` 为英文可读说明，`requestId` 用于关联服务端日志；超限等错误可附带标量上下文 `details`（如 `{ size, limit }`），表单或 Schema 校验失败时附带 `fields: [{ path, message }]`。客户端应根据 `error.code` 判断错误类型：

| HTTP 状态     | 含义                                                                            |
| ------------- | ------------------------------------------------------------------------------- |
| `400`         | 请求格式、参数或配置校验失败                                                    |
| `401` / `403` | 未认证、凭证失效、角色权限不足、CSRF 或 `Origin` 校验失败                       |
| `404` / `410` | 资源不存在（或无权访问），或分片上传会话已过期                                  |
| `409`         | 版本冲突（`CONFLICT`）、资源正忙（`BUSY`）或当前状态不允许该操作                |
| `413`         | 文件或请求体超过上限                                                            |
| `429` / `503` | 触发登录限流、每日上传额度、处理队列满、临时缓存不足或系统维护（`MAINTENANCE`） |

插件抛出的错误会自动映射为 `PLUGIN_*` 错误码，映射规则见 [错误、测试与打包升级](../development/plugin-errors.md)。

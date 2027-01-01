# HTTP API

管理后台、脚本和 Agent 共用同一套 HTTP API。可查阅[完整接口与权限索引](./api-operations.md)，也可从下方的任务示例开始。

## 发现接口与权限 {#discovery}

准备站点地址，并按任务[创建 API 令牌](../guide/access.md#api-令牌)。以下 Bash 示例用 `jq` 查看当前权限。请将令牌保存在工具的凭据设置中，避免写入 URL、日志或版本库。

```sh
export PICLOOM_URL='https://pic.example.com'
read -rs -p 'API token: ' PICLOOM_TOKEN
printf '\n'
curl -fsS "$PICLOOM_URL/api/openapi.json" | jq '.info'
curl -fsS "$PICLOOM_URL/api/auth/permissions" \
  -H "Authorization: Bearer $PICLOOM_TOKEN" |
  jq '{user, kind, scopes, operationIds, expiresAt, profileIds}'
```

- `GET /api/openapi.json` 公开返回当前版本的 OpenAPI 3.1 文档，不含实例数据。`x-required-scopes` 中满足任一组即可，组内权限必须全部具备。例如「主题管理」或「插件管理」均可访问市场，存储导入则同时需要「存储与处理」和「运行维护」。
- `GET /api/auth/permissions` 支持会话或令牌。将返回的 `operationIds` 与文档中的 `operationId` 对照即可找到可调用的接口。`scopes` 反映实际权限。`site:files` 包含上传、读取、归类和删除权限。手动处理图片还需 `site:processing`。资源归属、状态和上传配置限制仍然生效。需要分片密钥的请求另行认证。
- 具体的[上传参数](#parameters)和[扩展配置](#packages)由站点当前启用的版本及配置决定，需要在运行时查询。

## 认证方式

| 凭据     | 使用方式                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------- |
| API 令牌 | 携带 `Authorization: Bearer <token>`，按[授予的权限](../guide/access.md#api-令牌)调用。无需 Cookie 或 CSRF 请求头。 |
| 登录会话 | 携带 `session` Cookie，写操作（包括退出有效会话）还需 `X-CSRF-Token`。                                              |
| 分片密钥 | 创建分片上传后，用 `X-Upload-Key: <uploadKey>` 操作对应上传会话。                                                   |
| 公开访问 | 无需凭据即可访问 OpenAPI 文档、公开图片、当前主题、主题资源、客户端设置和已开放的游客上传。                         |

需要认证的请求收到无效令牌会返回 `401`，有效令牌权限不足返回 `403`。上传认证失败不会降级为游客。若请求携带 `Origin` 且已设置 `publicOrigin`，两者须完全一致。

## 上传一张图片

勾选「上传」，按[发现接口与权限](#discovery)中的示例设置 `PICLOOM_URL` 和 `PICLOOM_TOKEN`，再查询可用的上传配置。

```sh
curl --fail-with-body "$PICLOOM_URL/api/upload-profiles" \
  -H "Authorization: Bearer $PICLOOM_TOKEN"
```

选择响应数组中 `available: true` 的条目。如果 `GET /api/auth/permissions` 返回的 `profileIds` 是数组，上传和替换图片只能使用数组中的配置。具备 `site:configuration` 时，列表还会显示授权上传范围外的配置，便于管理。具备 `site:users` 时，对于只能分配给用户的配置，列表仅返回 `id` 和 `name`。

将选中配置的 `id` 填入变量（也可在后台 **配置 → 上传配置** 复制 ID），上传本地 `photo.jpg`：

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

multipart 文本字段单项不超过 64 KiB。`organization` 可关联本人已有的标签和集合，令牌仅需 `files:upload`。上传和存储源导入会分别对标签和集合 ID 去重，每类最多 100 个不同的 ID。访客上传不支持归类。上传处理链与保存后处理链可继续调整注册用户图片的归类。若分片传输或导入期间某个目标分类被删除，发布时跳过该关联；初始提交无效或越权分类直接报错。

上传成功返回 HTTP `201`：

```json
{
  "id": "c95011dd-dba9-416d-a7b4-2812b2f7e87c",
  "url": "https://img.example.com/i/9b7c6d5e4f304162a8b9c0d1e2f34567.jpg"
}
```

返回时至少一份副本已完成写入并发布公开路径，其余副本写入与保存后处理链仍在后台异步执行。

## 请求参数的值 {#parameters}

使用 `files:upload` 或 `site:configuration` 查询 `GET /api/upload-profiles/:id/parameters`。选择有权使用且 `available: true` 的配置。配置不可用时返回 `404`，未开放参数时返回 `[]`。

```sh
curl -fsS "$PICLOOM_URL/api/upload-profiles/$PICLOOM_PROFILE_ID/parameters" \
  -H "Authorization: Bearer $PICLOOM_TOKEN" |
  jq '.[] | {stage, stepIndex, fields: .paramsSchema.properties}'
```

每组参数对应一个处理步骤。结合从零开始的 `stepIndex`、开放的 `paramsSchema.properties`、`defaultLocale` 和 `messages` 生成表单。提交一个扁平的 `params` 对象，保留数字和布尔值等 JSON 原生类型。多个步骤开放同名参数时，同一个值必须满足各步骤的约束。普通上传将对象编码为 JSON 字符串，创建分片会话时直接传对象。URL 上传只使用固定配置。未声明或未开放的参数会被忽略，省略的字段不会被自动填入 Schema 默认值。

为公开图片生成链接时，用 `files:read` 查询 `GET /api/access-parameters` 获取全局访问处理链开放的字段。将值追加到图片 URL 查询字符串。布尔值仅接受 `true` 或 `false`，同一标量参数只能传一次。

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

`GET /api/upload-defaults` 返回 `{ defaultProfileId, userDefaultProfileId, siteDefaultProfileId }`。仅当配置了站点默认项且当前身份有权使用或管理该配置时，`siteDefaultProfileId` 才非空。

`PUT /api/auth/upload-default` 设置个人默认项，`PUT /api/site-upload-default` 设置站点默认项。两者均接收 `{ "profileId": "..." }` 并返回更新后的默认配置。ID 传 `null` 时，前者改为跟随站点，后者清除站点默认项。令牌修改默认项需要 `site:configuration`，登录后的普通成员可以设置个人默认项。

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

查询登录会话、修改本人密码以及列出、签发和撤销令牌需要登录会话。会话写入时请携带 `GET /api/auth/session` 返回的 `csrfToken`，请求头名为 `X-CSRF-Token`。Bearer 令牌不能签发新令牌。退出登录会清除会话 Cookie，缺失或过期也可退出。

除退出登录外，校验 `session` Cookie 时发现会话无效或已过期，服务端会返回 `401 UNAUTHORIZED`，将 `error.details.reason` 设为 `SESSION_INVALID`，并通过 `Set-Cookie` 清除旧 Cookie。游客查询会话也会收到 `401`，但没有该标记。如果浏览器已删除 Cookie，仍带 `X-CSRF-Token` 的上传请求也会返回 `401`，避免图片意外归到游客名下。

网页检测到登录过期后会跳转到登录页并提示一次。重新登录可返回原页面，也可直接回到首页，按站点设置使用游客上传。

例如，Owner 会话可以通过 `POST /api/tokens` 签发只管理主题的永久令牌。请立即保存 `201` 响应中的 `token`，列表接口只返回用于辨认令牌的尾号。

```json
{
  "name": "Theme manager",
  "expiresAt": null,
  "scopes": ["site:themes"]
}
```

`scopes` 为非空且不重复的[权限名](../guide/access.md#api-令牌)数组。默认权限为 `["files:upload"]`，有效期默认 90 天。指定到期时间时传未来的 Unix 毫秒时间戳。传入 `profileIds` 数组时需有 `files:upload`，数组须包含 1–100 个不重复的 ID。使用 `site:files` 时省略个人文件权限，`profileIds` 省略或传 `null`。授予 `site:secrets` 时同时传入 `site:configuration`。非法组合返回 `400 INVALID_INPUT`。

`/api/users` 下的用户管理接口接受 `site:users` 令牌。仅有此权限时可查询上传配置 ID 和名称，用于给用户分配配置。停用账户会撤销其会话与令牌。重置密码会使会话失效，保留令牌。删除账户会移除其凭据、标签和集合，保留图片与公开链接。

`PUT /api/users/:id` 全量替换用户设置。先从 `GET /api/users` 读取目标用户，再提交以下五个字段，保留无需更改的值。缺少任何一项会返回 `400 INVALID_INPUT`，用户设置保持不变。

```json
{
  "role": "member",
  "status": "active",
  "profileIds": ["PROFILE_ID"],
  "maxUploadBytes": null,
  "dailyUploadLimit": 8
}
```

用户的 `profileIds` 最多可分配 1000 个不同的配置。传 `[]` 清空显式分配，公开配置仍可使用。设为 `admin` 时传空数组。两个限额字段传 `null` 可取消对应的个人限制，站点和上传配置限制仍然生效。`dailyUploadLimit: 0` 禁止上传。创建用户时，除用户名、密码和角色外，其余字段可省略，默认启用账户、无显式分配、无个人限额。

Owner 可管理 `admin` 与 `member`，Admin 仅可管理 `member`。Owner 账户本身不可通过 `/api/users*` 修改、重置密码或删除。

## 图片、分类与存储管理

个人文件权限只能访问签发者的图片、标签和集合。管理员会话或 `site:files` 令牌可管理全站图片，并按需获取归属、游客 IP 和保存后处理链结果。

### 文件列表与删除

使用 `files:read` 或 `site:files` 查询文件列表。

```sh
curl --fail-with-body "$PICLOOM_URL/api/files?limit=20&offset=0&status=ready" \
  -H "Authorization: Bearer $PICLOOM_TOKEN"
```

响应体为 `FileView` 数组，总条数位于响应头 `X-Total-Count`：

| 查询参数                        | 用途                                                                                                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limit` / `offset`              | 默认 `50` / `0`，`limit` 范围 `1`–`100`                                                                                                                     |
| `status`                        | `preparing`、`ready`、`blocked`、`failed`、`deleting`、`delete_failed`、`deleted`，或 `attention`（已屏蔽、整图删除失败，或存在尚未处理的最终失败后台任务） |
| `mimeType` / `q`                | 按 MIME 类型或文件 ID／逻辑路径关键词筛选                                                                                                                   |
| `createdFrom` / `createdBefore` | 上传毫秒时间戳范围（前闭后开）                                                                                                                              |
| `owner`                         | 全站管理可传用户 ID、`me` 或 `guest`。个人令牌默认查本人，仅可传 `me` 或本人 ID。                                                                           |
| `source`                        | 全站管理可按存储源 ID 筛选存在未终结副本的图片。                                                                                                            |
| `tag` / `tagMode`               | 标签 ID（可重复传多个），匹配 `all`（默认）或 `any`                                                                                                         |
| `collection`                    | 集合 ID                                                                                                                                                     |
| `untagged` / `uncollected`      | `true` 或 `false`，筛选未打标签或未加入集合的图片                                                                                                           |
| `sort` / `order`                | `sort=createdAt` 或 `size`（降序时未知大小排最后），`order=asc` 或 `desc`（默认）                                                                           |

分类筛选条件须属于同一用户，不能与冲突的 `owner` 或 `untagged=true` / `uncollected=true` 同时传入。

- **列表与详情共有字段**：均返回 `tags`、`collections`；管理员请求还返回 `ownerName` 与 `guestIp`（非访客图片为 `null`）。
- **列表专有字段**：`replicaIssue`（存在当前副本最终失败）、`postSaveIssue`（存在保存后处理最终失败）；传入 `source` 时额外包含 `backgroundPending`。
- **详情专有字段**（`GET /api/files/:id` 或 `GET /api/files/by-path?path=公开路径`）：`origin: { kind: "upload" | "import", userId, userName }`、`uploadProfileId`、`backgroundPending`；管理员详情还返回 `processingResults`（记录保存后处理链各已完成步骤的 `pass | replace | block | delete` 及 `details`）。

单图删除需要 `files:delete` 或 `site:files`，请求受理后返回 `202` `{ id, status: "deleting" }`。

```sh
export PICLOOM_FILE_ID='YOUR_FILE_ID'
curl --fail-with-body "$PICLOOM_URL/api/files/$PICLOOM_FILE_ID" \
  -X DELETE -H "Authorization: Bearer $PICLOOM_TOKEN"
```

### 预览原图 {#preview-original}

`GET /api/files/:id/preview` 直接返回存储中的原图，跳过公开访问处理链，也不会重定向到存储地址。用 `HEAD` 查询响应头。两种请求的响应都带有 `Cache-Control: private, no-store`。

普通成员登录后只能通过会话读取自己处于 `ready` 状态的图片。管理员会话和带有 `site:files` 权限的令牌还可读取其他用户的图片和处于 `blocked` 状态的原图。个人权限令牌无法读取原图。

对比手动处理结果时，使用状态为 `preview` 的处理项中的 `fileId` 获取输入原图。公开链接返回的图片可能经过处理，或已被替换。

### 替换图片

替换需要同时具备 `files:upload` 和 `files:delete`，或具备 `site:files`。按路径查询还需读取权限。令牌必须允许使用新图的上传配置。

先上传新图并等待其后台任务全部完成（若新图配置了保存后替换，可用 `GET /api/files/by-path?path=...` 获取最终文件 ID），再调用 `POST /api/files/:id/replace`：

| JSON 字段         | 类型     | 必填 | 说明                   |
| ----------------- | -------- | ---- | ---------------------- |
| `replacementId`   | `string` | 是   | 新图当前文件 ID        |
| `replacementPath` | `string` | 是   | 新图 URL 的 `pathname` |

新旧图片均须处于可管理的 `ready` 状态且无未完成或待处理的当前失败任务。成功返回新图的 `id` 与原图保留的公开 `url`（归属、标签和集合保留，允许跨格式替换且路径后缀不变，旧图异步删除）。

### 手动处理已有图片 {#processing-runs}

按[手动处理权限表](../guide/access.md#processing-permissions)选择令牌。每次运行使用一个插件处理已有图片。「我的处理任务」列出本账户从网页或 API 发起的独立处理。查看保存后处理链的步骤结果请读取图片详情中的 `processingResults`。

#### 查询可用选项

`GET /api/processing-options` 返回调用者有权运行的选项。空数组表示当前权限下没有可用选项。客户端可以根据 `name`、`paramsSchema.properties`、`defaultParams`、`messages` 和 `defaultLocale` 构建参数表单。提交时原样传回所选项的 `source`。

| 来源     | 字段                                | 可用条件                                               |
| -------- | ----------------------------------- | ------------------------------------------------------ |
| `plugin` | `type`、`pluginId`、`version`       | 具备全站图片处理权限，插件支持直接运行且不调用外部服务 |
| `preset` | `type`、`presetId`、`configVersion` | 预设已启用且对调用者开放                               |

#### 提交处理请求

`POST /api/processing-runs` 接收 JSON，返回 `202` 和处理记录。示例使用全站权限直接运行内置的图片处理插件。将两个文件 ID 换成不同的就绪图片 ID，版本以选项接口返回值为准。

```json
{
  "fileIds": ["SAMPLE_FILE_ID", "SECOND_FILE_ID"],
  "source": {
    "type": "plugin",
    "pluginId": "builtin.sharp",
    "version": "1.0.0"
  },
  "params": { "w": 1280, "format": "webp", "q": 80 },
  "requestId": "8d1d3e3f-bc21-4231-8e96-8fb38d370285"
}
```

- `fileIds` 接收 1 到 100 个不重复的文件 ID。第一张为预览样图。处理单张图片时传入仅含一个 ID 的数组。
- 每次新建任务时，传入新的 `requestId`，长度为 1 到 128 个字符。响应丢失时，以相同的 ID 和请求体重发，服务端会返回原记录。相同 ID 配合不同请求体会返回 `409 CONFLICT`。
- `params` 可选，传入的值仅在本次运行中覆盖预设默认参数。值可为 JSON 字符串、数字或布尔值。未知或未开放的键会触发 `INVALID_PARAMS`。提交的对象和合并全部预设默认值（含隐藏值）后的对象都最多允许 64 个键，JSON 序列化后不超过 8192 个 UTF-16 码元。
- 当 `external` 为真时，需告知用户会发送图片数据且可能收费。征得同意后，在创建和重试请求中传入 `"confirmedExternal": true`。每次调用插件均计入该成员在此预设下的每日额度，生成预览也计一次。额度每天 UTC 零点重置。
- `kind: "organize"` 立即开始归类。结果可包含 `organization.tagIds` 或 `organization.collectionIds`。访客图片不支持归类。
- `kind: "transform"` 默认先处理第一张样图。若插件生成了替换图片，请查看预览后再确认。传入有效的 `approvedRunId` 会跳过此步骤。

#### 查看进度与操作任务

只有发起任务的账户可以查看和操作该任务。以全站权限创建的任务还需具备全站图片处理权限。后台会复核每个项目入队时使用的凭据，请保持该凭据有效直至项目完成。

| 请求                                    | 请求体或结果                                                                                                               |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/processing-runs`              | 返回 `{ items, total }`。可用 `fileId` 筛选，使用 `limit` 和 `offset` 分页。                                               |
| `GET /api/processing-runs/:id`          | 返回每张图片的处理明细和可用的预览信息。状态为 `pending` 或 `running` 时可轮询。                                           |
| `GET /api/processing-runs/:id/preview`  | 状态为 `preview` 时返回私有预览图的二进制内容。过期时间见记录中的 `preview.expiresAt`。                                    |
| `POST /api/processing-runs/:id/confirm` | 核对预览后提交 `{}`。样图和其余符合条件的图片将进入队列，成功后永久替换原图。                                              |
| `POST /api/processing-runs/:id/cancel`  | 提交 `{}` 放弃预览，取消等待确认和排队中的项目。正在执行的项目仍可能完成。                                                 |
| `POST /api/processing-runs/:id/retry`   | 提交 `{"itemIds":["FAILED_ITEM_ID"]}`，使用 `items[].id` 中的失败项 ID。确认前只能重试失败的样图。外部调用需重新征得同意。 |

摘要中的 `status` 和 `itemCount` 分别表示整次任务的状态和图片数。使用 `fileId` 筛选时，摘要还包含 `matchedItems`，按任务中的顺序列出 `currentFileId` 匹配的处理项，每项包含 `id` 和 `status`。例如，整批任务可能为 `partial`，而这张图片已处理成功（`success`）。

以上三个 POST 操作均返回 `202` 和更新后的记录。请逐项检查 `status` 和 `error`，尤其是整体状态为 `partial` 时。如果全部图片都跳过，整体状态为 `skipped`。替换成功后，公开链接保持不变。`resultFileId` 记录本次处理产生的文件 ID。后续查询请使用 `currentFileId`，它会随再次替换更新，文件删除后为 `null`。只有具备全站图片处理权限的调用者能看到插件返回的 `details`。

预览在生成 15 分钟后过期，`preview.expiresAt` 为毫秒级 Unix 时间戳。服务重启或图片公开路径变化可能使预览提前失效。确认时直接发布样图的预览结果，无需再次调用插件。如果发布失败，在预览过期前重试仍可复用该结果。

**复用确认会跳过预览和再次确认。插件生成的替换图片会永久覆盖原图，公开链接保持不变。** 将当前账户已确认的转换任务 ID 作为 `approvedRunId` 传入，并使用新的 `requestId`。两次请求的 `source`（含版本）和合并默认值后的参数必须一致。首次确认后 15 分钟内可复用，后续批次不会延长时限。调用外部服务仍须传入 `confirmedExternal: true`。

确认已过期、复用条件不符或预设版本过旧时，接口均返回 `409 PROCESSING_CHANGED`。刷新图片和可用处理选项后，省略 `approvedRunId` 重新生成预览。

| 错误                     | 处理方式                                                         |
| ------------------------ | ---------------------------------------------------------------- |
| `PREVIEW_EXPIRED`        | 先查看任务状态。若预览尚在生成，请等待。若已过期，重新发起处理。 |
| `PROCESSING_CHANGED`     | 刷新图片和可用处理选项后重新发起。                               |
| `PROCESSING_LIMIT`       | 等待下一个 UTC 日，或检查预设的每日调用上限。                    |
| `PROCESSING_INTERRUPTED` | 如果涉及外部调用，重试之前先向服务商核实结果，避免重复计费。     |

#### 管理处理预设 {#processing-presets}

预设管理需要 `site:configuration`。通过 `POST /api/processing-presets` 创建预设，成功后返回 `201`。下例固定输出格式和宽度，只允许使用者临时调整质量。

```json
{
  "name": "Blog WebP",
  "plugin": {
    "pluginId": "builtin.sharp",
    "version": "1.0.0",
    "config": { "format": "webp" }
  },
  "enabled": true,
  "allowMembers": true,
  "dailyLimit": 50,
  "enabledParams": ["q"],
  "defaultParams": { "w": 1280, "q": 80 }
}
```

`dailyLimit` 可填 1 到 1000000 的整数，传入 `null` 表示不限。向成员开放外部服务时，必须设置正整数上限。

保存后，以 `GET /api/processing-options` 返回的 `source` 为准。成员可向 `POST /api/processing-runs` 提交以下请求体，临时调整一张图片的质量。请将示例中的预设 ID 和配置版本换成当前值。

```json
{
  "fileIds": ["FILE_ID"],
  "source": { "type": "preset", "presetId": "PRESET_ID", "configVersion": 1 },
  "params": { "q": 90 },
  "requestId": "fc585a9a-a7c1-43ed-8e37-0bff433916db"
}
```

| 请求                                     | 行为                                                                                                                                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/processing-presets`            | 列出所有预设，包括已停用的预设。                                                                                                                                                 |
| `GET /api/processing-presets/:id`        | 返回当前预设及其 `configVersion`。                                                                                                                                               |
| `PUT /api/processing-presets/:id`        | 提交完整配置，将最新的 `configVersion` 作为 `expectedVersion`。编辑同一实例时保留 `plugin.key`。                                                                                 |
| `POST /api/processing-presets/from-step` | 提交 `{"pipelineId":"PIPELINE_ID","stepId":"STEP_KEY","name":"博客副本"}`。将已保存的保存后步骤的 `key` 作为 `stepId`。返回 `201` 和独立的预设副本。副本包含已存密钥，默认停用。 |
| `DELETE /api/processing-presets/:id`     | 删除预设。依赖该预设的排队任务可能失败。                                                                                                                                         |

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

存储导入与清理需要管理员会话，或同时具备 `site:configuration` 和 `site:operations` 的令牌。清理前请先将存储源从所有存储组中移除，否则返回 `409 SOURCE_IN_USE`。

| 请求                                                  | 参数与结果                                                                                                                               |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/storage-sources/:id/cleanup-preview`        | 返回未终结副本总数 `total`、无其他可用副本数 `withoutOtherReady` 及引用中的存储组 `groups`                                               |
| `POST /api/storage-sources/:id/cleanups`              | JSON `{ mode?: "delete" \| "detach", includeLast?: boolean }`（默认 `"delete"`、`true`）；`202` 返回任务（已有活动任务时直接返回该任务） |
| `GET /api/storage-sources/:id/cleanups/latest`        | 返回最新任务，无记录时返回 `null`                                                                                                        |
| `GET /api/storage-sources/:id/cleanups/:jobId`        | 查询 `limit`（默认 25，1–100）、`offset`（默认 0），返回 `{ job, counts, items, remaining, groups }`                                     |
| `POST /api/storage-sources/:id/cleanups/:jobId/retry` | `202`；在无其他活动清理时重试该任务的 `failed` 明细                                                                                      |

清理任务固定提交时刻的未终结副本集合，重启后自动续跑；全部副本清理或解除后，仍需单独调用 `DELETE /api/storage-sources/:id` 删除存储源配置。

### 其他管理入口

完整的请求方法、路径和权限要求见[接口索引](./api-operations.md)。

- 使用 `site:files` 审核图片时，可先通过 `/preview` 查看被屏蔽图片的原图，再决定是否调用 `/unblock`。`site:files` 或 `site:operations` 均可通过 `GET /api/files/:id/operations` 查看副本、写入、删除和保存后处理链任务。独立处理请查询 `GET /api/processing-runs`。重试失败任务需要 `site:operations`，可能再次执行写入、删除或处理步骤。整张图片进入 `deleted` 后会清除相关记录并释放公开路径，后续查询返回 `404`。
- 更新存储源、存储组、上传配置和处理链前先读取资源，将最新的 `configVersion` 作为 `expectedVersion` 提交。遇到 `409` 时先检查 `error.code`。如果是 `CONFLICT` 且版本已过期，重新读取并合并修改。创建或更新存储组、上传配置时，`INSTANCE_UNAVAILABLE` 表示新引用的插件实例尚未就绪，须先恢复该实例或改用可用的实例。
- 复制处理链也会复制其已存密钥。存储导入按 `nextCursor` 翻页，并检查 `issues` 和 `conflicts`。
- 修改站点设置时，先读取 `GET /api/settings`，调整后以 `PUT` 提交完整对象。站点统计按升序重复传入 `boundary` 参数，查询 7、30 或 90 天分别需要 8、31 或 91 个 Unix 毫秒时间戳。
- 使用 `site:backups` 调用 `POST /api/system/backups` 创建备份，通过 `GET /api/system/backups/:id` 下载。上传时将 `.tar.gz` 原始字节作为 `POST /api/system/backups/upload` 的请求体，最大 5 GiB。恢复时调用 `POST /api/system/backups/:id/restore`，携带 `X-Confirm-Restore: restore`。创建和恢复期间站点进入维护状态。[恢复也会回滚令牌记录](../operations/data.md)。

### 插件配置、敏感值与版本升级

存储源、上传配置中的 `path`、处理链 `steps` 和处理预设中的 `plugin` 均提交完整普通 `config` 对象，服务端不补入 Schema `default`。插件声明了 `localDirectory` 的本地目录字段，在保存和升级预览时以 `DATA_DIR`（应用数据目录）为基准解析为规范化非根绝对路径。

敏感字段通过 `secretEdits`（键为 JSON Pointer，如 `"/secretAccessKey"`）独立提交：

- `{ "action": "preserve" }`（省略时默认）：保留已存密钥（新建实例无旧值可保留）；
- `{ "action": "replace", "value": "..." }`：写入新密钥；
- `{ "action": "clear" }`：清除已存密钥。

直接在 `config` 中传入敏感字段会被忽略，普通读取仅返回 `secretPresence`。具备 `site:configuration` 即可保留、替换或清除密钥，无需读取旧值。显式读取密钥和预览配置升级需要同时具备 `site:configuration` 与 `site:secrets`，因为预览结果可能包含待替换的密钥。请勿记录这些响应。

1. 调用 `GET /api/plugins/:id/configurations` 查找配置引用。以下两项请求的路径 ID 使用返回的配置 `key`。
2. 如需读取密钥，向 `POST /api/plugin-configurations/:id/reveal-secret` 提交 `{ "path": "/..." }`。已设置的字段会返回 `value`。
3. 如需预览升级，向 `POST /api/plugin-configurations/:id/upgrade-preview` 提交 `{ "version": "目标版本" }`。保存前先处理 `fields` 中的校验错误。

完成升级预览后，在对应的存储源、上传配置、处理链或处理预设保存请求中提交返回的 `configuration`（其中包含 `upgrade: { fromVersion, configVersion }`）即可原子完成版本切换。Schema 校验细则见 [配置表单与多语言](../development/schema.md#三类-schema-的边界)，主题配置规则见 [主题开发指南](../development/themes.md)。

## 插件包与主题包管理 {#packages}

Owner 可以通过 `site:plugins` 授权安装插件，或通过 `site:themes` 授权安装主题，两者都可调用 `GET /api/marketplace`。全程无需再次登录。可加 `?refresh=1` 刷新市场缓存。

例如，用[发现接口与权限](#discovery)中设置的站点地址和令牌检查主题 ZIP，核对返回的清单。

```sh
theme=$(curl -fsS "$PICLOOM_URL/api/themes/inspect" \
  -H "Authorization: Bearer $PICLOOM_TOKEN" -F 'file=@theme.zip')
jq '.manifest' <<< "$theme"
```

从市场安装时，改用 `POST /api/themes/inspect-market` 提交 JSON `{ "id": "...", "version": "..." }`，由 Picloom 校验包摘要。两种检查方式都会返回有效期 15 分钟的票据。核实来源和版本并确认可信后再安装。也可以通过 `DELETE /api/themes/staged/:ticket` 取消。

```sh
jq '{ticket, confirmTrusted: true}' <<< "$theme" |
  curl -fsS "$PICLOOM_URL/api/themes/install" \
    -H "Authorization: Bearer $PICLOOM_TOKEN" \
    -H 'Content-Type: application/json' --data-binary @- |
  jq '{status, compatible, error}'
unset theme
```

### 插件包

插件使用 `/api/plugins` 下对应的检查和安装接口。插件代码以服务器权限运行。收到 `201` 后还需确认 `status` 为 `loaded`。若为 `failed`，根据 `error` 修正问题后调用 `POST /api/plugins/:id/versions/:version/reload`。安装新版本不会切换已有配置。迁移引用后再卸载旧版本。

用 `site:configuration` 查询 `GET /api/plugins?status=loaded`，根据清单中的 `configSchema` 或处理器对应阶段的 Schema 配置存储源、上传路径或处理链。完成后用 `files:upload` 试传。

### 主题包

1. 在 `GET /api/themes` 中找到已加载且兼容的版本，查看清单中的 `configSchema`。向 `PUT /api/themes/:id/versions/:version/config` 提交包含 `config` 对象的请求体来保存该版本的配置，多语言字段按[主题声明](../development/themes.md)处理。
2. 通过 `GET /api/themes/:id/versions/:version/preview` 核对已保存的配置和预览入口信息。此接口返回 JSON。
3. 向 `PUT /api/theme` 提交 `{ "id": "...", "version": "..." }` 启用并切换默认主题。用 `GET /api/theme` 核对当前主题 ID 和版本。提交 `{ "id": null }` 可恢复内置默认主题。卸载外部主题前需先禁用该版本。

`GET /api/theme`、通过 `?theme=<id>@<version>` 指定的已启用主题和公开主题资源无需凭据即可访问。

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

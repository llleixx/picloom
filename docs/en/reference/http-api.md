# HTTP API

The dashboard, scripts and agents use the same HTTP API. [Browse all operations](./api-operations.md) or look up a task in the examples below.

## Discover the API {#discovery}

Use the site URL and an [API token](../guide/access.md#api-tokens) issued for your task. This Bash example uses `jq` to show the current permissions. Keep the token out of URLs, logs and version control.

```sh
export PICLOOM_URL='https://pic.example.com'
read -rs -p 'API token: ' PICLOOM_TOKEN
printf '\n'
curl -fsS "$PICLOOM_URL/api/openapi.json" | jq '.info'
curl -fsS "$PICLOOM_URL/api/auth/permissions" \
  -H "Authorization: Bearer $PICLOOM_TOKEN" |
  jq '{user, kind, scopes, operationIds, expiresAt, profileIds}'
```

- `GET /api/openapi.json` is public. The OpenAPI 3.1 document describes the running version and excludes site data. Each group in `x-required-scopes` is an alternative. All scopes within a group are required. For example, either theme or plugin management opens the marketplace, while importing objects requires both storage configuration and operations.
- `GET /api/auth/permissions` accepts a session or token. Match `operationIds` to the document's `operationId` values. `scopes` lists effective permissions. `site:files` grants upload, read, organize, and delete access. Manual processing also requires `site:processing`. Resource ownership, profile restrictions and resource state still apply. Calls that require an upload key have a separate credential.
- The API describes the host. Discover [upload parameters](#parameters) and [extension settings](#packages) on the site because they depend on the installed versions and current configuration.

## Authentication

| Credential     | How to send it                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| API token      | Send `Authorization: Bearer <token>` for the granted [permissions](../guide/access.md#api-tokens). A token works without a cookie or CSRF header. |
| Login session  | Send the `session` cookie. Include `X-CSRF-Token` for writes, including sign-out.                                                                 |
| Chunked upload | After creating an upload, send `X-Upload-Key: <uploadKey>` only for that upload.                                                                  |
| Public request | Omit credentials for the OpenAPI document, public images, active theme, theme assets, client settings and permitted guest uploads.                |

An invalid token returns `401` on authenticated requests. A valid token missing a permission returns `403`. A failed upload authorization never falls back to guest access. If `Origin` is sent and `publicOrigin` is configured, the two must match exactly.

## Upload an Image {#upload-an-image}

Select **Upload** and set `PICLOOM_URL` and `PICLOOM_TOKEN` as in [Discover the API](#discovery). List the profiles available to this token.

```sh
curl --fail-with-body "$PICLOOM_URL/api/upload-profiles" \
  -H "Authorization: Bearer $PICLOOM_TOKEN"
```

Pick an item with `available: true`. If `GET /api/auth/permissions` returns a `profileIds` array, uploads and replacements can only use those IDs. With `site:configuration`, the list includes all profiles for management. With `site:users`, profiles that you can only assign to users appear with just `id` and `name`.

Export the selected profile’s `id` (or copy it from **Configuration → Upload Profiles**), and upload a local `photo.jpg`:

```sh
export PICLOOM_PROFILE_ID='YOUR_PROFILE_ID'

curl --fail-with-body "$PICLOOM_URL/api/files" \
  -H "Authorization: Bearer $PICLOOM_TOKEN" \
  -F "profileId=$PICLOOM_PROFILE_ID" \
  -F 'file=@photo.jpg'
```

`POST /api/files` accepts `multipart/form-data` and uploads one image per request (let the HTTP client generate `Content-Type` and the multipart boundary):

| Form field     | Required | Value                                                                                                |
| -------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `file`         | Yes      | Image file, bounded by global, user, and upload profile size limits                                  |
| `profileId`    | No       | Upload profile ID; when omitted, resolved via [Default Upload Profile](#default-upload-profile)      |
| `organization` | No       | JSON string for initial organization, e.g. `{"tagIds":["TAG_ID"],"collectionIds":["COLLECTION_ID"]}` |
| `params`       | No       | JSON string of request parameters (≤ 8192 characters); keys must be exposed in Upload Pipeline steps |

Each multipart text field must not exceed 64 KiB. `organization` can attach existing tags and collections owned by the caller with just `files:upload`. Uploads and storage imports ignore duplicate IDs and allow up to 100 distinct IDs each for tags and collections. Guest uploads cannot use this field. Upload and Post-Save Pipelines may further adjust organization for registered users' images. If a target tag or collection is deleted during chunked transfer or import, that association is skipped on publish; submitting invalid or unauthorized IDs initially fails immediately.

A successful upload returns HTTP `201`:

```json
{
  "id": "c95011dd-dba9-416d-a7b4-2812b2f7e87c",
  "url": "https://img.example.com/i/9b7c6d5e4f304162a8b9c0d1e2f34567.jpg"
}
```

At return time, at least one replica has been written and the public path is published; any remaining replicas and Post-Save Pipelines continue asynchronously in the background.

## Request Parameter Values {#parameters}

Use `GET /api/upload-profiles/:id/parameters` with `files:upload` or `site:configuration`. Choose an accessible profile with `available: true`. An unavailable profile returns `404`. A profile with no exposed parameters returns `[]`.

```sh
curl -fsS "$PICLOOM_URL/api/upload-profiles/$PICLOOM_PROFILE_ID/parameters" \
  -H "Authorization: Bearer $PICLOOM_TOKEN" |
  jq '.[] | {stage, stepIndex, fields: .paramsSchema.properties}'
```

Each group describes a pipeline step. Use the zero-based `stepIndex`, exposed `paramsSchema.properties`, `defaultLocale` and `messages` to build the form. Send one flat `params` object. If two steps expose the same name, the value must satisfy both. Use native JSON scalar types. Encode `params` as a JSON string for multipart uploads or as an object for chunked session creation. URL uploads use fixed settings only. Undeclared or disabled parameters are ignored. Omitting a parameter leaves it absent, even if the schema declares a default.

For public image links, `GET /api/access-parameters` with `files:read` returns the fields exposed by the global access pipeline. Append the values as query parameters. Use `true` or `false` for booleans and specify each scalar at most once.

## Upload from URL

`POST /api/files/from-url` accepts JSON, runs only the Upload Pipeline's fixed configuration (does not accept `params`), and returns `201` with `{ id, url }`:

| Field          | Type     | Required | Description                                                                                     |
| -------------- | -------- | -------- | ----------------------------------------------------------------------------------------------- |
| `url`          | `string` | Yes      | Remote image HTTP(S) URL, ≤ 8192 characters; validated for URL safety and size limits           |
| `profileId`    | `string` | No       | Upload profile ID; when omitted, resolved via [Default Upload Profile](#default-upload-profile) |
| `organization` | `object` | No       | `{ tagIds?: string[], collectionIds?: string[] }`                                               |

```sh
jq -n --arg profile "$PICLOOM_PROFILE_ID" \
  --arg url 'https://example.com/photo.jpg' \
  '{profileId: $profile, url: $url}' |
  curl --fail-with-body "$PICLOOM_URL/api/files/from-url" \
    -H "Authorization: Bearer $PICLOOM_TOKEN" \
    -H 'Content-Type: application/json' --data-binary @-
```

## Chunked Upload

Once all chunks are uploaded and merged, the file enters the standard pipeline and storage write flow.

| Step            | Request                             | Input / success response                                                                                                                                 |
| --------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create session  | `POST /api/uploads`                 | JSON: `size` (total bytes), optional `profileId`, `name`, `params` (JSON object), `organization`; `201` returns `{ id, uploadKey, partSize, expiresAt }` |
| Upload chunk    | `PUT /api/uploads/:id/parts/:index` | Raw byte stream (`index` starts at `0`; only the final chunk may be shorter than `partSize`); returns `200` `{ "ok": true }`                             |
| Check progress  | `GET /api/uploads/:id`              | Returns session status, `partSize`, `expiresAt` (ms timestamp), and received chunk indices `parts`                                                       |
| Complete upload | `POST /api/uploads/:id/complete`    | Returns `200` `{ id, url }` (final file ID and public URL)                                                                                               |
| Cancel session  | `DELETE /api/uploads/:id`           | Returns `200` `{ "ok": true }`                                                                                                                           |

The four endpoints after session creation require only the `X-Upload-Key` header. At completion, the server checks that the original token is still valid and permits `files:upload` with the chosen profile. The sequential chunk example below uses Bash, `jq`, and GNU `split`:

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

To resume an interrupted upload, call `GET /api/uploads/:id` first and upload only chunks missing from `parts`. Check `chunkedUpload.concurrency` in `GET /api/client-settings` for recommended concurrency.

## Default Upload Profile {#default-upload-profile}

When `profileId` is omitted in standard uploads, URL uploads, or chunked session creation, Picloom uses the user's default upload profile first, falling back to the site default if none is set. If no default is configured, it returns `DEFAULT_PROFILE_REQUIRED`. If a configured default has been deleted, disabled, or is outside the caller's permissions, the request fails directly without falling back to another profile. Chunked sessions lock in the resolved profile at creation time.

`GET /api/upload-defaults` returns `{ defaultProfileId, userDefaultProfileId, siteDefaultProfileId }`. The response includes a non-null `siteDefaultProfileId` only if a site default is set and the caller can use or manage it.

Both `PUT /api/auth/upload-default` (personal) and `PUT /api/site-upload-default` (site-wide) accept `{ "profileId": "..." }` and return updated defaults. Send `null` as the ID to follow the site default or clear it, respectively. Tokens need `site:configuration` to change defaults. Signed-in members can set their own default.

## Sign-In, Accounts & User Management

The example below signs in and extracts `csrfToken`:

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

### Session, Token & User Endpoints

Use a browser session to inspect the current session, change your own password and list, issue or revoke tokens. Use `X-CSRF-Token` with the value from `GET /api/auth/session` for session writes. A Bearer token cannot issue another token. Signing out clears the session cookie, even if it is missing or expired.

If a `session` cookie is invalid or expired, requests that require or accept a session return `401 UNAUTHORIZED` with `error.details.reason` set to `SESSION_INVALID`. The response clears the cookie via `Set-Cookie`. Logout is the exception. A guest session check returns `401` without that reason. If the browser has already dropped the cookie, an upload that still sends `X-CSRF-Token` also returns `401` to prevent accidental guest uploads.

When the web app detects an expired session, it opens the sign-in page and shows a one-time notice. Sign in to return to the previous page, or go back to the homepage to upload as a guest if the site allows it.

For example, an Owner session can issue a permanent token for theme management with `POST /api/tokens`. Save the `token` from the `201` response immediately. The list endpoint returns only a hint.

```json
{
  "name": "Theme manager",
  "expiresAt": null,
  "scopes": ["site:themes"]
}
```

Use distinct [scope names](../guide/access.md#api-tokens). An explicit `scopes` array must be nonempty. The defaults are `["files:upload"]` and a lifetime of 90 days. For a fixed expiry, pass a future Unix timestamp in milliseconds. A `profileIds` array requires `files:upload` and must contain 1–100 distinct IDs. With `site:files`, omit personal scopes and omit `profileIds` or set it to `null`. Include `site:configuration` when granting `site:secrets`. Invalid combinations return `400 INVALID_INPUT`.

User administration under `/api/users` accepts a token with `site:users`. It can list upload profile IDs and names for assignment. Disabling a user revokes sessions and tokens. Resetting a password invalidates sessions but keeps tokens. Deleting a user removes their credentials, tags and collections while preserving images and public links.

`PUT /api/users/:id` replaces the user’s settings. Read the user from `GET /api/users` first and send all five fields, keeping any values you want to retain. A missing field returns `400 INVALID_INPUT` and leaves the user unchanged.

```json
{
  "role": "member",
  "status": "active",
  "profileIds": ["PROFILE_ID"],
  "maxUploadBytes": null,
  "dailyUploadLimit": 8
}
```

A user can be assigned up to 1,000 distinct profiles. Send `profileIds: []` to clear explicit assignments or when setting the role to `admin`. Public profiles remain available. Set a limit to `null` to remove that personal limit. Site and profile limits still apply. Setting `dailyUploadLimit` to `0` blocks uploads. When creating a user, only the username, password and role are required. New users default to active with no explicit assignments or personal limits.

The Owner can manage both `admin` and `member` accounts. Admins can manage only `member` accounts. The Owner account cannot be modified, password-reset, or deleted via `/api/users*`.

## Images, Organization & Storage Management

Personal scopes only allow access to the issuing user’s images, tags and collections. For site-wide access, use an admin session or `site:files`. These credentials can see owner details, guest IPs and processing results where applicable.

### Listing & Deleting Files

List images with `files:read` or `site:files`.

```sh
curl --fail-with-body "$PICLOOM_URL/api/files?limit=20&offset=0&status=ready" \
  -H "Authorization: Bearer $PICLOOM_TOKEN"
```

The response body is an array of `FileView` objects, with the total count in the `X-Total-Count` response header:

| Query parameter                 | Purpose                                                                                                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limit` / `offset`              | Defaults `50` / `0`; `limit` range `1`–`100`                                                                                                                                       |
| `status`                        | `preparing`, `ready`, `blocked`, `failed`, `deleting`, `delete_failed`, `deleted`, or `attention` (blocked, whole-image delete failed, or unresolved terminal background failures) |
| `mimeType` / `q`                | Filter by MIME type or search by file ID / logical path                                                                                                                            |
| `createdFrom` / `createdBefore` | Upload timestamp range in milliseconds (`[createdFrom, createdBefore)`)                                                                                                            |
| `owner`                         | For site-wide access, pass a user ID, `me` or `guest`. Personal tokens default to the caller, and only permit `me` or the caller's ID.                                             |
| `source`                        | With site-wide access, filter by storage source ID for images with unterminated replicas.                                                                                          |
| `tag` / `tagMode`               | Tag ID (repeatable), matching `all` (default) or `any`                                                                                                                             |
| `collection`                    | Collection ID                                                                                                                                                                      |
| `untagged` / `uncollected`      | `true` or `false`; filters images without tags or not in any collection                                                                                                            |
| `sort` / `order`                | `sort=createdAt` or `size` (unknown sizes sort last in descending order); `order=asc` or `desc` (default)                                                                          |

Tag and collection filters must belong to the same user and cannot conflict with `owner` or `untagged=true` / `uncollected=true`.

- **Shared list and detail fields**: Both return `tags` and `collections`; admin requests also include `ownerName` and `guestIp` (`null` for non-guest images).
- **List-only fields**: `replicaIssue` (has a current replica terminal failure), `postSaveIssue` (has a post-save terminal failure); when `source` is passed, `backgroundPending` is also included.
- **Detail-only fields** (`GET /api/files/:id` or `GET /api/files/by-path?path=publicPath`): `origin: { kind: "upload" | "import", userId, userName }`, `uploadProfileId`, `backgroundPending`; admin details also include `processingResults` (`pass | replace | block | delete` and `details` for each completed Post-Save Pipeline step).

With `files:delete` or `site:files`, single-image deletion returns `202` `{ id, status: "deleting" }`.

```sh
export PICLOOM_FILE_ID='YOUR_FILE_ID'
curl --fail-with-body "$PICLOOM_URL/api/files/$PICLOOM_FILE_ID" \
  -X DELETE -H "Authorization: Bearer $PICLOOM_TOKEN"
```

### Preview a stored original {#preview-original}

`GET /api/files/:id/preview` streams the stored image without running the public access pipeline or redirecting to storage. Use `HEAD` for the headers. Both responses set `Cache-Control: private, no-store`.

A member session can read only its own `ready` images. An admin session or a token with `site:files` can also read other users' images and `blocked` originals. Personal API tokens cannot read originals.

To compare a manual processing preview with its input, use the `fileId` of the item in the `preview` state. The public URL can include transformations or point to a replacement.

### Replace an Image {#replace-an-image}

Replace an image using `files:upload` and `files:delete` together or `site:files`. Looking up a file by path also requires read access. The token must allow the replacement profile.

Upload the replacement image first and wait until all of its background tasks complete (if the new upload uses post-save replacement, call `GET /api/files/by-path?path=...` to obtain the final file ID), then call `POST /api/files/:id/replace`:

| JSON field        | Type     | Required | Description                               |
| ----------------- | -------- | -------- | ----------------------------------------- |
| `replacementId`   | `string` | Yes      | Current file ID of the replacement image  |
| `replacementPath` | `string` | Yes      | `pathname` of the replacement image's URL |

Both the target and replacement images must be in manageable `ready` state with no pending or unresolved failed tasks. On success, returns the replacement's `id` and the original image's preserved public `url` (ownership, tags, and collections are preserved; cross-format replacement is allowed without changing the URL extension, and the old image is deleted asynchronously).

### Process existing images {#processing-runs}

Use the [processing permission matrix](../guide/access.md#processing-permissions) to choose a token. Each run applies one plugin to existing images. **My processing tasks** lists runs your account starts in the browser or through the API. Read `processingResults` in image details for automatic post-save step results.

#### Discover options

`GET /api/processing-options` returns the options the caller can run. An empty array means that no option is available with the current permissions. For each option, use `name`, `paramsSchema.properties`, `defaultParams`, `messages`, and `defaultLocale` to build a form. Copy the entire `source` into the run request.

| Source   | Fields                              | Availability                                                                                  |
| -------- | ----------------------------------- | --------------------------------------------------------------------------------------------- |
| `plugin` | `type`, `pluginId`, `version`       | Site processing permissions and a plugin that supports direct use without an external service |
| `preset` | `type`, `presetId`, `configVersion` | An enabled preset available to the caller                                                     |

#### Start a run

`POST /api/processing-runs` accepts JSON and returns `202` with a run. This example uses the built-in Image Processing plugin with site permissions. Replace the sample IDs with two distinct ready files and use the version returned by the options endpoint.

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

- Send 1 to 100 distinct `fileIds`. Put the preview sample first. For one image, send a one-element array.
- Use a new `requestId` of 1 to 128 characters per run. If the response is lost, resend the same body and ID. The server returns the original run. Changing the body with the same ID returns `409 CONFLICT`.
- Optional `params` override preset defaults for this run. Use JSON strings, numbers, or booleans. Unknown or disabled keys return `INVALID_PARAMS`. Both the submitted object and the result after merging all defaults, including hidden values, must fit within 64 keys and 8,192 UTF-16 code units after JSON serialization.
- If `external` is true, get consent to send image data and incur possible charges. Include `"confirmedExternal": true` on creation and retry. Each plugin invocation counts toward the member's daily preset limit, including preview generation. The limit resets at midnight UTC.
- For `kind: "organize"`, work starts immediately. Results can include `organization.tagIds` or `organization.collectionIds`. Guest images do not support organization.
- For `kind: "transform"`, Picloom first processes a sample. If the plugin produces a replacement, review the preview before you confirm. A valid `approvedRunId` skips this step.

#### Inspect and control a run

The account that started a run can access it. Site-wide runs also require site processing permissions. Picloom checks the credential that queued each item again in the background. Keep that credential valid until the item finishes.

| Request                                 | Body or result                                                                                                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/processing-runs`              | Returns `{ items, total }`. Filter by `fileId` or paginate with `limit` and `offset`.                                                                                 |
| `GET /api/processing-runs/:id`          | Returns per-image results and available preview metadata. Poll while `status` is `pending` or `running`.                                                              |
| `GET /api/processing-runs/:id/preview`  | When `status` is `preview`, returns the private image bytes. Check `preview.expiresAt` in the run.                                                                    |
| `POST /api/processing-runs/:id/confirm` | Send `{}` after reviewing the preview. Queues permanent replacement of the sample and the other eligible images.                                                      |
| `POST /api/processing-runs/:id/cancel`  | Send `{}` to discard the preview and cancel waiting and pending items. Running items can finish.                                                                      |
| `POST /api/processing-runs/:id/retry`   | Send `{"itemIds":["FAILED_ITEM_ID"]}` with IDs from `items[].id`. Before confirmation, only the failed sample can be retried. External calls require renewed consent. |

The summary fields `status` and `itemCount` describe the entire run. When you filter by `fileId`, each summary also includes `matchedItems`, an array of `{ id, status }` for items whose `currentFileId` matches, in their original order. A batch can be `partial` while the selected image is `success`.

The three POST actions return `202` with the updated run. Examine each item's `status` and `error`, including when the run is `partial`. If every image was skipped, the run status is `skipped`. A successful replacement preserves the public URL. `resultFileId` identifies the output of this run. Use `currentFileId` for subsequent requests. It follows later replacements and becomes `null` after deletion. Only callers with site processing permissions receive plugin `details`.

Previews expire 15 minutes after generation. Check `preview.expiresAt` in Unix milliseconds. A server restart or a change to the public path can invalidate a preview earlier. Confirmation publishes the sample bytes without a second plugin call. If publication fails, a retry can reuse those bytes until the preview expires.

**Reusing approval skips preview and confirmation. Any replacement output permanently overwrites the original at the same public URL.** To reuse approval, set `approvedRunId` to your confirmed transform run's ID and supply a new `requestId`. The `source`, including its version, and the parameters after merging defaults must match. Approval expires 15 minutes after the original confirmation. Later batches do not extend that window. External calls still require `confirmedExternal: true`.

An expired or mismatched approval and a stale preset version both return `409 PROCESSING_CHANGED`. Refresh the image and options, then omit `approvedRunId` to review a new preview.

| Error                    | Action                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `PREVIEW_EXPIRED`        | Check the run status. Wait for a pending preview or start a new run if the preview expired.                |
| `PROCESSING_CHANGED`     | Refresh the image and processing options before starting again.                                            |
| `PROCESSING_LIMIT`       | Wait for the next UTC day or review the preset limit.                                                      |
| `PROCESSING_INTERRUPTED` | For an external call, check the provider's result before retrying. A repeat call may incur another charge. |

#### Manage processing presets {#processing-presets}

Preset management requires `site:configuration`. `POST /api/processing-presets` returns `201`. This preset fixes the format and width. Users can override only the quality.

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

`dailyLimit` is an integer between 1 and 1,000,000 or `null` for no limit. A preset that shares an external service with members requires a positive limit.

After saving, use the `source` returned by `GET /api/processing-options`. A member can submit the following body to `POST /api/processing-runs` to change the quality for one image. Substitute the current preset ID and configuration version.

```json
{
  "fileIds": ["FILE_ID"],
  "source": { "type": "preset", "presetId": "PRESET_ID", "configVersion": 1 },
  "params": { "q": 90 },
  "requestId": "fc585a9a-a7c1-43ed-8e37-0bff433916db"
}
```

| Request                                  | Behavior                                                                                                                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/processing-presets`            | Lists presets, including disabled ones.                                                                                                                                                                            |
| `GET /api/processing-presets/:id`        | Returns the current preset and `configVersion`.                                                                                                                                                                    |
| `PUT /api/processing-presets/:id`        | Send the complete configuration with `expectedVersion` set to the latest `configVersion`. Preserve `plugin.key` when editing the same instance.                                                                    |
| `POST /api/processing-presets/from-step` | Send `{"pipelineId":"PIPELINE_ID","stepId":"STEP_KEY","name":"Blog copy"}`. Use the saved post-save step's `key` as `stepId`. Returns `201` with an independent, disabled preset that includes stored credentials. |
| `DELETE /api/processing-presets/:id`     | Removes the preset. Queued work that depends on the preset can fail.                                                                                                                                               |

### Tags & Collections

List endpoints return an array and expose the total count via `X-Total-Count`, supporting `q`, `limit` (default 50, 1–100), and `offset` (default 0). Admins may pass `owner=<userId>` (defaults to current user).

| Request                             | Input and response                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `GET /api/tags`                     | Tags sorted by name                                                                                    |
| `POST /api/tags`                    | JSON `{ name, ownerId? }`; `201` returns tag definition                                                |
| `PATCH /api/tags/:id`               | JSON `{ name }`; returns updated tag definition                                                        |
| `DELETE /api/tags/:id`              | Deletes definition and detaches associations; returns `{ "ok": true }`                                 |
| `GET /api/collections`              | Collections list; optional `sort=name\|createdAt`, `order=asc\|desc` (default name ascending)          |
| `GET /api/collections/:id`          | Collection details (including `description`, `readyFileCount`, and latest image `preview`)             |
| `POST /api/collections`             | JSON `{ name, description?, ownerId? }`; `201` returns collection                                      |
| `PATCH /api/collections/:id`        | JSON `{ name?, description? }` (empty string clears description); returns collection                   |
| `DELETE /api/collections/:id`       | Deletes collection definition and detaches associations while keeping images; returns `{ "ok": true }` |
| `POST /api/files/batch-tags`        | JSON `{ ids, add?, remove? }`                                                                          |
| `POST /api/files/batch-collections` | JSON `{ ids, add?, remove? }`                                                                          |

Names are trimmed, NFC-normalized, disallow control characters, and are unique case-insensitively per user (`409` on conflict). Tags are 1–64 code points; collections are 1–100 code points; descriptions are ≤ 2000 code points. Batch operations take 1–100 unique file `ids`, disallow overlap between `add` and `remove`, and cap each image at 100 tags and 100 collections. Guest images cannot be organized, and `deleting` images allow removals only; responses return `{ results: [{ id, accepted, error? }] }`.

### Deletion & Detach Scope

- `POST /api/files/batch-delete`: JSON `{ ids, sourceId?, includeLast? }` (`ids`: 1–100 unique file IDs; `sourceId` and `includeLast`, which defaults to `true`, are admin-only); returns per-item `{ results: [{ id, accepted, error? }] }`.
- Admin detach (stops managing and releases booked capacity without invoking storage plugin deletion; JSON must include `"confirm": true`):
  - `POST /api/files/:id/detach`: `{ confirm: true }`, returns `{ "ok": true }`
  - `POST /api/files/:id/replicas/:replicaId/detach`: `{ confirm: true, includeLast?: boolean }`, returns `{ "ok": true }`
  - `POST /api/files/batch-detach`: `{ confirm: true, ids, sourceId?, includeLast? }`, returns per-item `results`

For per-source or single-replica operations, if other `ready` replicas exist, only the target replica is affected; otherwise `includeLast: true` (default) processes the whole image, while `false` returns `LAST_REPLICA`. Operations return `409 BUSY` while related tasks are running.

### Storage Source Cleanup Jobs

For storage imports and cleanup, use an admin session or a token with both `site:configuration` and `site:operations`. Remove the source from all storage groups before cleanup to avoid `409 SOURCE_IN_USE`.

| Request                                               | Parameters and response                                                                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/storage-sources/:id/cleanup-preview`        | Returns unterminated replica `total`, `withoutOtherReady` count, and referencing `groups`                                                              |
| `POST /api/storage-sources/:id/cleanups`              | JSON `{ mode?: "delete" \| "detach", includeLast?: boolean }` (defaults `"delete"`, `true`); `202` returns the job (or returns an existing active job) |
| `GET /api/storage-sources/:id/cleanups/latest`        | Returns the latest cleanup job, or `null` if none                                                                                                      |
| `GET /api/storage-sources/:id/cleanups/:jobId`        | Query `limit` (default 25, 1–100), `offset` (default 0); returns `{ job, counts, items, remaining, groups }`                                           |
| `POST /api/storage-sources/:id/cleanups/:jobId/retry` | `202`; retries `failed` items of the job when no other cleanup is active                                                                               |

Cleanup jobs snapshot the unterminated replicas present when submitted and resume automatically across restarts. After all replicas are cleaned up or detached, delete the storage source config separately with `DELETE /api/storage-sources/:id`.

### Other Management Endpoints {#other-management-endpoints}

See the [operation index](./api-operations.md) for methods, paths and required permissions.

- To moderate a blocked image with `site:files`, check its `/preview` stream before calling `/unblock`. Use `GET /api/files/:id/operations` with `site:files` or `site:operations` to inspect replicas, writes, deletions and post-save pipeline tasks. Use `GET /api/processing-runs` for independent runs. Retrying a failed task requires `site:operations` and may repeat a write, delete or processing step. Once an entire file reaches `deleted`, its records and public path are released and subsequent lookups return `404`.
- For storage sources, groups, profiles and pipelines, read the resource first. Send its current `configVersion` as `expectedVersion` when saving. On `409`, check `error.code`. If `CONFLICT` indicates a stale version, refetch and reconcile changes. When creating or updating a storage group or upload profile, `INSTANCE_UNAVAILABLE` means a newly referenced plugin instance is not ready. Fix that instance or select a ready one before retrying.
- Duplicating a pipeline also copies its stored secrets. When importing storage objects, follow `nextCursor` through the result pages and review `issues` and `conflicts`.
- For site settings, read `GET /api/settings`, edit the result and submit the complete object with `PUT`. For statistics, repeat the `boundary` parameter in ascending order using 8, 31 or 91 Unix millisecond timestamps to request 7, 30 or 90 days.
- With `site:backups`, create a backup with `POST /api/system/backups` and download it with `GET /api/system/backups/:id`. Upload a raw `.tar.gz` body to `POST /api/system/backups/upload` (5 GiB maximum). A restore requires `POST /api/system/backups/:id/restore` with `X-Confirm-Restore: restore`. Creation and restore enter maintenance mode. [Restore also rolls back token records](../operations/data.md).

### Plugin Configuration, Secrets & Version Upgrades

Storage sources, `path` inside upload profiles, pipeline `steps`, and `plugin` inside processing presets all submit a complete plain `config` object without the server filling in schema `default` values. Local directory fields marked `localDirectory` by plugins are resolved against `DATA_DIR` into normalized non-root absolute paths during save and upgrade preview.

Secret fields are submitted separately via `secretEdits` (keyed by JSON Pointer, such as `"/secretAccessKey"`):

- `{ "action": "preserve" }` (default when omitted): keeps the stored secret (new instances have no prior secret to preserve);
- `{ "action": "replace", "value": "..." }`: stores a new secret;
- `{ "action": "clear" }`: clears the stored secret.

Plain `config` ignores sensitive fields. Normal reads return `secretPresence`. With `site:configuration`, you can preserve, replace and clear secrets without reading their previous values. Explicit reads and upgrade previews require both `site:configuration` and `site:secrets` because previews may include replacement secrets. Keep these responses out of logs.

1. Use `GET /api/plugins/:id/configurations` to find references. Use the returned configuration `key` as the path ID below.
2. To read one secret, send `{ "path": "/..." }` to `POST /api/plugin-configurations/:id/reveal-secret`. The response contains `value` when the field is set.
3. To preview an upgrade, send `{ "version": "target-version" }` to `POST /api/plugin-configurations/:id/upgrade-preview`. Resolve validation errors in `fields` before saving.

After running upgrade preview, submit the returned `configuration` (which includes `upgrade: { fromVersion, configVersion }`) in the corresponding storage source, upload profile, pipeline, or processing preset save request to switch versions atomically. See [Config Schema & Localization](../development/schema.md#three-schema-boundaries) for schema validation and [Theme Development Guide](../development/themes.md) for theme configuration.

## Plugin & Theme Package Management {#packages}

An Owner can delegate plugin installation with `site:plugins` or theme installation with `site:themes`. Either permission allows `GET /api/marketplace`. No additional login is needed. Use `?refresh=1` to refresh the cached catalog.

For example, to install a theme ZIP, inspect the package and review the returned manifest. Use the same token and base URL as in [Discover the API](#discovery).

```sh
theme=$(curl -fsS "$PICLOOM_URL/api/themes/inspect" \
  -H "Authorization: Bearer $PICLOOM_TOKEN" -F 'file=@theme.zip')
jq '.manifest' <<< "$theme"
```

To install from the marketplace, use `POST /api/themes/inspect-market` with a JSON `{ "id": "...", "version": "..." }` instead. Picloom verifies the package digest. Both inspection methods return a ticket valid for 15 minutes. Confirm trust only after checking the source and version. To cancel, call `DELETE /api/themes/staged/:ticket`.

```sh
jq '{ticket, confirmTrusted: true}' <<< "$theme" |
  curl -fsS "$PICLOOM_URL/api/themes/install" \
    -H "Authorization: Bearer $PICLOOM_TOKEN" \
    -H 'Content-Type: application/json' --data-binary @- |
  jq '{status, compatible, error}'
unset theme
```

### Plugin Packages

Use the same inspection and installation sequence under `/api/plugins`. Plugin code runs with server privileges. A `201` response confirms installation. Check `status` for `loaded` before using the plugin. For `failed`, inspect `error`, address the cause, then call `POST /api/plugins/:id/versions/:version/reload`. Installing a new version leaves existing configurations unchanged. Remove an old version only after migrating its references.

With `site:configuration`, read `GET /api/plugins?status=loaded`. Use each manifest's `configSchema` or the schema under the selected processor stage to create the storage source, upload path or pipeline. Test with a normal upload using `files:upload`.

### Theme Packages

1. In `GET /api/themes`, find the loaded, compatible version and check the manifest's `configSchema`. Use `PUT /api/themes/:id/versions/:version/config` with your values inside `config` to save the version's settings. Follow the declared [theme localization rules](../development/themes.md).
2. Read `GET /api/themes/:id/versions/:version/preview` to inspect the saved configuration and entry metadata. This endpoint returns JSON.
3. Send `{ "id": "...", "version": "..." }` to `PUT /api/theme` to enable and activate the theme. Verify the ID and version in `GET /api/theme`. Send `{ "id": null }` to restore the built-in default. Disable an external theme before uninstalling it.

`GET /api/theme`, enabled versions selected with `?theme=<id>@<version>` and public theme assets are accessible without credentials.

## Error Responses

```json
{
  "error": {
    "code": "INVALID_INPUT",
    "message": "Expected JSON object",
    "requestId": "REQUEST_ID"
  }
}
```

`code` is the single machine-readable error code, `message` is a human-readable English description, and `requestId` correlates with server logs; limit-related errors may include scalar context `details` (such as `{ size, limit }`), while form or schema validation failures include `fields: [{ path, message }]`. Clients should branch on `error.code`:

| HTTP status   | Meaning                                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `400`         | Invalid request format, parameters, or configuration validation failure                                                |
| `401` / `403` | Unauthenticated, invalid credentials, insufficient role permissions, or CSRF / `Origin` check failure                  |
| `404` / `410` | Resource not found (or inaccessible), or chunked upload session expired                                                |
| `409`         | Version conflict (`CONFLICT`), resource busy (`BUSY`), or operation disallowed in current state                        |
| `413`         | File or request body exceeds limit                                                                                     |
| `429` / `503` | Login rate limit, daily upload quota, processing queue full, temporary cache full, or maintenance mode (`MAINTENANCE`) |

Errors thrown by plugins are automatically mapped to `PLUGIN_*` error codes; see [Errors, Testing & Packaging](../development/plugin-errors.md) for mapping rules.

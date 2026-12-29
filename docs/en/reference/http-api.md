# HTTP API

Use an API token to upload and manage images in your own library. Account and site management require a login session.

## Authentication

| Credential      | Used for                                                                                                                   | How to send                                                             |
| --------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| API token       | Upload, read, organize, replace or delete your own images within the granted scopes                                        | `Authorization: Bearer <token>`                                         |
| Login session   | All management operations; can also upload directly                                                                        | `session` cookie; non-`GET`/`HEAD` requests must include `X-CSRF-Token` |
| Upload key      | Uploading chunks, checking progress, completing or canceling a chunked session                                             | `X-Upload-Key: <uploadKey>`                                             |
| Unauthenticated | Public images and theme assets, `/api/client-settings`, `/api/theme`, anonymous profile queries, and enabled guest uploads | No auth header or session cookie                                        |

### API Token Scopes

| Required scope                  | Allowed requests                                                                                                                                                                                                           |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `files:upload`                  | `GET /api/upload-profiles`, `GET /api/upload-defaults`, `POST /api/files`, `POST /api/files/from-url`, `POST /api/uploads`                                                                                                 |
| `files:read`                    | `GET /api/files`, `GET /api/files/:id`, `GET /api/files/by-path?path=...`, `GET` or `HEAD /api/files/:id/thumbnail`, `GET /api/tags`, `GET /api/collections`, `GET /api/collections/:id`, `GET /api/access-parameters`     |
| `files:organize`                | Use `POST` on `/api/tags` or `/api/collections` to create, and `PATCH` or `DELETE` on their `/:id` routes to edit or delete. Change associations with `POST /api/files/batch-tags` or `POST /api/files/batch-collections`. |
| `files:delete`                  | `DELETE /api/files/:id`, `POST /api/files/batch-delete` (whole images only, omit `sourceId`)                                                                                                                               |
| `files:upload` + `files:delete` | `POST /api/files/:id/replace` requires access to the replacement image’s upload profile.                                                                                                                                   |

Tokens can access only images, tags and collections owned by their creator, even for Owner and Admin accounts. Accessing another user’s or a guest’s image returns `404`. Other protected endpoints require a login session, including token management, moderation and replica management.

Missing scopes return `403 FORBIDDEN`. For uploads and profile queries, invalid credentials return `401` and a token without `files:upload` returns `403`. Neither falls back to guest access. Both the account and token must allow the upload profile. If a request includes an `Origin` header and the site has a configured `publicOrigin`, they must match exactly.

## Upload an Image {#upload-an-image}

Create an [API token](../guide/access.md#api-tokens) with **Upload** enabled. Run this Bash command to list the available profiles.

```sh
export PICLOOM_URL='https://pic.example.com'
export PICLOOM_TOKEN='YOUR_API_TOKEN'
curl --fail-with-body "$PICLOOM_URL/api/upload-profiles" \
  -H "Authorization: Bearer $PICLOOM_TOKEN"
```

Pick an item in the response array with `available: true`, export its `id` (or copy it from **Configuration → Upload Profiles**), and upload a local `photo.jpg`:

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

Each multipart text field must not exceed 64 KiB. `organization` can attach existing tags and collections owned by the caller with just `files:upload`. Guest uploads cannot use this field. Upload and Post-Save Pipelines may further adjust organization for registered users' images. If a target tag or collection is deleted during chunked transfer or import, that association is skipped on publish; submitting invalid or unauthorized IDs initially fails immediately.

A successful upload returns HTTP `201`:

```json
{
  "id": "c95011dd-dba9-416d-a7b4-2812b2f7e87c",
  "url": "https://img.example.com/i/9b7c6d5e4f304162a8b9c0d1e2f34567.jpg"
}
```

At return time, at least one replica has been written and the public path is published; any remaining replicas and Post-Save Pipelines continue asynchronously in the background.

## Request Parameter Values

Request parameters are declared by processor plugins via `paramsSchema` and exposed selectively by administrators on Upload Pipeline or Access Pipeline steps. Undeclared or unexposed parameters are ignored; omitted parameters remain absent without the server injecting schema `default` values.

- **Upload `params`**: Pass native JSON scalars (e.g. `{"w":1600,"enabled":false}`); do not send numbers or booleans as strings.
- **Access query parameters**: Append to the image URL query string (e.g. `?w=1600&enabled=false`). Values are parsed according to the declared schema type; booleans accept only `true` or `false`, and scalar parameters cannot be repeated. Call `GET /api/access-parameters` (login session or `files:read`) to inspect parameters currently exposed by the global Access Pipeline.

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

- `GET /api/upload-defaults`: Returns `{ defaultProfileId, userDefaultProfileId, siteDefaultProfileId }` (`siteDefaultProfileId` is non-null only when the caller is allowed to use it).
- `PUT /api/auth/upload-default`: Sets the current user's default profile (login session required), JSON `{ "profileId": "..." }` (pass `null` to follow the site default); returns the updated `UploadDefaults`.
- `PUT /api/site-upload-default`: Sets the site default profile (admin session required), same JSON shape (`null` clears the site default).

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

All endpoints below except login and logout require a valid session. Session-based writes, including logout with an active session, require `X-CSRF-Token`.

If a `session` cookie is invalid or expired, requests that require or accept a session return `401 UNAUTHORIZED` with `error.details.reason` set to `SESSION_INVALID`. The response clears the cookie via `Set-Cookie`. Logout is the exception described below. A guest session check returns `401` without that reason. If the browser has already dropped the cookie, an upload that still sends `X-CSRF-Token` also returns `401` to prevent accidental guest uploads.

When the web app detects an expired session, it opens the sign-in page and shows a one-time notice. Sign in to return to the previous page, or go back to the homepage to upload as a guest if the site allows it.

| Request                        | Access        | Input and response                                                                                                                                                                            |
| ------------------------------ | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/login`         | Public        | JSON `{ username, password }`; sets `session` cookie and returns `{ user }`                                                                                                                   |
| `GET /api/auth/session`        | Login session | Returns `{ user: { id, username, role }, csrfToken }`                                                                                                                                         |
| `POST /api/auth/logout`        | Optional      | Revokes any active session and clears the cookie. Returns `200` with `{ "ok": true }` even if the session is invalid or absent.                                                               |
| `POST /api/auth/password`      | Login session | JSON `{ oldPassword, password }` (new password ≥ 6 chars); updates password and invalidates all sessions while keeping API tokens                                                             |
| `GET /api/tokens`              | Login session | Lists the current user's tokens (`id`, `name`, `hint`, `expiresAt`, `revokedAt`, `scopes`, `profileIds`)                                                                                      |
| `POST /api/tokens`             | Login session | JSON `{ name, expiresAt?, scopes?, profileIds? }`. `expiresAt` is a timestamp in ms, defaulting to 90 days from now. Use `null` for no expiry. Returns `201` with `{ id, token, expiresAt }`. |
| `DELETE /api/tokens/:id`       | Login session | Revokes the specified token owned by the current user; returns `{ "ok": true }`                                                                                                               |
| `GET /api/users`               | Admin         | Query `limit` (default 30, 1–100), `offset` (default 0), `q` (≤ 64 chars), `status` (`active` \| `disabled`); returns `{ items, total }`                                                      |
| `POST /api/users`              | Admin         | JSON `{ username, password, role, status?, profileIds?, maxUploadBytes?, dailyUploadLimit? }` (`role`: `admin` \| `member`); `201` returns `{ id }`                                           |
| `PUT /api/users/:id`           | Admin         | JSON `{ role, status?, profileIds?, maxUploadBytes?, dailyUploadLimit? }`, returns `{ id }`; setting `disabled` revokes all sessions and tokens                                               |
| `POST /api/users/:id/password` | Admin         | JSON `{ password }` (≥ 6 chars); resets target user's password (invalidates login sessions, preserves API tokens), returns `{ "ok": true }`                                                   |
| `DELETE /api/users/:id`        | Admin         | Deletes the user account, credentials, tags, and collections while keeping images and public links; returns `{ "ok": true }`                                                                  |

When creating a token, supply a nonempty `scopes` array of distinct scope names from the four above. Omitting it defaults to `["files:upload"]`. Existing tokens retain upload access only. To restrict uploads, set `profileIds` to a nonempty array of distinct profile IDs. Without `files:upload`, omit `profileIds` or set it to `null`. Invalid combinations return `400 INVALID_INPUT`.

The Owner can manage both `admin` and `member` accounts; Admins can manage only `member` accounts. The Owner account cannot be modified, password-reset, or deleted via `/api/users*`.

## Images, Organization & Storage Management

With a login session, members manage their own images and organization, while admins can manage all images and settings. Token responses omit `ownerName`, `guestIp` and `processingResults`.

### Listing & Deleting Files

```sh
curl --fail-with-body "$PICLOOM_URL/api/files?limit=20&offset=0&status=ready" \
  -b "$PICLOOM_AUTH_DIR/cookies"
```

The response body is an array of `FileView` objects, with the total count in the `X-Total-Count` response header:

| Query parameter                 | Purpose                                                                                                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limit` / `offset`              | Defaults `50` / `0`; `limit` range `1`–`100`                                                                                                                                       |
| `status`                        | `preparing`, `ready`, `blocked`, `failed`, `deleting`, `delete_failed`, `deleted`, or `attention` (blocked, whole-image delete failed, or unresolved terminal background failures) |
| `mimeType` / `q`                | Filter by MIME type or search by file ID / logical path                                                                                                                            |
| `createdFrom` / `createdBefore` | Upload timestamp range in milliseconds (`[createdFrom, createdBefore)`)                                                                                                            |
| `owner`                         | Admin sessions accept a user ID, `me` or `guest`. Tokens default to the current user and accept only `me` or that user’s ID. Other values return `403`.                            |
| `source`                        | Admin session required to filter by storage source ID for images with unterminated replicas                                                                                        |
| `tag` / `tagMode`               | Tag ID (repeatable), matching `all` (default) or `any`                                                                                                                             |
| `collection`                    | Collection ID                                                                                                                                                                      |
| `untagged` / `uncollected`      | `true` or `false`; filters images without tags or not in any collection                                                                                                            |
| `sort` / `order`                | `sort=createdAt` or `size` (unknown sizes sort last in descending order); `order=asc` or `desc` (default)                                                                          |

Tag and collection filters must belong to the same user and cannot conflict with `owner` or `untagged=true` / `uncollected=true`.

- **Shared list and detail fields**: Both return `tags` and `collections`; admin requests also include `ownerName` and `guestIp` (`null` for non-guest images).
- **List-only fields**: `replicaIssue` (has a current replica terminal failure), `postSaveIssue` (has a post-save terminal failure); when `source` is passed, `backgroundPending` is also included.
- **Detail-only fields** (`GET /api/files/:id` or `GET /api/files/by-path?path=publicPath`): `origin: { kind: "upload" | "import", userId, userName }`, `uploadProfileId`, `backgroundPending`; admin details also include `processingResults` (`pass | replace | block | delete` and `details` for each completed Post-Save Pipeline step).

Asynchronous single-image deletion returns `202` `{ id, status: "deleting" }`:

```sh
export PICLOOM_FILE_ID='YOUR_FILE_ID'
curl --fail-with-body "$PICLOOM_URL/api/files/$PICLOOM_FILE_ID" \
  -X DELETE -b "$PICLOOM_AUTH_DIR/cookies" \
  -H "X-CSRF-Token: $PICLOOM_CSRF"
```

### Replace an Image {#replace-an-image}

Upload the replacement image first and wait until all of its background tasks complete (if the new upload uses post-save replacement, call `GET /api/files/by-path?path=...` to obtain the final file ID), then call `POST /api/files/:id/replace`:

| JSON field        | Type     | Required | Description                               |
| ----------------- | -------- | -------- | ----------------------------------------- |
| `replacementId`   | `string` | Yes      | Current file ID of the replacement image  |
| `replacementPath` | `string` | Yes      | `pathname` of the replacement image's URL |

Both the target and replacement images must be in manageable `ready` state with no pending or unresolved failed tasks. On success, returns the replacement's `id` and the original image's preserved public `url` (ownership, tags, and collections are preserved; cross-format replacement is allowed without changing the URL extension, and the old image is deleted asynchronously).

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

These endpoints require an admin session. Remove the storage source from all Storage Groups before starting cleanup (otherwise returns `409 SOURCE_IN_USE`):

| Request                                               | Parameters and response                                                                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/storage-sources/:id/cleanup-preview`        | Returns unterminated replica `total`, `withoutOtherReady` count, and referencing `groups`                                                              |
| `POST /api/storage-sources/:id/cleanups`              | JSON `{ mode?: "delete" \| "detach", includeLast?: boolean }` (defaults `"delete"`, `true`); `202` returns the job (or returns an existing active job) |
| `GET /api/storage-sources/:id/cleanups/latest`        | Returns the latest cleanup job, or `null` if none                                                                                                      |
| `GET /api/storage-sources/:id/cleanups/:jobId`        | Query `limit` (default 25, 1–100), `offset` (default 0); returns `{ job, counts, items, remaining, groups }`                                           |
| `POST /api/storage-sources/:id/cleanups/:jobId/retry` | `202`; retries `failed` items of the job when no other cleanup is active                                                                               |

Cleanup jobs snapshot the unterminated replicas present when submitted and resume automatically across restarts. After all replicas are cleaned up or detached, delete the storage source config separately with `DELETE /api/storage-sources/:id`.

### Other Management Endpoints {#other-management-endpoints}

Unless noted otherwise, the endpoints below require an admin session (write requests require `X-CSRF-Token`):

| Request                                                                                           | Purpose                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/client-settings`                                                                        | Public; returns site locales, branding, and upload/chunk/pixel limits for the frontend                                                                                                                                                                                               |
| `GET /api/access-parameters`                                                                      | Login session or `files:read`; returns parameter definitions exposed by the global Access Pipeline                                                                                                                                                                                   |
| `GET /api/files/:id/thumbnail`                                                                    | Login session or `files:read` (supports `HEAD` and `If-None-Match`); returns image thumbnail                                                                                                                                                                                         |
| `GET /api/files/:id/preview`                                                                      | Admin; streams original image content (supports `HEAD`), including `blocked` images                                                                                                                                                                                                  |
| `GET /api/files/owners`                                                                           | Lists image owner filter options (including deleted users who still have images); supports `q` (≤ 64 chars) and `limit` (default 30, 1–100)                                                                                                                                          |
| `GET /api/files/:id`, `GET /api/files/by-path?path=...`                                           | Login session or `files:read`; reads file details                                                                                                                                                                                                                                    |
| `GET /api/files/:id/operations`                                                                   | Returns a file's replica list and background task details                                                                                                                                                                                                                            |
| `DELETE /api/files/:id/replicas/:replicaId`                                                       | Deletes a single replica; optional query `?includeLast=false` (default `true`)                                                                                                                                                                                                       |
| `POST /api/files/:id/replicas/:replicaId/terminate`                                               | JSON `{ "confirm": true }`; manually marks a `delete_failed` replica with no running tasks as `deleted`                                                                                                                                                                              |
| `POST /api/files/:id/unblock`                                                                     | Lifts access blocking on a `blocked` image                                                                                                                                                                                                                                           |
| `POST /api/tasks/:id/retry`                                                                       | Manually retries an eligible `failed` background task                                                                                                                                                                                                                                |
| `GET /api/storage-sources`, `POST /api/storage-sources`                                           | Lists or creates storage sources (creation returns `201`)                                                                                                                                                                                                                            |
| `GET /api/storage-sources/:id`, `PUT /api/storage-sources/:id`, `DELETE /api/storage-sources/:id` | Reads, updates, or deletes a storage source                                                                                                                                                                                                                                          |
| `POST /api/storage-sources/:id/reinitialize`                                                      | Reinitializes a storage source instance and returns the latest `InstanceView`                                                                                                                                                                                                        |
| `POST /api/storage-sources/:id/import`                                                            | Paginated scan to import existing objects; JSON: `publicPrefix`, `mimeTypes`, optional `scope`, `cursor`, `stripDirectories` (default `0`), `organization`; returns `scanned`, `imported`, `skipped` (`= existing + unsupported`), `conflicts`, `failed`, `issues`, and `nextCursor` |
| `GET /api/storage-groups`, `POST /api/storage-groups`, `GET/PUT/DELETE /api/storage-groups/:id`   | Manages storage groups (`replicaCount` from `1` to member count)                                                                                                                                                                                                                     |
| `GET/PUT/DELETE /api/upload-profiles/:id`, `POST /api/upload-profiles`                            | Manages upload profiles (edit endpoints include embedded path plugin config `path`)                                                                                                                                                                                                  |
| `GET /api/pipelines`, `POST /api/pipelines`, `GET/PUT/DELETE /api/pipelines/:id`                  | Manages Upload, Access, and Post-Save Pipelines                                                                                                                                                                                                                                      |
| `POST /api/pipelines/:id/duplicate`                                                               | Duplicates a pipeline (including step configs and secrets); `201` returns the new pipeline                                                                                                                                                                                           |
| `GET /api/settings`, `PUT /api/settings`                                                          | Reads or replaces all runtime settings (`PUT` requires the full `DeliverySettings` object)                                                                                                                                                                                           |
| `GET /api/system/statistics`                                                                      | Views statistics overview; repeat `boundary` ms timestamps (`8`, `31`, or `91` ascending boundaries for 7/30/90 days)                                                                                                                                                                |
| `GET /api/system/status`                                                                          | Views database type, uptime, local disk/cache usage, and background task status                                                                                                                                                                                                      |
| `POST /api/system/cache/clear`                                                                    | Clears the server derived cache; returns `{ "ok": true }`                                                                                                                                                                                                                            |
| `GET /api/system/backups`, `POST /api/system/backups`                                             | **Owner only** (SQLite only); lists backups or enters maintenance mode to create one (`201` on creation)                                                                                                                                                                             |
| `POST /api/system/backups/upload`                                                                 | **Owner only** (SQLite only); uploads a raw `.tar.gz` request body (up to 5 GiB); `201` returns `BackupView`                                                                                                                                                                         |
| `GET /api/system/backups/:id`, `DELETE /api/system/backups/:id`                                   | **Owner only** (SQLite only); downloads or deletes a backup archive                                                                                                                                                                                                                  |
| `POST /api/system/backups/:id/restore`                                                            | **Owner only** (SQLite only); requires `X-Confirm-Restore: restore`; enters maintenance mode to restore the backup                                                                                                                                                                   |

Once a whole image enters `deleted`, its file record, replicas, tasks, upload sessions, organization links, and source cleanup items are removed immediately, its public path is released, and subsequent lookups return `404`. Updates to storage sources, storage groups, upload profiles, and pipelines use optimistic locking via `expectedVersion`, returning `409 CONFLICT` on mismatch. For full request/response types, see [`shared/config.ts`](https://github.com/llleixx/picloom/blob/main/shared/config.ts), [`shared/api.ts`](https://github.com/llleixx/picloom/blob/main/shared/api.ts), and [`shared/import.ts`](https://github.com/llleixx/picloom/blob/main/shared/import.ts).

### Plugin Configuration, Secrets & Version Upgrades

Storage sources, `path` inside upload profiles, and pipeline `steps` all submit a complete plain `config` object without the server filling in schema `default` values. Local directory fields marked `localDirectory` by plugins are resolved against `DATA_DIR` into normalized non-root absolute paths during save and upgrade preview.

Secret fields are submitted separately via `secretEdits` (keyed by JSON Pointer, such as `"/secretAccessKey"`):

- `{ "action": "preserve" }` (default when omitted): keeps the stored secret (new instances have no prior secret to preserve);
- `{ "action": "replace", "value": "..." }`: stores a new secret;
- `{ "action": "clear" }`: clears the stored secret.

Secret fields passed directly inside plain `config` are ignored; read responses indicate whether each secret path is set via `secretPresence`. Admins can manage plugin configuration references, reveal secrets, and upgrade external plugin versions via:

| Request                                               | Purpose                                                                                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/plugins/:id/configurations`                 | Lists all config references to this plugin across storage sources, upload profile paths, and pipeline steps                                |
| `POST /api/plugin-configurations/:id/reveal-secret`   | JSON `{ "path": "/..." }`; decrypts and returns `{ "value": ... }`                                                                         |
| `POST /api/plugin-configurations/:id/upgrade-preview` | JSON `{ "version": "target-version" }`; runs `migrateConfig`, validates against the target schema, and returns `{ configuration, fields }` |

After running upgrade preview, submit the returned `configuration` (which includes `upgrade: { fromVersion, configVersion }`) in the corresponding storage source, upload profile, or pipeline save request to switch versions atomically. For schema validation details, see [Config Schema & Localization](../development/schema.md#three-schema-boundaries); for theme configuration rules, see [Theme Development Guide](../development/themes.md).

## Plugin & Theme Package Management

Except for public read-only endpoints and `GET /api/plugins` (admin-readable), all endpoints below require an **Owner session** (write requests require `X-CSRF-Token`):

### Plugin Packages

| Method & path                                    | Description                                                                                                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/marketplace`                           | Fetches the plugin and theme marketplace catalog (cached in memory for 15 minutes; `?refresh=1` refreshes upstream)                                                          |
| `GET /api/plugins`                               | Admin-readable; lists built-in and external plugins (including `manifest`, load status, and storage source instance summaries); `?status=loaded` returns loaded plugins only |
| `POST /api/plugins/inspect`                      | `multipart/form-data` (`file` is a ZIP); validates and stages for 15 minutes, returning `{ ticket, manifest, fileCount, expandedBytes }`                                     |
| `POST /api/plugins/inspect-market`               | JSON `{ "id": "…", "version": "…" }`; downloads from the marketplace index, verifies `sha256`, and stages for 15 minutes (same response as `/api/plugins/inspect`)           |
| `POST /api/plugins/install`                      | JSON `{ "ticket": "…", "confirmTrusted": true }`; `201` returns the installed plugin info                                                                                    |
| `DELETE /api/plugins/staged/:ticket`             | Discards a staged package; returns `{ "ok": true }`                                                                                                                          |
| `POST /api/plugins/:id/versions/:version/reload` | Reloads the specified plugin version                                                                                                                                         |
| `DELETE /api/plugins/:id/versions/:version`      | Uninstalls an external plugin version with no remaining config references; returns `{ "ok": true }`                                                                          |

### Theme Packages

`GET /api/theme` (returns the site default theme, default `builtin.default@1.0.0`; with `?theme=<id>@<version>` returns that enabled theme) and static assets under `/assets/themes/:id/:version/...` are public; all other theme endpoints require an Owner session:

| Method & path                                   | Description                                                                                                                                                       |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/themes`                               | Lists all installed theme versions, compatibility status, enabled and default flags, and saved configs                                                            |
| `POST /api/themes/inspect`                      | `multipart/form-data` (`file` is a ZIP); stages for 15 minutes, returning `{ ticket, manifest, fileCount, expandedBytes }`                                        |
| `POST /api/themes/inspect-market`               | JSON `{ "id": "…", "version": "…" }`; downloads from the marketplace index, verifies `sha256`, and stages for 15 minutes (same response as `/api/themes/inspect`) |
| `POST /api/themes/install`                      | JSON `{ "ticket": "…", "confirmTrusted": true }`; `201` returns the installed theme info                                                                          |
| `DELETE /api/themes/staged/:ticket`             | Discards a staged theme package; returns `{ "ok": true }`                                                                                                         |
| `PUT /api/themes/:id/versions/:version/config`  | JSON `{ "config": { ... } }`; validates and saves the config for that version                                                                                     |
| `PUT /api/themes/:id/versions/:version/enabled` | JSON `{ "enabled": true \| false }`; toggles public URL access for that version                                                                                   |
| `GET /api/themes/:id/versions/:version/preview` | Reads the saved config and preview entry info for that version                                                                                                    |
| `PUT /api/theme`                                | JSON `{ "id": "…", "version": "…" }` sets that version as the default theme and enables it; `{ "id": null }` restores the built-in default theme                  |
| `DELETE /api/themes/:id/versions/:version`      | Uninstalls a disabled external theme version                                                                                                                      |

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

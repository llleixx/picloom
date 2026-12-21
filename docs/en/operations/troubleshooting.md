# Troubleshooting

When troubleshooting, record the UI error code, request timestamp, and `requestId` from the server logs.

| Symptom                                        | Check first                                                                                                                                                                                                                               |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No upload profiles available                   | Whether an upload profile has been created and enabled, and whether the current user, upload token, or guest is permitted to use it                                                                                                       |
| Storage source not ready                       | Storage settings, credentials, and read/write permissions on local directories; after fixing, click **Retry initialization** on the Storage Sources page                                                                                  |
| Upload returns 413                             | Global, user, upload profile, and reverse proxy size limits (such as `client_max_body_size`); use chunked upload for large files                                                                                                          |
| Temporary cache full or usage stays high       | Unfinished chunked sessions, source files retained by pending or running background tasks, or low free disk space; never delete files inside the active temp directory manually—cancel uploads or delete files in the UI to reclaim quota |
| Link returned, but not all replicas are done   | Open image details to check **Replicas** and **Background operations** status                                                                                                                                                             |
| Image URL query parameters ignored or erroring | Whether the Access Pipeline step exposes that parameter, whether the value is within constraints, and whether the original format is supported by the plugin                                                                              |
| Image still loads after deletion               | Browser or CDN cache has not expired yet, or a remote replica is still `deleting` / `delete_failed` in image details                                                                                                                      |
| Environment variable changes not taking effect | Runtime settings are only read on first startup; update existing deployments in the web **Settings** page. Deployment parameters (keys, database, ports) require recreating the container                                                 |
| Plugin task never finishes                     | Cancellation depends on the plugin handling abort signals; raising concurrency will not terminate a stuck call                                                                                                                            |

## Forgot Owner Password {#forgot-owner-password}

In your deployment directory, stop the application container, run the password reset command, and start the service again:

```sh
docker compose stop picloom
docker compose run --rm picloom /app/picloom reset-owner-password
docker compose up -d
```

Enter a new password of at least 6 characters when prompted. Resetting the password invalidates all existing Owner login sessions while preserving upload tokens.

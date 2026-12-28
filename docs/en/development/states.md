# File, Replica & Task State Machines

When modifying upload, background task, or deletion flows, check the states of files, replicas, and tasks together. This page documents their transition conditions and final outcomes; see [Image Management](../guide/files.md) for UI operations and [HTTP API](../reference/http-api.md#other-management-endpoints) for request formats.

## Model Overview

| Object  | Responsibility                                                                                 | States |
| ------- | ---------------------------------------------------------------------------------------------- | ------ |
| File    | Tracks whether an upload is published, publicly accessible, or undergoing whole-image deletion | 7      |
| Replica | Tracks write, delete, and management lifecycle on one storage instance                         | 8      |
| Task    | Tracks whether a piece of work is waiting, executing, succeeded, failed, or cancelled          | 5      |

A file can have multiple replicas, with at most one replica record per storage instance. Write and delete tasks belong to a single replica; post-save tasks belong to a file and a pipeline.

A file in `ready` permits public access, though reads still select a `ready` replica; it does not guarantee every replica or task has succeeded. A replica in `deleted` marks the end of its management lifecycle, while a file in `deleted` marks the end of whole-image deletion. Replica records are retained as long as the image remains managed. Once a file enters `deleted`, temporary content and derived caches are cleaned up, and the image, replicas, tasks, upload sessions, organization links, and source cleanup items are automatically purged, releasing the public path with no history retained. None of these states guarantee that remote objects no longer exist.

## File State Machine

| State           | Meaning                                                                | Access & Subsequent Work                                                           |
| --------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `preparing`     | Upload registered, not yet published                                   | Not public; waiting for first replica success and publish check                    |
| `ready`         | Published                                                              | Publicly accessible; remaining writes and post-save tasks may continue             |
| `blocked`       | Published, then blocked by post-save processing                        | Not public; admin private preview remains available, remaining writes may continue |
| `failed`        | Upload failed to publish                                               | Not public; waiting for background transition into whole-image deletion            |
| `deleting`      | Whole-image deletion accepted                                          | Not public; stops writes and post-save work, cleans up all replicas                |
| `delete_failed` | Whole-image deletion tasks stopped with non-deleted replicas remaining | Waiting for delete retry or manually marking replicas deleted                      |
| `deleted`       | All replicas terminated and related tasks stopped                      | Purges file-owned records; no further file tasks run                               |

```mermaid
stateDiagram-v2
    [*] --> preparing: Upload registered
    [*] --> ready: Existing object imported
    preparing --> ready: Published
    preparing --> failed: Failed or interrupted before publish
    preparing --> deleting: Whole-image deletion
    ready --> blocked: Blocked
    blocked --> ready: Unblocked
    ready --> deleting: Whole-image deletion
    blocked --> deleting: Whole-image deletion
    failed --> deleting: Background cleanup or whole-image deletion
    deleting --> delete_failed: Tasks stopped with non-deleted replicas
    deleting --> deleted: Tasks stopped and all replicas terminated
    delete_failed --> deleting: Retry
    delete_failed --> deleted: Mark remaining replicas deleted manually
```

### Initial Publish & Upload Failure

At the start of core upload handling, permissions and quotas are checked and the upload plan is selected; chunked uploads enter this flow after merging chunks. Upload eligibility is not re-evaluated if permissions, quotas, or config versions change afterward. Initial publish confirms inside a transaction that the file is still `preparing` and at least one replica is `ready`, atomically increments the success count once, and creates an `action` task if post-save steps exist. Missing dependencies or storage failures during execution still follow standard error handling.

If every target completes its initial write attempt before publish with no successful replica, the upload fails immediately without waiting for automatic retries. Once a replica triggers publish, write failures on other targets affect only those replicas and can continue retrying per task rules. Failures before upload registration may leave no file, replica, or task records.

Import creates `ready` files and replicas directly without creating write tasks, backfilling missing replicas, or running post-save processing.

Both image replacement (`Replace image`) and post-save content replacement reuse the new image's `preparing` state and replica write flow. On success, the new record takes over the public path and organization links while the old image enters deletion. See [Post-Save Processing](./processors/post-save.md#return-value) for failure and retry rules on post-save replacement.

### Blocking & Deletion

Post-save tasks can block or delete a file. An accepted disposition persists even if a subsequent step fails, so a file can be `blocked` while its post-save task is `failed`. Unblocking (`Restore access`) only restores the file to `ready`; see [Post-Save Processing](./processors/post-save.md#return-value) for disposition accumulation rules.

Whole-image deletion covers background cleanup of failed uploads, user deletion, post-save deletion, and old images after replacement: it persists the delete intent first, stops public access, and then cleans up replicas. When background scanning finds a `failed` file, it transitions it to `deleting`, clears the original upload error, and reuses the whole-image deletion flow. Termination of the whole image is evaluated only for `deleting/delete_failed` files:

| Current Condition                                | File Outcome                                      |
| ------------------------------------------------ | ------------------------------------------------- |
| Any `pending/running` task remains               | Wait for tasks to stop                            |
| All tasks stopped; non-`deleted` replicas remain | `delete_failed`                                   |
| All tasks stopped; all replicas are `deleted`    | `deleted`, followed by purging file-owned records |

Stopped tasks may be `success`, `failed`, or `cancelled`.

## Replica State Machine

| State            | Meaning                                                                                            |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| `pending`        | Target registered, write not yet started                                                           |
| `writing`        | Write started, success not yet committed                                                           |
| `ready`          | Write succeeded or existing object imported successfully                                           |
| `write_failed`   | Write success not confirmed, including prep failures, explicit failures, and uncertain outcomes    |
| `delete_pending` | Delete intent registered, deletion not yet started                                                 |
| `deleting`       | Deletion started, success not yet committed                                                        |
| `delete_failed`  | Deletion success not confirmed, including prep failures, explicit failures, and uncertain outcomes |
| `deleted`        | Management lifecycle terminated; no further reads, writes, deletes, or retries                     |

### Write & Cleanup Entry

```mermaid
stateDiagram-v2
    [*] --> pending: Upload registered
    [*] --> ready: Existing object imported
    pending --> writing: Start write
    pending --> write_failed: Write preparation failed
    writing --> ready: Confirmed success committed
    writing --> write_failed: Outcome unconfirmed
    write_failed --> writing: Retry existing task
    pending --> deleted: Cancel unstarted write
    ready --> delete_pending: Deletion accepted
    write_failed --> delete_pending: Deletion accepted or failed-upload cleanup
```

A replica never executes write and delete concurrently. When transitioning to deletion, any in-flight write exits and commits its outcome first, remaining `pending/failed` write tasks are cancelled, and succeeded tasks are preserved. Only unstarted `pending` replicas can terminate directly to `deleted` upon cancellation; `write_failed` replicas must enter the deletion flow. This rule applies to failed-upload cleanup, whole-image deletion, and single-replica deletion.

### Deletion & Locators

```mermaid
stateDiagram-v2
    delete_pending --> deleting: Start delete
    delete_pending --> delete_failed: Delete preparation failed
    deleting --> deleted: Deleted or confirmed missing
    deleting --> delete_failed: Outcome unconfirmed
    delete_failed --> deleting: Retry existing task
    delete_failed --> deleted: Mark deleted manually
```

Deletion calls the plugin's `delete` method directly. When deletion succeeds or explicitly reports the target does not exist, the replica and delete task commit together as `deleted`/`success`. Missing locators, unavailable plugins, or unsupported deletion enter failure handling.

Storage plugins that identify objects by `locator` (such as built-in Local, S3, and WebDAV) use the `locator` saved during a successful write or import. When a `locator` is missing, the deletion fails as non-retryable without falling back to guessing by storage key, preventing accidental deletion of another object sharing the same key; the replica can later be marked deleted manually. See [Storage Plugins](./plugin-storage.md#delete-object) for the plugin contract.

If a replica already has a delete task, repeated cleanup or subsequent whole-image deletion reuses that task without creating a new one or resetting its retry budget. If a delete task has already failed, it must be retried manually or the replica marked deleted manually; transitioning the file from `failed` to `deleting` alone does not restart that task.

### Single-Replica Deletion

Single-replica deletion applies to `ready/blocked` files. The operation is rejected if the target is currently writing or has an associated running task. If other `ready` replicas exist, only the target replica is cleaned up and the file keeps its state.

If no other `ready` replica exists, the operation transitions to whole-image deletion by default and cleans up all replicas. Passing `includeLast:false` explicitly preserves the image and returns `LAST_REPLICA`; other replicas currently retrying do not count as available replicas.

## Task State Machine

| Type     | Created When                                  | Operation ID             |
| -------- | --------------------------------------------- | ------------------------ |
| `write`  | On upload registration, one per target        | Task ID                  |
| `action` | On initial publish, if post-save steps exist  | `TaskID:StepID` per step |
| `delete` | When replica cleanup requires remote deletion | Task ID                  |

Each file has at most one `action` task; each replica has at most one storage task in `pending/running/failed` state. Claiming a storage task sets it to `running` and its replica to `writing` or `deleting` in one transaction. The task and replica outcomes also commit together.

Within one instance, upload session updates, upload registration, task claims, completion, publication and cleanup share a queue for file state changes. Each transaction starts when its turn arrives so it sees the preceding commits. Storage operations and plugin calls run concurrently outside the queue and the transaction.

| State       | Meaning                                                             |
| ----------- | ------------------------------------------------------------------- |
| `pending`   | Initial run or retry scheduled, waiting to become due and claimable |
| `running`   | Claimed; preparing, executing, or committing results                |
| `success`   | Work succeeded and outcome committed                                |
| `failed`    | Automatic attempts or single manual attempt stopped                 |
| `cancelled` | Work revoked and not directly retryable                             |

```mermaid
stateDiagram-v2
    [*] --> pending: Task created
    pending --> running: Due and claimable
    running --> success: Success result committed
    running --> pending: Automatic retry
    running --> failed: Non-retryable or attempts exhausted
    failed --> pending: Manual retry
    pending --> cancelled: Work cancelled
    failed --> cancelled: Failed write moved to cleanup
    running --> cancelled: Post-save task cancelled by whole-image deletion
```

Replica failure does not imply the task has stopped: during automatic retries, states can be `write_failed + write.pending` or `delete_failed + delete.pending`. Historical tasks record their own execution outcomes and do not have to match the file's or replica's current state.

### Claim & Retry Conditions

A task must be `pending` and due, have an available concurrency slot, and belong to a file not isolated by an active cleanup pass. Tasks are no longer claimed once their file or replica has terminated.

| Type     | Allowed File States to Claim                        | Additional Manual Retry Requirements                                                                                                                                        |
| -------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `write`  | `preparing` with `attempts = 0`; or `ready/blocked` | Replica is `write_failed`, storage instance is available, and content source exists; file must be `ready/blocked`                                                           |
| `action` | `ready`                                             | Pipeline and content source are available; reruns the entire pipeline                                                                                                       |
| `delete` | `ready/blocked/failed/deleting`                     | Replica is `delete_failed` and storage instance is available (no upload content needed); if file is `delete_failed`, the same transaction transitions it back to `deleting` |

Write, post-save, and delete tasks use `writeConcurrency`, `postSaveConcurrency`, and `deleteConcurrency` respectively without sharing or borrowing slots; lowering a limit affects only subsequent dispatches.

Write claiming uses three strict priority tiers:

1. File is `preparing`, has no `ready` replica, and has no claimed or running write.
2. File is `preparing`, has no `ready` replica, and already has a claimed or running write.
3. All other eligible writes, including remaining writes after a replica has succeeded and post-publish write retries.

Within each tier, tasks are selected in ascending order of `next_run_at`, `created_at`, and task ID. Writes already admitted but not yet marked `running` still count toward tier checks, based strictly on existence rather than running count. Once a `ready` replica exists—even before publish commits—remaining writes fall into tier 3. Priority affects only claiming and never interrupts running tasks; multiple targets for the same file can still write concurrently.

Post-save and delete tasks have no tiers and are selected directly in ascending order of `next_run_at`, `created_at`, and task ID. All retries follow their backoff schedule and queue by their next due time without jumping ahead. Writes do not use round-robin, wait-time weighting, or priority aging; continuous tier-1/tier-2 work can starve tier-3 writes.

`attempts` increments upon claim, so preparation failures also consume attempts. Automatic retry requires a retryable error, remaining budget, and not being a single manual attempt; post-save tasks also require the accumulated disposition to still be `pass`. `retryLimit` includes the initial attempt (see [Settings & Environment Variables](../reference/settings.md#concurrency-and-image-processing) for defaults and configuration); backoff is `1000 × 2^attempts` milliseconds.

Manual retry (`Retry task`) accepts only eligible `failed` tasks, reuses the task and operation ID without resetting `attempts`, and stops if this attempt fails. Write retries call `write` directly and delete retries call `delete` directly; repeated writes may produce extra remote objects, while core only manages the saved locator. See [Errors, Testing & Packaging](./plugin-errors.md#pluginerror-fields) for how plugins declare retryability.

## Cancellation and Restart {#cancellation-and-restart}

### In-Flight Operations & Late Results

A cancellation signal does not mean the call has returned. Until the actual call exits, its content and plugin instance leases remain held.

When a write succeeds unambiguously, its locator and `success` task result must still be saved; a subsequent cancellation or finalization error must not turn it into a retryable failure. If the file has already entered cleanup, the success result is saved and deletion is scheduled rather than republishing. If pre-publish cancellation races with the publish transaction, whichever file state commits first wins: if `failed` commits first, cleanup runs; if `ready` commits first, the published result stands.

### Restart Recovery

| Before Restart                                                                     | After Recovery                                                   |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Replica `writing/deleting`                                                         | Transitions to `write_failed/delete_failed` respectively         |
| Task `running`, automatic budget remaining and not manual                          | `pending`, due immediately, `attempts` preserved                 |
| Task `running`, budget exhausted or manual attempt                                 | `failed`                                                         |
| Running task recovered as `failed` while replica is still `pending/delete_pending` | Replica transitions to `write_failed/delete_failed` respectively |
| File `preparing`                                                                   | `failed`; cleaned up only, never republished                     |
| File `ready/blocked`                                                               | State preserved; work continues per claim conditions             |
| File `delete_failed/deleted` or stopped tasks                                      | Restart does not grant new retry budget                          |

Because recovered unpublished files become `failed`, their pending write tasks are cancelled during cleanup. Chunked upload sessions are recovered independently: interrupted `completing` sessions become `completed` if their linked file is `ready/blocked`, and `failed` otherwise.

### Temporary Content

`temp_path` stores the path to retained temporary content and is cleared once released; content availability is determined by actual file reads. Content is kept while the file is `preparing` or still has pending/running write or post-save tasks, and is released once all other work stops and in-flight readers exit; delete tasks do not depend on uploaded content.

When a manual retry needs to rewrite, it uses retained temporary content or reads from a `ready` replica; if no source is available, the write cannot be retried. Derived caches are not responsible for persisting originals and are evicted by cache policy.

## Detaching & Terminal Cleanup

Administrators can detach (`Detach only, keep files`) an entire image, a specific replica, or replicas matching a storage source: without acquiring plugin leases or calling remote storage, target replicas are set directly to `deleted`, their `pending/failed` tasks are cancelled, and attempt counts, errors, and historical outcomes are kept. Detaching an entire image also sets the file to `deleted` and runs terminal cleanup; source-wide or single-replica detaching obeys the same `includeLast` rule as [Single-Replica Deletion](#single-replica-deletion). Both deletion and detaching acquire admission via the task scheduler and cleanup lock; if the file is still uploading, the replica is writing, a related task is running, or cleanup is already admitted, a retryable `BUSY` error is returned without overwriting active state.

Manually marking as deleted applies only to `delete_failed` replicas and does not alter non-deleting file states: it does not call storage plugins, does not rewrite failed tasks as `success`, and keeps replica and task records while the image remains managed. Once a replica is detached or marked deleted manually, its prior tasks can no longer be retried.

Source cleanup jobs (`source_cleanup_jobs`) track management outcomes over a fixed target snapshot: items stay `running` while linked delete tasks are still in automatic backoff retry, and record failure only after all related tasks stop; whole-image deletions wait for the entire image to terminate. Terminal cleanup of an image deletes its source cleanup items and increments the parent job's `removed_item_count` in the same transaction.

Deleting a storage instance requires no config references, no non-deleted replicas, and no in-flight calls. Deletion removes only the instance config while retaining existing files, terminated replicas, historical tasks, and the original `storage_instance_id`; newly created instances receive new IDs and do not inherit old history. See [Data Access & Initialization](./persistence.md) for persistence layout.

## Capacity Accounting

A storage instance's `usedStorageBytes` sums the recorded byte size of the linked file once per replica with `status != deleted`; `replicaCount` counts non-deleted replicas.

Bytes are added when a replica is registered and are not double-counted on execution or retries. Task failure, cancellation, or budget exhaustion does not release capacity; bytes are released only when a replica reaches `deleted`, including cancelling unstarted writes, successful deletions, and marking deleted manually. Whether a file is `failed` does not change this accounting rule.

Extra objects left behind by repeated writes are not tracked separately, and marking deleted manually does not verify freed remote space, so accounted capacity can differ from actual remote usage.

## Typical Outcomes

The table below assumes existing automatic attempts have finished with no further user actions.

| Scenario                                                                                                     | File                  | Replicas & Tasks                                                                     |
| ------------------------------------------------------------------------------------------------------------ | --------------------- | ------------------------------------------------------------------------------------ |
| All writes succeed, no block or delete disposition                                                           | `ready`               | All replicas `ready`; all write tasks `success`                                      |
| At least one replica publishes, remaining writes fail                                                        | `ready`               | Succeeded replicas `ready`; failed replicas `write_failed` with `failed` write tasks |
| Post-save blocks file, subsequent step fails                                                                 | `blocked`             | Post-save task `failed`; succeeded replicas stay `ready`                             |
| Upload fails and cleanup ultimately fails                                                                    | `delete_failed`       | At least one `delete_failed` replica and failed delete task                          |
| Single-replica deletion fails while other replicas remain available                                          | Keeps `ready/blocked` | Target replica `delete_failed` with `failed` delete task                             |
| Whole-image deletion stops with non-deleted replicas remaining                                               | `delete_failed`       | Waiting for delete retry or manually marking deleted                                 |
| Whole-image deletion finishes, or all remaining replicas marked deleted manually after upload/delete failure | Purged                | Image and all file-owned records removed                                             |

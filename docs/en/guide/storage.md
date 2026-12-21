# Storage Sources & Groups

Storage sources connect to actual storage backends. Storage groups decide which storage sources an upload uses and how many copies it keeps, and are then linked to upload profiles.

## Add Local Storage

In **Configuration → Storage Sources**, click **Create**, choose **Local Storage**, enter a **Source name** and **Root directory**, and save.

Relative paths such as `./images` are resolved relative to the application data directory and converted to absolute paths on save; with the default Docker Compose setup, `./images` maps to `./data/app/images` on the host. To store images on another host disk, mount that directory into the container first and enter the mounted container path.

## Add S3-Compatible Storage {#add-s3-compatible-storage}

After creating a bucket and obtaining access credentials from your provider, go to **Configuration → Storage Sources**, click **Create**, and choose **S3-Compatible Storage**.

| Field                            | Notes                                                                                                                                                                                         |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Endpoint                         | The provider's S3 API URL (including `https://`), not the bucket's public domain. Leave blank for AWS S3 to connect automatically by region                                                   |
| Region                           | Required; enter the region specified by your provider                                                                                                                                         |
| Bucket                           | Existing bucket name, without URLs or subdirectories                                                                                                                                          |
| Access Key ID, Secret Access Key | Access credentials with permissions to read, write, delete, and list objects for import                                                                                                       |
| Path-style addressing            | Enabled by default; set according to your provider's Path-style / Virtual-hosted-style requirement                                                                                            |
| Read mode                        | Defaults to **Application proxy**; you can also choose **Signed redirect** or **Public URL redirect** and fill in the corresponding fields—see [S3 Configuration](../reference/plugins/s3.md) |
| Object prefix                    | Under **Show advanced**. Optional, e.g. `picloom` (no leading or trailing `/`); prepended only to bucket object keys without changing public links                                            |
| Session Token                    | Under **Show advanced**. Fill in when using temporary credentials; leave blank for long-term credentials                                                                                      |

When using **Signed redirect**, still share Picloom's public URL externally (redirected signed URLs expire). Whenever Picloom needs image bytes for access processing or background tasks, it still fetches the object via the S3 API.

For other storage plugins, see [Official Plugins](../reference/plugins.md).

## Create a Storage Group {#create-a-storage-group}

1. In **Configuration → Storage Groups**, click **Create**, add **Storage members**, choose a **Storage selection strategy** and **Number of copies**, and save.
2. Link the storage group in **Configuration → Upload Profiles**.

| Example Use Case          | Storage Members                | Storage Selection Strategy | Number of Copies |
| ------------------------- | ------------------------------ | -------------------------- | ---------------- |
| Local only                | Local Storage                  | Priority                   | `1`              |
| One copy local, one on S3 | Local Storage first, S3 second | Priority                   | `2`              |

**Priority** selects members in list order; **Weighted random** selects randomly based on each member's **Read and upload weight**. Upload target selection and read failover share this strategy without selecting the same member twice in one attempt. Reads only pick from ready replicas, and if downloading the original is interrupted, Picloom automatically tries another replica.

**Number of copies** sets the total number of distinct storage sources written per upload (uploads fail if fewer available sources exist). Picloom returns the public link as soon as the first replica succeeds, writes the remaining replicas in the background, and displays replica status in the **Storage** section of **Image details**.

## Capacity Limits and Replacing Storage

In **Configuration → Storage Sources**, edit **Total capacity limit (GiB)**, or leave it blank for **Unlimited**. The limit only restricts allocating new replicas; all non-terminated replicas count toward used capacity, and capacity is freed once a replica is terminated.

Editing a storage group affects future uploads only—existing images are not migrated or backfilled automatically. Fixed fields such as local root directory or S3 bucket cannot be edited directly; to switch storage locations, create a new storage source and update the storage group. Existing files already in storage can be registered directly via [Import Existing Images](./files.md#import-existing-images).

## Clean Up and Delete a Storage Source

1. In **Configuration → Storage Sources**, open **… → Clean up** on the target source and remove it from any linked storage groups as prompted.
2. Choose **Delete files and release references** or **Detach only, keep files**; to skip images that have no other available replica, check **Keep images with no other available replica** (see [Delete Images and Replicas](./files.md#delete-images)).
3. Click **Start cleanup** (processes only replicas already registered when submitted). If any items fail, resolve the issue and click **Retry failed items**.
4. Once remaining source references reach zero, click **Delete source configuration…**.

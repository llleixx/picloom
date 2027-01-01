import { Database } from "bun:sqlite";
import { initializeSQLite } from "./sqlite/migrations";
import type { Schema } from "./repositories";

// Parents first. schema_info belongs to the destination's own migration history.
const tables = [
  "users",
  "sessions",
  "api_tokens",
  "plugin_instances",
  "storage_groups",
  "storage_group_members",
  "pipelines",
  "upload_profiles",
  "pipeline_steps",
  "files",
  "file_replicas",
  "processing_presets",
  "processing_runs",
  "processing_items",
  "processing_usage",
  "tasks",
  "upload_sessions",
  "user_upload_profiles",
  "daily_upload_usage",
  "source_cleanup_jobs",
  "source_cleanup_items",
  "tags",
  "collections",
  "file_tags",
  "collection_files",
] as const satisfies readonly (keyof Schema)[];

// Only use identifiers from bundled migrations, never from an uploaded file.
export function backupSchema() {
  using db = new Database(":memory:");
  initializeSQLite(db);
  return tables.map((table) => ({
    table,
    columns: db.query(`SELECT * FROM ${table}`).columnNames,
  }));
}

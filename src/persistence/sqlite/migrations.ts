import snapshotsPath from "./004_processing_snapshots.sql" with { type: "file" };
import processingPath from "./003_manual_processing.sql" with { type: "file" };
import initialSchemaPath from "./001_initial.sql" with { type: "file" };
import scopesPath from "./002_api_token_scopes.sql" with { type: "file" };
import type { Database } from "bun:sqlite";
import { pendingMigrations } from "../migrations";

export function pendingSQLite(checksum?: string) {
  return pendingMigrations(
    [initialSchemaPath, scopesPath, processingPath, snapshotsPath],
    checksum,
  );
}

// Run inside the startup or restore transaction.
export function migrateSQLite(
  db: Database,
  steps: ReturnType<typeof pendingSQLite>,
) {
  for (const step of steps) {
    db.exec(step.sql);
    db.query(
      "INSERT INTO schema_info(id,checksum) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET checksum=excluded.checksum",
    ).run(step.checksum);
  }
}

export function initializeSQLite(db: Database) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_info(id INTEGER PRIMARY KEY CHECK(id=1),checksum TEXT NOT NULL)",
  );
  const existing = db
    .query("SELECT checksum FROM schema_info WHERE id=1")
    .get() as { checksum: string } | null;
  migrateSQLite(db, pendingSQLite(existing?.checksum));
}

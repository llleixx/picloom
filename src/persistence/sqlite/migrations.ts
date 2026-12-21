import initialSchemaPath from "./001_initial.sql" with { type: "file" };
import scopesPath from "./002_api_token_scopes.sql" with { type: "file" };
import type { Database } from "bun:sqlite";
import { pendingMigrations } from "../migrations";

export function pendingSQLite(checksum?: string) {
  return pendingMigrations([initialSchemaPath, scopesPath], checksum);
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

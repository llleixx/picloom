import { migrateSQLite, pendingSQLite } from "./migrations";
import { writePointer } from "../../../shared/config";
import { Database } from "bun:sqlite";
import { logicalKey } from "@picloom/plugin-sdk";
import { Secrets } from "../../infra/secrets";
import { AppError } from "../../core/errors";

// Offline adapter operation: validate before replacing any live data.
export function prepareRestoredDatabase(
  path: string,
  localRoots: Record<string, { root: string; configPath: string }>,
  oldKey: string,
  newKey: string,
) {
  const db = new Database(path, { readwrite: true, create: false });
  try {
    const schema = db
      .query("SELECT checksum FROM schema_info WHERE id=1")
      .get() as { checksum: string } | null;
    const steps = schema && pendingSQLite(schema.checksum);
    if (
      !steps ||
      JSON.stringify(db.query("PRAGMA integrity_check").values()) !==
        '[["ok"]]' ||
      db.query("PRAGMA foreign_key_check").all().length ||
      (
        db
          .query(
            "SELECT count(*) AS n FROM users WHERE role='owner' AND status='active'",
          )
          .get() as { n: number }
      ).n !== 1
    )
      throw new AppError(
        "BACKUP_INVALID",
        "Backup database is incompatible or invalid",
      );
    const source = new Secrets(oldKey),
      target = new Secrets(newKey);
    db.exec("BEGIN IMMEDIATE");
    try {
      migrateSQLite(db, steps);
      const instances = db
        .query(
          "SELECT id, config_json, secrets_encrypted FROM plugin_instances",
        )
        .all() as Array<{
        id: string;
        config_json: string;
        secrets_encrypted: string | null;
      }>;
      for (const instance of instances) {
        const config = JSON.parse(instance.config_json);
        const directory = localRoots[instance.id];
        if (directory)
          writePointer(config, directory.configPath, directory.root);
        db.query(
          "UPDATE plugin_instances SET config_json=?,secrets_encrypted=? WHERE id=?",
        ).run(
          JSON.stringify(config),
          instance.secrets_encrypted
            ? target.encrypt(
                source.decrypt(instance.secrets_encrypted, instance.id),
                instance.id,
              )
            : null,
          instance.id,
        );
      }
      const files = db
        .query<{ temp_path: string }, []>(
          "SELECT temp_path FROM files WHERE temp_path IS NOT NULL",
        )
        .iterate();
      for (const file of files) {
        // Uploads store a basename, resolved under the active root at runtime.
        logicalKey(file.temp_path);
        if (file.temp_path.includes("/"))
          throw new AppError("BACKUP_INVALID", "Invalid temporary file path");
      }
      // Restored passwords and API tokens remain valid; browser sessions must sign in again.
      db.exec("DELETE FROM sessions; COMMIT; PRAGMA wal_checkpoint(TRUNCATE)");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  } catch (e) {
    if (e instanceof AppError && e.code === "SCHEMA_MISMATCH")
      throw new AppError(
        "BACKUP_INVALID",
        "Backup database is incompatible or invalid",
      );
    throw e;
  } finally {
    db.close();
  }
}

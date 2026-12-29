import { initializeSQLite } from "./migrations";
import { Database } from "bun:sqlite";
import { Kysely, CompiledQuery } from "kysely";
import { BunSqliteDialect } from "kysely-bun-worker/normal";
import { SqlStore } from "../store";
import type { Schema } from "../repositories";
export async function openSQLite(path: string): Promise<SqlStore> {
  const db = new Database(path, { create: true, strict: true });
  try {
    db.exec(
      "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;",
    );
    db.exec("BEGIN IMMEDIATE");
    try {
      initializeSQLite(db);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    db.close();
  }
  const runtime = new Kysely<Schema>({
    dialect: new BunSqliteDialect({
      url: path,
      cacheStatement: true,
      onCreateConnection: async (c) => {
        await c.executeQuery(CompiledQuery.raw("PRAGMA foreign_keys=ON"));
        await c.executeQuery(CompiledQuery.raw("PRAGMA journal_mode=WAL"));
        await c.executeQuery(CompiledQuery.raw("PRAGMA busy_timeout=5000"));
      },
    }),
  });
  try {
    await runtime.executeQuery(CompiledQuery.raw("SELECT 1"));
    return new SqlStore(runtime, "sqlite");
  } catch (error) {
    await runtime.destroy();
    throw error;
  }
}

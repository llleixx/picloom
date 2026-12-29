import { Database, type SQLQueryBindings } from "bun:sqlite";
import { backupSchema } from "../backup-schema";
import { initializeSQLite } from "../sqlite/migrations";
import { postgresClient } from "./store";

const batchSize = 256;

// One snapshot across all tables. Keep the cursor inside its transaction so
// even a transaction pool can serve subsequent FETCH calls on the same backend.
export async function exportPostgres(url: string, path: string) {
  using db = new Database(path, { create: true, safeIntegers: true });
  db.exec("PRAGMA foreign_keys=ON; BEGIN");
  initializeSQLite(db);
  const client = postgresClient(url);
  try {
    await client.begin(
      "ISOLATION LEVEL REPEATABLE READ READ ONLY",
      async (tx) => {
        for (const { table, columns } of backupSchema()) {
          const names = columns.join(",");
          const insert = db.query(
            `INSERT INTO ${table} (${names}) VALUES (${columns.map(() => "?").join(",")})`,
          );
          await tx.unsafe(
            `DECLARE snapshot_rows NO SCROLL CURSOR FOR SELECT ${names} FROM ${table}`,
          );
          for (;;) {
            const rows = await tx
              .unsafe<SQLQueryBindings[][]>(
                `FETCH FORWARD ${batchSize} FROM snapshot_rows`,
              )
              .values();
            for (const row of rows) insert.run(...row);
            if (rows.length < batchSize) break;
          }
          await tx.unsafe("CLOSE snapshot_rows");
        }
      },
    );
    db.exec("COMMIT");
  } finally {
    await client.close();
  }
}

// Use a single non-retrying transaction. Publish the files after all inserts
// succeed, but before COMMIT so a failed directory swap aborts the import.
export async function restorePostgres(
  url: string,
  path: string,
  publish: () => Promise<void>,
) {
  using db = new Database(path, { readonly: true, safeIntegers: true });
  const schema = backupSchema();
  const client = postgresClient(url);
  try {
    await client.begin(async (tx) => {
      for (const { table } of schema.toReversed())
        await tx.unsafe(`DELETE FROM ${table}`);
      for (const { table, columns } of schema) {
        const names = columns.join(",");
        const rows = db.query<Record<string, SQLQueryBindings>, []>(
          `SELECT ${names} FROM ${table}`,
        );
        const batch: Record<string, SQLQueryBindings>[] = [];
        async function flush() {
          await tx`INSERT INTO ${tx(table)} ${tx(batch, ...columns)}`;
          batch.length = 0;
        }
        for (const row of rows.iterate()) {
          batch.push(row);
          if (batch.length === batchSize) await flush();
        }
        if (batch.length) await flush();
      }
      await publish();
    });
  } finally {
    // A pool cleanup error after a successful COMMIT must not undo the file swap.
    await client
      .close()
      .catch(() =>
        console.error(JSON.stringify({ event: "backup_pool_close_failed" })),
      );
  }
}

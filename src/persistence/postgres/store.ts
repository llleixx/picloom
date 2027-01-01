import snapshotsPath from "./004_processing_snapshots.sql" with { type: "file" };
import processingPath from "./003_manual_processing.sql" with { type: "file" };
import initialSchemaPath from "./001_initial.sql" with { type: "file" };
import scopesPath from "./002_api_token_scopes.sql" with { type: "file" };
import { pendingMigrations } from "../migrations";
import { SQL, type ReservedSQL } from "bun";
import {
  Kysely,
  CompiledQuery,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type DatabaseConnection,
  type Driver,
  type QueryResult,
  type TransactionSettings,
} from "kysely";
import { AppError } from "../../core/errors";
import { SqlStore } from "../store";
import type { Schema } from "../repositories";
import { integer } from "../values";

interface RawResult extends Array<Record<string, unknown>> {
  command?: string;
  count?: number;
  affectedRows?: number;
  columns?: ReadonlyArray<{ name: string; type: number }>;
}

function normalizeError(error: unknown): never {
  if (
    error &&
    typeof error === "object" &&
    "errno" in error &&
    typeof (error as { errno?: unknown }).errno === "string"
  ) {
    const pgError = error as { code?: string; errno: string };
    if (!/^[0-9A-Z]{5}$/.test(String(pgError.code ?? ""))) {
      pgError.code = pgError.errno;
    }
  }
  throw error;
}

function normalizeRows<R>(res: RawResult): R[] {
  const len = res.length;
  if (!len) return [];
  const rows = res.slice();
  const cols = res.columns;
  if (Array.isArray(cols)) {
    const int8Names: string[] = [];
    for (let i = 0; i < cols.length; i++) {
      const col = cols[i];
      if (col && col.type === 20) int8Names.push(col.name);
    }
    if (!int8Names.length) return rows as R[];
    for (let r = 0; r < len; r++) {
      const row = rows[r]!;
      for (let c = 0; c < int8Names.length; c++) {
        const name = int8Names[c]!;
        const value = row[name];
        if (value !== null && value !== undefined) row[name] = integer(value);
      }
    }
    return rows as R[];
  }
  for (let r = 0; r < len; r++) {
    const row = rows[r]!;
    for (const key in row) {
      if (typeof row[key] === "bigint") row[key] = integer(row[key]);
    }
  }
  return rows as R[];
}

class BunPostgresConnection implements DatabaseConnection {
  constructor(readonly reserved: ReservedSQL) {}

  async executeQuery<R>(compiledQuery: CompiledQuery): Promise<QueryResult<R>> {
    try {
      const params = compiledQuery.parameters;
      const res = (
        params.length > 0
          ? await this.reserved.unsafe(compiledQuery.sql, params as unknown[])
          : await this.reserved.unsafe(compiledQuery.sql)
      ) as RawResult;
      const command = res?.command;
      if (command === "COMMIT" || command === "ROLLBACK") {
        return { rows: [] };
      }
      const rows = Array.isArray(res) ? normalizeRows<R>(res) : [];
      const affected = res?.count ?? res?.affectedRows;
      return {
        ...(affected !== undefined &&
        (command === "INSERT" ||
          command === "UPDATE" ||
          command === "DELETE" ||
          command === "MERGE")
          ? { numAffectedRows: BigInt(affected) }
          : {}),
        rows,
      };
    } catch (error) {
      normalizeError(error);
    }
  }

  async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
    throw new Error("Streaming query is not supported");
  }
}

class BunPostgresDriver implements Driver {
  constructor(
    private readonly client: SQL,
    private readonly onDestroy: () => void,
  ) {}

  async init(): Promise<void> {}

  async acquireConnection(): Promise<DatabaseConnection> {
    try {
      return new BunPostgresConnection(await this.client.reserve());
    } catch (error) {
      normalizeError(error);
    }
  }

  async beginTransaction(
    connection: DatabaseConnection,
    settings: TransactionSettings,
  ): Promise<void> {
    const stmt = settings.isolationLevel
      ? `START TRANSACTION ISOLATION LEVEL ${settings.isolationLevel}`
      : "BEGIN";
    await connection.executeQuery(CompiledQuery.raw(stmt));
  }

  async commitTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw("COMMIT"));
  }

  async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    await connection.executeQuery(CompiledQuery.raw("ROLLBACK"));
  }

  async releaseConnection(connection: DatabaseConnection): Promise<void> {
    await (connection as BunPostgresConnection).reserved.release();
  }

  async destroy(): Promise<void> {
    this.onDestroy();
    await this.client.close();
  }
}

export function postgresClient(
  connectionString: string,
  onclose?: (err: Error | null) => void,
) {
  const parsed = new URL(connectionString);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  return new SQL(connectionString, {
    adapter: "postgres",
    ...(dbName ? { database: dbName } : {}),
    ...(!parsed.searchParams.has("max") ? { max: 10 } : {}),
    ...(!parsed.searchParams.has("connect_timeout")
      ? { connectionTimeout: 10 }
      : {}),
    bigint: true,
    onclose,
  });
}

export async function openPostgres(
  connectionString: string,
): Promise<SqlStore> {
  let active = false;
  let closing = false;
  const client = postgresClient(connectionString, (err) => {
    if (
      !active ||
      closing ||
      !err ||
      ("code" in err &&
        (err.code === "ERR_POSTGRES_IDLE_TIMEOUT" ||
          err.code === "ERR_POSTGRES_LIFETIME_TIMEOUT"))
    )
      return;
    console.error(
      JSON.stringify({
        event: "database_connection_error",
        database: "postgres",
      }),
    );
  });
  try {
    const conn = await client.reserve();
    try {
      await conn.unsafe("BEGIN");
      await conn.unsafe(
        "CREATE TABLE IF NOT EXISTS schema_info(id BIGINT PRIMARY KEY CHECK(id=1),checksum TEXT NOT NULL)",
      );
      await conn.unsafe("LOCK TABLE schema_info IN EXCLUSIVE MODE");
      const rows = (await conn.unsafe(
        "SELECT checksum FROM schema_info WHERE id=1",
      )) as Array<{ checksum: string }>;
      for (const step of pendingMigrations(
        [initialSchemaPath, scopesPath, processingPath, snapshotsPath],
        rows[0]?.checksum,
      )) {
        await conn.unsafe(step.sql);
        await conn.unsafe(
          "INSERT INTO schema_info(id,checksum) VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET checksum=excluded.checksum",
          [step.checksum],
        );
      }
      await conn.unsafe("COMMIT");
    } catch (error) {
      await conn.unsafe("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      await conn.release();
    }
    const db = new Kysely<Schema>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () =>
          new BunPostgresDriver(client, () => {
            closing = true;
          }),
        createIntrospector: (kysely) => new PostgresIntrospector(kysely),
        createQueryCompiler: () => new PostgresQueryCompiler(),
      },
    });
    await db.executeQuery(CompiledQuery.raw("SELECT 1"));
    active = true;
    return new SqlStore(db, "postgres");
  } catch (error) {
    closing = true;
    await client.close().catch(() => {});
    if (error instanceof AppError) throw error;
    normalizeError(error);
  }
}

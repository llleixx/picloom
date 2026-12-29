import { SQL } from "bun";
import { test, expect } from "bun:test";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { backupSchema } from "../src/persistence/backup-schema";
import { openPostgres } from "../src/persistence/postgres/store";
import { persistenceContract } from "./persistence.contract";
import { fixture } from "./helpers";
import { startRuntime } from "../src/runtime";
import { entity } from "../src/persistence/port";
const connectionString = process.env.TEST_POSTGRES_URL;
import { isolatedPostgres } from "./postgres-fixture";
const isolated = () => isolatedPostgres(connectionString!);
if (process.env.REQUIRE_POSTGRES_TEST === "1" && !connectionString)
  throw new Error("TEST_POSTGRES_URL is required for test:postgres");
if (connectionString) {
  test("PostgreSQL immediate close and schema mismatch release their pools", async () => {
    const scope = await isolated();
    const parsed = new URL(connectionString);
    const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
    const monitor = new SQL(connectionString, {
      adapter: "postgres",
      ...(dbName ? { database: dbName } : {}),
      max: 1,
    });
    const url = new URL(scope.url);
    const name = "lifecycle-" + crypto.randomUUID();
    url.searchParams.set("application_name", name);
    try {
      const waitReleased = async () => {
        for (let i = 0; ; i++) {
          const rows = (await monitor.unsafe(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name=$1",
            [name],
          )) as Array<{ n: number }>;
          if (rows[0]!.n === 0 || i >= 50) return rows[0]!.n;
          await Bun.sleep(20);
        }
      };
      const db = await openPostgres(url.toString());
      await db.close();
      expect(await waitReleased()).toBe(0);
      const setup = new SQL(scope.url, {
        adapter: "postgres",
        ...(dbName ? { database: dbName } : {}),
        max: 1,
      });
      try {
        await setup.unsafe("UPDATE schema_info SET checksum='invalid'");
      } finally {
        await setup.close();
      }
      await expect(openPostgres(url.toString())).rejects.toThrow(
        "Database schema does not match",
      );
      expect(await waitReleased()).toBe(0);
    } finally {
      await monitor.close();
      await scope.close();
    }
  });

  test("PostgreSQL honors prepare=false URL parameter and isolates database name from PGDATABASE", async () => {
    const scope = await isolated();
    const url = new URL(scope.url);
    url.searchParams.set("prepare", "false");
    const prevPgDb = process.env.PGDATABASE;
    process.env.PGDATABASE = "nonexistent_override_db";
    let db: Awaited<ReturnType<typeof openPostgres>> | undefined;
    try {
      db = await openPostgres(url.toString());
      const user = {
        ...entity(),
        username: "unprepared",
        password_hash: "hash",
        role: "member" as const,
        status: "active" as const,
        max_upload_bytes: null,
        daily_upload_limit: null,
        auth_version: 1,
      };
      await db.transaction((r) => r.insertUser(user));
      expect((await db.read((r) => r.user(user.id)))?.username).toBe(
        "unprepared",
      );
      expect(await db.read((r) => r.userCount())).toBe(1);
    } finally {
      if (prevPgDb === undefined) delete process.env.PGDATABASE;
      else process.env.PGDATABASE = prevPgDb;
      await db?.close();
      await scope.close();
    }
  });

  persistenceContract("PostgreSQL adapter contract", async () => {
    const scope = await isolated();
    try {
      const db = await openPostgres(scope.url);
      return {
        db,
        async close() {
          await db.close();
          await scope.close();
        },
      };
    } catch (e) {
      await scope.close();
      throw e;
    }
  });
  test("PostgreSQL HTTP login, upload, processing, restart and delete", async () => {
    const scope = await isolated();
    const f = await fixture({}, scope.url);
    try {
      const uploaded = await f.upload();
      expect(uploaded.status).toBe(201);
      const file = await uploaded.json();
      const path = new URL(file.url).pathname;
      const original = await f.request(path);
      expect(original.status).toBe(200);
      expect((await original.arrayBuffer()).byteLength).toBeGreaterThan(0);
      const transformed = await f.request(path + "?w=10");
      expect(transformed.status).toBe(200);
      await transformed.arrayBuffer();
      await f.restart();
      expect((await f.request("/api/auth/session")).status).toBe(200);
      const list = await f.request("/api/files?status=ready");
      expect(list.headers.get("x-total-count")).toBe("1");
      expect((await list.json())[0].id).toBe(file.id);
      expect((await f.request("/api/files/" + file.id, "DELETE")).status).toBe(
        202,
      );
      await f.app.files.sweep();
      expect(await f.app.db.read((r) => r.file(file.id))).toBeNull();
      expect((await f.request(path)).status).toBe(404);
    } finally {
      await f.close();
      await scope.close();
    }
  }, 30000);
  test("PostgreSQL read scopes retain a snapshot and versions reject concurrent writes", async () => {
    const scope = await isolated(),
      db = await openPostgres(scope.url);
    try {
      const user = {
        ...entity(),
        username: "snapshot",
        password_hash: "hash",
        role: "member" as const,
        status: "active" as const,
        max_upload_bytes: null,
        daily_upload_limit: null,
        auth_version: 1,
      };
      await db.transaction((r) => r.insertUser(user));
      await db.read(async (r) => {
        expect(await r.userCount()).toBe(1);
        await db.transaction((w) =>
          w.insertUser({ ...user, ...entity(), username: "second" }),
        );
        expect(await r.userCount()).toBe(1);
      });
      const outcomes = await Promise.allSettled([
        db.transaction((r) => r.changePassword(user.id, 1, "one")),
        db.transaction((r) => r.changePassword(user.id, 1, "two")),
      ]);
      expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(outcomes.filter((r) => r.status === "rejected")).toHaveLength(1);
    } finally {
      await db.close();
      await scope.close();
    }
  });
  test("PostgreSQL serialization retries database work without losing concurrent increments", async () => {
    const scope = await isolated(),
      db = await openPostgres(scope.url);
    try {
      const user = {
        ...entity(),
        username: "counter",
        password_hash: "hash",
        role: "member" as const,
        status: "active" as const,
        max_upload_bytes: null,
        daily_upload_limit: null,
        auth_version: 1,
      };
      await db.transaction((r) => r.insertUser(user));
      let entered = 0,
        release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const increment = () => {
        let first = true;
        return db.transaction(async (r) => {
          const current = (await r.user(user.id))!;
          if (first) {
            first = false;
            if (++entered === 2) release();
            await gate;
          }
          await r.changePassword(user.id, current.auth_version, "changed");
        });
      };
      await Promise.all([increment(), increment()]);
      expect((await db.read((r) => r.user(user.id)))?.auth_version).toBe(3);
    } finally {
      await db.close();
      await scope.close();
    }
  });
  test("PostgreSQL backup batches data, preserves unrelated tables and rolls back files on COMMIT failure", async () => {
    const scope = await isolated(),
      parent = await mkdtemp(join(tmpdir(), "star-pg-runtime-")),
      root = join(parent, "app");
    const url = new URL(scope.url);
    url.searchParams.set("prepare", "false");
    const sql = new SQL(url.toString(), { adapter: "postgres", max: 1 });
    const runtime = await startRuntime(
      {
        root,
        databaseUrl: url.toString(),
        encryptionKey: "ab".repeat(32),
        origin: "http://localhost",
        secureCookie: false,
      },
      { initialPassword: "test-password-123", sweep: false },
    );
    try {
      const login = await runtime.fetch(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            username: "admin",
            password: "test-password-123",
          }),
        }),
      );
      const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
      await login.arrayBuffer();
      const session = await (
        await runtime.fetch(
          new Request("http://localhost/api/auth/session", {
            headers: { cookie },
          }),
        )
      ).json();
      const headers = { cookie, "x-csrf-token": session.csrfToken };
      const status = await (
        await runtime.fetch(
          new Request("http://localhost/api/system/status", { headers }),
        )
      ).json();
      expect(status.database).toBe("postgres");
      const columns =
        await sql`SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name <> 'schema_info'`;
      expect(
        columns
          .map(
            (r: { table_name: string; column_name: string }) =>
              r.table_name + "." + r.column_name,
          )
          .sort(),
      ).toEqual(
        backupSchema()
          .flatMap(({ table, columns }) => columns.map((c) => table + "." + c))
          .sort(),
      );
      await sql`INSERT INTO tags (id, owner_id, name, name_key, created_at, updated_at)
         SELECT i::text, users.id, '标签'||i, 'tag'||i, 1, 9007199254740991
         FROM users CROSS JOIN generate_series(1,513) i WHERE role='owner'`;
      const request = (path: string) =>
        runtime.fetch(
          new Request("http://localhost/api/system/backups" + path, {
            method: "POST",
            headers: { ...headers, "x-confirm-restore": "restore" },
          }),
        );
      const backup = await request("");
      expect(backup.status).toBe(201);
      const restorePath = "/" + (await backup.json()).id + "/restore";
      await sql`DELETE FROM tags`;
      await sql`INSERT INTO users (id,created_at,updated_at,username,password_hash,role,status,auth_version)
        VALUES ('later',1,1,'later','hash','member','active',1)`;
      const marker = join(root, "after-backup");
      await writeFile(marker, "current");
      async function expectRollback() {
        const failed = await request(restorePath);
        expect(failed.status).toBe(500);
        await failed.arrayBuffer();
        expect(await readFile(marker, "utf8")).toBe("current");
        expect(await runtime.app.db.read((r) => r.userCount())).toBe(2);
        expect(await sql`SELECT id FROM tags`).toHaveLength(0);
      }
      // Fail during import, after earlier tables have already been replaced.
      await sql`ALTER TABLE tags ADD CONSTRAINT reject_tag CHECK(id <> '500')`;
      await expectRollback();
      await sql`ALTER TABLE tags DROP CONSTRAINT reject_tag`;
      // The deferred reference fails only after the replacement directory is live.
      await sql`CREATE TABLE unrelated (user_id text REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED)`;
      await sql`INSERT INTO unrelated VALUES ('later')`;
      await expectRollback();
      await sql`UPDATE unrelated SET user_id=NULL`;
      const restored = await request(restorePath);
      expect(restored.status).toBe(200);
      await restored.arrayBuffer();
      expect(await Bun.file(marker).exists()).toBe(false);
      expect(await sql`SELECT * FROM unrelated`).toHaveLength(1);
      expect(
        await sql`SELECT id FROM tags WHERE updated_at=9007199254740991 AND name='标签'||id`,
      ).toHaveLength(513);
      expect(await runtime.app.db.read((r) => r.userCount())).toBe(1);
    } finally {
      await sql.close();
      await runtime.close();
      await rm(parent, { recursive: true, force: true });
      await scope.close();
    }
  }, 30000);
} else test.skip("PostgreSQL integration (set TEST_POSTGRES_URL)", () => {});

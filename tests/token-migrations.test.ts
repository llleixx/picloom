import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { SQL } from "bun";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Backups } from "../src/infra/backup";
import { prepareRestoredDatabase } from "../src/persistence/sqlite/backup";
import { openSQLite } from "../src/persistence/sqlite/store";
import { openPostgres } from "../src/persistence/postgres/store";
import { isolatedPostgres } from "./postgres-fixture";

// Pin the published checksums independently of the migration code.
const initial = {
  sqlite: "b271f07361f8b96fac6dcbb7cc356dfda0a1b23abe006fc1dcf4f058f72caf6b",
  postgres: "e58eebe7d6ae8a14ee31096d53cab7f0f8923c7615da0eed7adf575de574634d",
};
async function legacyDatabase(dialect: keyof typeof initial) {
  const sql = await Bun.file(
    join(import.meta.dir, "../src/persistence", dialect, "001_initial.sql"),
  ).text();
  return `CREATE TABLE schema_info(id BIGINT PRIMARY KEY CHECK(id=1), checksum TEXT NOT NULL);
    INSERT INTO schema_info VALUES(1,'${initial[dialect]}');
    ${sql}
    INSERT INTO users(id,created_at,updated_at,username,password_hash,role,status,auth_version)
      VALUES('u',1,1,'owner','hash','owner','active',1);
    INSERT INTO api_tokens(id,created_at,updated_at,user_id,token_hash,name,token_hint,allowed_profile_ids)
      VALUES('t',1,1,'u','hash','legacy','hint','["profile"]');`;
}
const invalid = ["null", "[]", "{}", "1", "bad JSON"];

for (const restore of [false, true]) {
  test(`SQLite 001 ${restore ? "restore" : "startup"} upgrades once and rejects unknown checksums`, async () => {
    const root = await mkdtemp(join(tmpdir(), "token-migration-"));
    const data = join(root, "data");
    const path = join(data, "database.sqlite");
    const prepare = () =>
      prepareRestoredDatabase(path, {}, "ab".repeat(32), "cd".repeat(32));
    try {
      await mkdir(data);
      const original = new Database(path);
      original.exec(await legacyDatabase("sqlite"));
      original.close();
      if (restore) {
        for (const dir of [
          "plugins",
          "temp",
          "uploads",
          "themes",
          "service.lock",
        ])
          await mkdir(join(data, dir));
        await writeFile(join(data, "site-settings.json"), "{}");
        const backups = new Backups(data);
        const archive = await backups.create({
          root: data,
          encryptionKey: "ab".repeat(32),
          localSources: [],
        });
        await backups.restore(archive.id, "cd".repeat(32));
      } else await (await openSQLite(path)).close();
      const migrated = new Database(path);
      try {
        expect(
          migrated.query("SELECT scopes FROM api_tokens").values(),
        ).toEqual([['["files:upload"]']]);
        expect(
          migrated.query("SELECT checksum FROM schema_info").values(),
        ).not.toEqual([[initial.sqlite]]);
        for (const scopes of invalid)
          expect(() =>
            migrated.query("UPDATE api_tokens SET scopes=?").run(scopes),
          ).toThrow();
        migrated.exec(`UPDATE api_tokens SET scopes='["files:read"]'`);
      } finally {
        migrated.close();
      }
      if (restore) prepare();
      const db = await openSQLite(path);
      try {
        expect(await db.read((r) => r.tokenById("t"))).toMatchObject({
          scopes: ["files:read"],
          allowed_profile_ids: ["profile"],
        });
      } finally {
        await db.close();
      }
      const tampered = new Database(path);
      tampered.exec("UPDATE schema_info SET checksum='unknown'");
      tampered.close();
      await expect(openSQLite(path)).rejects.toMatchObject({
        code: "SCHEMA_MISMATCH",
        status: 500,
      });
      expect(prepare).toThrow(
        expect.objectContaining({ code: "BACKUP_INVALID" }),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

const url = process.env.TEST_POSTGRES_URL;
if (url)
  test("PostgreSQL upgrades 001 tokens and enforces a non-empty JSON array", async () => {
    const scope = await isolatedPostgres(url);
    const setup = new SQL(scope.url, { adapter: "postgres", max: 1 });
    try {
      await setup.unsafe(await legacyDatabase("postgres"));
      const db = await openPostgres(scope.url);
      try {
        expect(await db.read((r) => r.tokenById("t"))).toMatchObject({
          scopes: ["files:upload"],
          allowed_profile_ids: ["profile"],
        });
        for (const scopes of invalid)
          await expect(
            setup.unsafe("UPDATE api_tokens SET scopes=$1", [scopes]),
          ).rejects.toThrow();
      } finally {
        await db.close();
      }
      await (await openPostgres(scope.url)).close();
    } finally {
      await setup.close();
      await scope.close();
    }
  });

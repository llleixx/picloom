import { SQL } from "bun";
// Every test owns a new schema; never clear the caller's public schema.
export async function isolatedPostgres(connectionString: string) {
  const parsed = new URL(connectionString);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  const client = new SQL(connectionString, {
    adapter: "postgres",
    ...(dbName ? { database: dbName } : {}),
    max: 1,
  });
  const schema = "star_test_" + crypto.randomUUID().replaceAll("-", "");
  await client.unsafe(`CREATE SCHEMA "${schema}"`);
  const url = new URL(connectionString);
  url.searchParams.set(
    "options",
    (url.searchParams.get("options") ?? "") + ` -c search_path=${schema}`,
  );
  return {
    url: url.toString(),
    async close() {
      await client.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
      await client.close();
    },
  };
}

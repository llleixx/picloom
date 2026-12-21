import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { AppError } from "../core/errors";

// schema_info stores one checksum for the entire applied prefix, including 001.
export function pendingMigrations(paths: string[], checksum?: string) {
  let prefix = "";
  const steps = paths.map((path) => {
    const sql = readFileSync(path, "utf8");
    prefix += sql;
    return { sql, checksum: createHash("sha256").update(prefix).digest("hex") };
  });
  if (checksum === undefined) return steps;
  const index = steps.findIndex((step) => step.checksum === checksum);
  if (index < 0)
    throw new AppError(
      "SCHEMA_MISMATCH",
      "Database schema does not match",
      500,
    );
  return steps.slice(index + 1);
}

import type { Instance, Repositories } from "../persistence/port";
import { AppError, requireValue } from "./errors";

export async function storageHasCapacity(
  r: Repositories,
  source: Instance,
  bytes: number,
) {
  const limit = source.max_storage_bytes;
  return (
    limit == null || (await r.storageUsedBytes(source.id)) <= limit - bytes
  );
}

export async function checkStorageCapacity(
  r: Repositories,
  id: string,
  bytes: number,
) {
  if (!(await storageHasCapacity(r, requireValue(await r.instance(id)), bytes)))
    throw new AppError(
      "STORAGE_CAPACITY_EXCEEDED",
      "Storage source capacity exceeded",
      409,
    );
}

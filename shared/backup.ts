import type { Static } from "@sinclair/typebox";
import type { backup } from "./contracts/administration-schemas";

export type BackupView = Static<typeof backup>;

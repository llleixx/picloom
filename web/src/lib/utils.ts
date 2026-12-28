import { formatFileSize } from "../../../shared/file-size";
import { t, formatDate, locale } from "./i18n";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { PublicPrefixIssue } from "../../../shared/web-routes";
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
export function publicPrefixMessage(issue: PublicPrefixIssue | null) {
  if (!issue) return "";
  if (issue === "root") return t("errors.prefixRoot");
  if (issue === "reserved") return t("errors.prefixReserved");
  return t("errors.prefixFormat");
}
export function size(n: number | null | undefined) {
  if (n == null) return t("ui.unknown");
  return formatFileSize(n, locale.value);
}
export const date = (n: number | null | undefined) =>
  n == null ? t("ui.unknown") : formatDate(n);
export const statuses = {
  get ready() {
    return t("ui.ready");
  },
  get blocked() {
    return t("images.blocked");
  },
  get preparing() {
    return t("ui.processing2");
  },
  get failed() {
    return t("ui.uploadFailed");
  },
  get deleting() {
    return t("ui.deleting");
  },
  get delete_failed() {
    return t("ui.deleteFailed");
  },
  get deleted() {
    return t("removal.removed");
  },
};

export function fileStatus(file: import("../../../shared/api").FileView) {
  return file.status === "delete_failed"
    ? t("ui.deleteFailed")
    : statuses[file.status];
}

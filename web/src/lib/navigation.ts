import { adminPages, ownerPages } from "../../../shared/web-routes";
import {
  CloudUpload,
  Folder,
  Tag,
  Image,
  KeyRound,
  UserRound,
  HardDrive,
  Palette,
  Puzzle,
  Layers3,
  SlidersHorizontal,
  Workflow,
  Settings,
  Activity,
  History,
  Settings2,
} from "lucide-vue-next";
import type { MessageKey } from "./i18n";
export const navigationGroups = [
  { id: "library", label: "ui.library" },
  { id: "configuration", label: "ui.configuration" },
  { id: "administration", label: "ui.administration" },
] as const;
type Group = (typeof navigationGroups)[number]["id"];
const page = (
  path: string,
  title: MessageKey,
  icon: typeof Image,
  group?: Group,
) => ({
  path,
  title,
  icon,
  group,
  adminOnly: adminPages.includes(path),
  ownerOnly: ownerPages.includes(path),
});
export const navigation = [
  page("/", "home.upload", CloudUpload),
  page("/app/images", "ui.images", Image, "library"),
  page("/app/collections", "organization.collections", Folder, "library"),
  page("/app/tags", "organization.tags", Tag, "library"),
  page("/app/processing-runs", "manual.history", History, "library"),
  page("/app/tokens", "ui.apiTokens", KeyRound, "library"),
  page("/app/config/sources", "ui.storageSources", HardDrive, "configuration"),
  page("/app/config/groups", "ui.storageGroups", Layers3, "configuration"),
  page(
    "/app/config/profiles",
    "ui.uploadProfiles",
    SlidersHorizontal,
    "configuration",
  ),
  page("/app/config/pipelines", "pipelines.title", Workflow, "configuration"),
  page(
    "/app/config/processing-presets",
    "manual.presets",
    Settings2,
    "configuration",
  ),
  page("/app/themes", "themes.title", Palette, "configuration"),
  page("/app/plugins", "ui.plugins", Puzzle, "configuration"),
  page("/app/users", "users.title", UserRound, "administration"),
  page("/app/settings", "settings.title", Settings, "administration"),
  page("/app/system", "system.title", Activity, "administration"),
  page("/app/account", "ui.account", UserRound),
];

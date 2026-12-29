import {
  initialConfig,
  themeAssetUrl,
  type ThemeView,
} from "../../shared/config";
import { defaultThemeManifest } from "../../shared/default-theme";
import defaultTheme from "../../themes/default/src/index";
import defaultStyles from "../../themes/default/src/style.css?url";
import { createThemeRuntime } from "./themes/context";
import type { Page, ThemeModule } from "@picloom/theme-sdk";
import { api, ApiError, errorText, session } from "./lib/api";
import { t } from "./lib/i18n";

const builtinDefaultView: ThemeView = {
  manifest: defaultThemeManifest,
  config: initialConfig(defaultThemeManifest.configSchema),
  baseUrl: "/assets/themes/builtin.default/1.0.0/",
  source: "builtin",
};

const root = document.getElementById("app")!;
let generation = 0;
let dispose: (() => void) | undefined;
const initialQuery = new URLSearchParams(location.search);
const previewId = initialQuery.get("previewId"),
  previewVersion = initialQuery.get("previewVersion");

function currentThemeQuery() {
  return new URLSearchParams(location.search).get("theme")?.trim() || "";
}

function navigate(path: string) {
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin) return;
  if (!["/", "/login"].includes(url.pathname)) {
    location.assign(url.href);
    return;
  }
  const activeQueryTheme = currentThemeQuery();
  if (activeQueryTheme && !url.searchParams.has("theme")) {
    url.searchParams.set("theme", activeQueryTheme);
  }
  if (previewId && previewVersion) {
    url.searchParams.set("previewId", previewId);
    url.searchParams.set("previewVersion", previewVersion);
  }
  history.pushState(null, "", url);
  void render();
}

const runtime = createThemeRuntime(
  navigate,
  Boolean(previewId && previewVersion),
);
window.addEventListener("popstate", () => {
  void render();
});

function banner(text: string) {
  const bar = document.createElement("div");
  bar.role = "status";
  bar.style.cssText =
    "padding:12px;background:#fff3cd;color:#332701;font:14px system-ui;border-bottom:1px solid #d5bf7c";
  bar.textContent = text;
  root.prepend(bar);
}

function resolveThemeModule(loaded: unknown): ThemeModule {
  if (
    loaded &&
    typeof loaded === "object" &&
    "default" in loaded &&
    loaded.default &&
    typeof (loaded.default as ThemeModule).mount === "function"
  ) {
    return loaded.default as ThemeModule;
  }
  return loaded as ThemeModule;
}

async function render() {
  const current = ++generation;
  dispose?.();
  dispose = undefined;
  root.replaceChildren();
  const page: Page = location.pathname === "/login" ? "login" : "home";
  runtime.setPage(page);
  const requestedTheme = currentThemeQuery();
  const forceDefault = requestedTheme === "default";
  // A protected preview must not block sign-in or guest access after expiry.
  const preview = !!previewId && !!previewVersion && !!session.value;
  let view: ThemeView = builtinDefaultView;
  let warning = "";
  if (!forceDefault) {
    try {
      view = await api<ThemeView>(
        preview
          ? `/api/themes/${encodeURIComponent(previewId)}/versions/${encodeURIComponent(previewVersion)}/preview`
          : requestedTheme
            ? `/api/theme?theme=${encodeURIComponent(requestedTheme)}`
            : "/api/theme",
        {},
        preview,
      );
    } catch (e) {
      warning =
        errorText(e) +
        (e instanceof ApiError && e.fields.length
          ? " · " + e.fields.map((field) => field.path).join(", ")
          : "");
    }
  }
  if (current !== generation) return;
  if (preview && warning) {
    root.textContent = warning;
    root.setAttribute("role", "alert");
    return;
  }
  root.removeAttribute("role");
  if (preview) banner(t("themes.previewWarning"));

  async function mount(selected: ThemeView) {
    if (selected.manifest.apiVersion !== 1)
      throw new Error(t("themes.incompatible"));
    const isBuiltin =
      selected.source === "builtin" &&
      selected.manifest.id === "builtin.default";
    const entry = selected.manifest.pages[page];
    const effective = entry ? selected : builtinDefaultView;
    const useBuiltin = isBuiltin || !entry;
    const styles = useBuiltin
      ? [defaultStyles]
      : [...(effective.manifest.styles ?? []), ...(entry!.styles ?? [])].map(
          (p) => themeAssetUrl(effective.baseUrl, p),
        );
    const links: HTMLLinkElement[] = [];
    const container = document.createElement("div");
    root.append(container);
    const scope = runtime.context(effective);
    let instance: { dispose(): void } | undefined,
      cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      try {
        instance?.dispose();
      } catch {
        /* A broken theme must not block recovery. */
      }
      scope.dispose();
      for (const link of links) link.remove();
      container.remove();
    };
    dispose = cleanup;
    try {
      await Promise.all(
        styles.map(
          (href) =>
            new Promise<void>((resolve, reject) => {
              const link = document.createElement("link");
              links.push(link);
              link.rel = "stylesheet";
              link.href = href;
              const timeout = setTimeout(
                () => reject(new Error(t("themes.loadFailed"))),
                15000,
              );
              link.onload = () => {
                clearTimeout(timeout);
                resolve();
              };
              link.onerror = () => {
                clearTimeout(timeout);
                reject(new Error(t("themes.loadFailed")));
              };
              document.head.append(link);
            }),
        ),
      );
      if (current !== generation) {
        cleanup();
        return;
      }
      const module: ThemeModule = useBuiltin
        ? defaultTheme
        : resolveThemeModule(
            await import(
              /* @vite-ignore */ themeAssetUrl(effective.baseUrl, entry!.entry)
            ),
          );
      if (current !== generation) {
        cleanup();
        return;
      }
      instance = await module.mount(container, scope.ctx);
      if (!instance || typeof instance.dispose !== "function")
        throw new Error(t("themes.loadFailed"));
      if (current !== generation || cleaned) {
        try {
          instance.dispose();
        } finally {
          cleanup();
        }
      }
    } catch (e) {
      cleanup();
      throw e;
    }
  }

  try {
    await mount(view);
  } catch {
    if (current !== generation) return;
    warning = t("themes.loadFailed");
    try {
      await mount(builtinDefaultView);
    } catch {
      root.textContent = t("themes.loadFailed");
    }
  }
  if (current === generation && warning)
    banner(t("themes.fallback") + " " + warning);
}

void runtime.refresh().then(() => {
  // An expired session may have already navigated to the login page.
  if (!generation) return render();
});

import {
  assetPath,
  formatMessage,
  resolveLocalizedValue,
  themeAssetUrl,
  type Json,
  type ThemeView,
} from "../../../shared/config";
import { appearance, darkMode, setAppearance } from "../lib/appearance";
import { reactive, watch, type WatchStopHandle } from "vue";
import type {
  Config,
  Page,
  Snapshot,
  ThemeContext,
  OrganizationItem,
} from "@picloom/theme-sdk";
import type {
  ClientSettings,
  UploadDefaults,
  UploadProfileView,
} from "../../../shared/api";
import {
  siteText,
  supportedLocales,
  languages,
  isLocale,
  type Locale,
} from "../../../shared/locales";
import {
  api,
  response,
  ApiError,
  clearPrivateQueries,
  clearSession,
  errorText,
  errorValue,
  messageText,
  type DisplayMessage,
  getSession,
  notice,
  notify,
  onUnauthorized,
  session,
  setUnauthorizedHandler,
} from "../lib/api";
import {
  availableLocales,
  configureLanguages,
  locale,
  setLocale,
  t,
} from "../lib/i18n";
import {
  uploads,
  enqueue,
  enqueueUrls,
  getUploadQueue,
  uploadActions,
  uploadLinks,
  isPendingUpload,
} from "../lib/uploads";
import {
  copyFormats,
  copyPreferences,
  type CopyFormat,
} from "../lib/link-formats";
import { safeReturn } from "../lib/safe-return";

export function createThemeRuntime(
  navigate: (path: string) => void,
  preview: boolean,
) {
  let previewLocale: Locale | null = null;
  const state = reactive({
    page: "home" as Page,
    settings: null as ClientSettings | null,
    profiles: [] as UploadProfileView[],
    selected: "",
    organization: { tagIds: [], collectionIds: [] } as {
      tagIds: string[];
      collectionIds: string[];
    },
    loading: true,
    error: "" as DisplayMessage,
    login: {
      busy: false,
      error: "" as DisplayMessage,
      expired: false,
      unavailable: false,
    },
  });
  watch(
    () => session.value?.user.id,
    () => {
      state.organization = { tagIds: [], collectionIds: [] };
    },
  );
  const organization = () =>
    session.value
      ? {
          tagIds: [...state.organization.tagIds],
          collectionIds: [...state.organization.collectionIds],
        }
      : undefined;
  const site = () => ({
    name: state.settings ? siteText(state.settings, locale.value, "name") : "",
    description: state.settings
      ? siteText(state.settings, locale.value, "description")
      : "",
    logoUrl: state.settings?.siteLogoUrl ?? "",
    faviconUrl: state.settings?.siteFaviconUrl ?? "",
  });
  watch(
    () => [locale.value, state.settings, state.page],
    () => {
      document.title = [
        state.page === "login" ? t("ui.signIn") : t("home.upload"),
        site().name,
      ]
        .filter(Boolean)
        .join(" · ");
      let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!icon) {
        icon = document.createElement("link");
        icon.rel = "icon";
        document.head.append(icon);
      }
      if (site().faviconUrl) icon.href = site().faviconUrl;
      else icon.remove();
      icon.onerror = () => icon?.remove();
    },
    { immediate: true },
  );
  const preferenceKey = () =>
    "uploadProfile:" + (session.value?.user.id ?? "guest");
  let refreshGeneration = 0;
  async function refresh() {
    const generation = ++refreshGeneration;
    state.loading = true;
    state.error = "";
    try {
      const settings = await api<ClientSettings>(
        "/api/client-settings",
        {},
        false,
      );
      if (generation !== refreshGeneration) return;
      state.settings = settings;
      syncLanguages();
      try {
        await getSession();
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e;
        if (onUnauthorized(e)) return;
      }
      if (generation !== refreshGeneration) return;
      const [profiles, defaults] = await Promise.allSettled([
        api<UploadProfileView[]>("/api/upload-profiles"),
        api<UploadDefaults>("/api/upload-defaults"),
      ]);
      if (generation !== refreshGeneration) return;
      if (profiles.status === "rejected") throw profiles.reason;
      state.profiles = profiles.value;
      if (defaults.status === "rejected")
        state.error = errorValue(defaults.reason);
      const remembered = localStorage.getItem(preferenceKey());
      state.selected = profiles.value.some(
        (p) => p.id === remembered && p.available,
      )
        ? remembered!
        : defaults.status === "fulfilled"
          ? defaults.value.defaultProfileId || ""
          : "";
    } catch (e) {
      if (generation === refreshGeneration) {
        state.profiles = [];
        state.selected = "";
        state.error = errorValue(e);
      }
    } finally {
      if (generation === refreshGeneration) state.loading = false;
    }
  }
  function syncLanguages() {
    const settings = state.settings;
    const defaults = settings?.defaultLocale ?? "en-US";
    const allowed =
      state.page === "home"
        ? (settings?.enabledLocales ?? supportedLocales)
        : supportedLocales;
    configureLanguages(
      allowed,
      isLocale(defaults) ? defaults : "en-US",
      previewLocale,
    );
  }
  function setPage(page: Page) {
    const returningHome = state.page === "login" && page === "home";
    state.page = page;
    state.login.error = "";
    const url = new URL(location.href);
    state.login.expired =
      page === "login" &&
      (state.login.expired || url.searchParams.has("expired"));
    if (page === "login" && url.searchParams.has("expired")) {
      url.searchParams.delete("expired");
      history.replaceState(history.state, "", url);
    }
    state.login.unavailable = url.searchParams.has("unavailable");
    syncLanguages();
    if (returningHome && !session.value) void refresh();
  }
  setUnauthorizedHandler(() => {
    ++refreshGeneration;
    state.loading = false;
    state.profiles = [];
    state.selected = "";
    if (location.pathname === "/login") {
      state.login.expired = true;
      return;
    }
    navigate(
      "/login?expired=1&return=" +
        encodeURIComponent(location.pathname + location.search),
    );
  });
  window.addEventListener("beforeunload", (e) => {
    if (uploads.some(isPendingUpload)) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  function createSnapshot(builtin: boolean): Snapshot {
    return {
      organization: organization() ?? { tagIds: [], collectionIds: [] },
      page: state.page,
      site: site(),
      user: session.value ? { name: session.value.user.username } : null,
      locale: locale.value,
      locales: [...availableLocales.value],
      languages: languages
        .filter((lang) => availableLocales.value.includes(lang.tag))
        .map((lang) => ({
          tag: lang.tag,
          name: lang.name,
          direction: lang.direction,
        })),
      defaultLocale: state.settings?.defaultLocale ?? "en-US",
      mode: appearance.value,
      dark: darkMode.value,
      profiles: state.profiles.map((p) => ({
        id: p.id,
        name: p.name,
        enabled: p.enabled,
        available: p.available,
        maxUploadBytes: p.maxUploadBytes,
        allowedMimeTypes: [...p.allowedMimeTypes],
        reason: p.reasonCode
          ? errorText(new ApiError(p.reasonCode, p.reason || ""))
          : p.reason,
      })),
      selectedProfileId: state.selected,
      uploads: getUploadQueue(builtin),
      loading: state.loading,
      error: messageText(state.error),
      login: { ...state.login, error: messageText(state.login.error) },
      copy: { ...copyPreferences, formats: [...copyFormats] },
      notice: notice.value,
    };
  }
  const profile = () => {
    const p = state.profiles.find(
      (p) => p.id === state.selected && p.available,
    );
    if (!p) notify({ key: "ui.selectAnAvailableUploadProfile" });
    return p;
  };
  function context(view: ThemeView) {
    syncLanguages();
    const stops = new Set<WatchStopHandle>();
    const config: Config = structuredClone(view.config ?? {});
    const builtin = view.source === "builtin";
    const snapshot = () => createSnapshot(builtin);
    const ctx: ThemeContext = {
      apiVersion: 1,
      config,
      getSnapshot: snapshot,
      subscribe(listener) {
        const stop = watch(snapshot, (value) => listener(value));
        stops.add(stop);
        listener(snapshot());
        return () => {
          stop();
          stops.delete(stop);
        };
      },
      asset(path) {
        if (!assetPath(path)) throw new Error("Invalid theme resource path");
        return new URL(themeAssetUrl(view.baseUrl, path), location.origin).href;
      },
      t(key, params = {}) {
        return formatMessage(view.manifest, locale.value, key, params);
      },
      localized(value) {
        return resolveLocalizedValue(value as Json | undefined, locale.value, [
          view.manifest.defaultLocale,
        ]);
      },
      setLocale(language) {
        if (!isLocale(language) || !availableLocales.value.includes(language))
          throw new Error("Language is not available on this page");
        if (preview) {
          previewLocale = language;
          syncLanguages();
        } else setLocale(language);
      },
      setMode: setAppearance,
      navigate(page) {
        navigate(
          page === "home"
            ? "/"
            : page === "login"
              ? "/login?return=/app/images"
              : "/app/images",
        );
      },
      selectProfile(id) {
        if (state.profiles.some((p) => p.id === id && p.available)) {
          state.selected = id;
          localStorage.setItem(preferenceKey(), id);
        }
      },
      refresh,
      organization: {
        async list(kind, query = {}) {
          if (!session.value) throw new ApiError("UNAUTHORIZED", "");
          const params = new URLSearchParams({
            q: query.q ?? "",
            limit: String(query.limit ?? 50),
            offset: String(query.offset ?? 0),
          });
          const res = await response(`/api/${kind}?${params}`);
          return {
            items: (await res.json()) as OrganizationItem[],
            total: Number(res.headers.get("X-Total-Count") ?? 0),
          };
        },
        async create(kind, name) {
          if (!session.value) throw new ApiError("UNAUTHORIZED", "");
          return api<OrganizationItem>(`/api/${kind}`, {
            method: "POST",
            body: JSON.stringify({ name }),
          });
        },
        select(selection) {
          if (!session.value) return;
          state.organization = {
            tagIds: [...selection.tagIds],
            collectionIds: [...selection.collectionIds],
          };
        },
      },
      uploads: {
        add(files) {
          const p = profile();
          if (p) enqueue(files, p, undefined, organization());
        },
        addUrls(urls) {
          const p = profile();
          if (!p) return;
          try {
            if (
              !urls.every((u) =>
                ["http:", "https:"].includes(new URL(u).protocol),
              )
            )
              throw new Error();
            enqueueUrls(urls, p, organization());
          } catch {
            notify({ key: "ui.invalidParametersOrProcessingLimitExceeded" });
          }
        },
        ...uploadActions,
      },
      links: {
        ...uploadLinks,
        // Third-party themes may bind the SDK's zero-argument method directly
        // as a click listener. Only the built-in queue passes a batch ID.
        copyAll: builtin ? uploadLinks.copyAll : () => uploadLinks.copyAll(),
        setPreferences(format, auto) {
          if (copyFormats.includes(format as CopyFormat)) {
            copyPreferences.format = format as CopyFormat;
            copyPreferences.auto = auto;
          }
        },
      },
      async login(username, password) {
        if (state.login.busy) return;
        state.login.busy = true;
        state.login.error = "";
        try {
          await api(
            "/api/auth/login",
            { method: "POST", body: JSON.stringify({ username, password }) },
            false,
          );
          password = "";
          clearPrivateQueries();
          await getSession();
          const target = safeReturn(
            new URLSearchParams(location.search).get("return"),
          );
          if (target.split("?")[0] === "/") await refresh();
          navigate(target);
        } catch (e) {
          state.login.error =
            e instanceof ApiError && e.status === 401
              ? new ApiError("LOGIN_FAILED", "")
              : errorValue(e);
        } finally {
          state.login.busy = false;
        }
      },
      async logout() {
        if (state.login.busy || !session.value) return;
        state.login.busy = true;
        state.login.error = "";
        try {
          await api("/api/auth/logout", { method: "POST" }, false);
        } catch (e) {
          notify(errorValue(e));
          return;
        } finally {
          state.login.busy = false;
        }
        clearSession();
        await refresh();
      },
    };
    return {
      ctx,
      dispose() {
        for (const stop of stops) stop();
        stops.clear();
      },
    };
  }
  return { refresh, setPage, context };
}

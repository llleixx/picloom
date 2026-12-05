import {
  builtinSiteIcon,
  initialSiteContent,
} from "../../shared/site-branding";
import { SiteSettings } from "../infra/site-settings";
import { isCanonicalLocale } from "../../shared/config";
import { defaultLocalization, isLocale } from "../../shared/locales";
import {
  runtimeKeys,
  runtimeMaximums,
  type RuntimeSettings,
} from "../../shared/runtime-settings";
import type { Settings } from "../config";
import type { DeliverySettings } from "../../shared/api";
import { AppError } from "./errors";
import { createClientIpResolver } from "../trusted-proxies";

function validate(input: unknown): DeliverySettings {
  const fields: Array<{ path: string; message: string }> = [];
  const fail = (path: string, message: string) =>
    fields.push({ path, message });
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new AppError("INVALID_INPUT", "Expected settings object");
  const v = input as Record<string, unknown>;
  for (const key of Object.keys(v))
    if (
      ![
        ...runtimeKeys,
        "guestMaxUploadBytes",
        "guestDailyUploadLimit",
        "enabledLocales",
        "defaultLocale",
        "content",
        "siteLogoUrl",
        "siteFaviconUrl",
        "cacheBytes",
        "cacheTtlMs",
        "publicOrigin",
        "trustedProxies",
        "imageOrigin",
        "blockedImageUrl",
        "imageCacheMaxAge",
        "hotlinkEnabled",
        "hotlinkAllowedHosts",
        "hotlinkAllowEmpty",
      ].includes(key)
    )
      fail("/" + key, "Unknown setting");
  function origin(key: string, optional = false): string | null {
    if (optional && (v[key] === null || v[key] === "")) return null;
    try {
      if (typeof v[key] !== "string") throw new Error();
      const url = new URL(v[key].trim());
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        url.pathname !== "/"
      )
        throw new Error();
      return url.origin;
    } catch {
      fail("/" + key, "Use an HTTP(S) origin without a path.");
      return null;
    }
  }
  function text(key: string, max: number): string {
    if (v[key] === undefined) return "";
    if (typeof v[key] !== "string" || v[key].length > max) {
      fail("/" + key, `Use text up to ${max} characters.`);
      return "";
    }
    return v[key].trim();
  }
  function imageUrl(key: string, builtin?: string): string {
    const value = text(key, 2048);
    if (!value) return "";
    if (value === builtin) return value;
    try {
      const url = new URL(value);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw new Error();
      return url.href;
    } catch {
      fail("/" + key, "Use an HTTP(S) image URL without credentials.");
      return "";
    }
  }
  const guest: {
    guestMaxUploadBytes: number | null;
    guestDailyUploadLimit: number | null;
  } = { guestMaxUploadBytes: null, guestDailyUploadLimit: null };
  for (const key of ["guestMaxUploadBytes", "guestDailyUploadLimit"] as const) {
    const n = v[key];
    if (
      n !== null &&
      (!Number.isSafeInteger(n) ||
        (n as number) < (key === "guestMaxUploadBytes" ? 1 : 0))
    )
      fail("/" + key, "Use a valid whole number or leave blank.");
    guest[key] = n as number | null;
  }
  const localization = defaultLocalization();
  if (
    !Array.isArray(v.enabledLocales) ||
    !v.enabledLocales.length ||
    !v.enabledLocales.every(isLocale) ||
    new Set(v.enabledLocales).size !== v.enabledLocales.length
  )
    fail(
      "/enabledLocales",
      "Select one or more supported languages without duplicates.",
    );
  else localization.enabledLocales = v.enabledLocales;
  if (
    !isLocale(v.defaultLocale) ||
    !localization.enabledLocales.includes(v.defaultLocale)
  )
    fail("/defaultLocale", "Default language must be enabled.");
  else localization.defaultLocale = v.defaultLocale;
  if (!v.content || typeof v.content !== "object" || Array.isArray(v.content))
    fail("/content", "Expected localized content.");
  else
    for (const [language, entry] of Object.entries(v.content)) {
      if (
        !isCanonicalLocale(language) ||
        !entry ||
        typeof entry !== "object" ||
        Array.isArray(entry)
      ) {
        fail("/content/" + language, "Invalid content language or fields.");
        continue;
      }
      const normalized: { name?: string; description?: string } = {};
      for (const [field, value] of Object.entries(entry)) {
        if (
          (field !== "name" && field !== "description") ||
          typeof value !== "string" ||
          value.length > (field === "name" ? 100 : 300)
        )
          fail(
            `/content/${language}/${field}`,
            "Invalid content field or text length.",
          );
        else if (value.trim()) normalized[field] = value.trim();
      }
      if (Object.keys(normalized).length)
        localization.content[language] = normalized;
    }
  const branding = {
    ...localization,
    siteLogoUrl: imageUrl("siteLogoUrl", builtinSiteIcon),
    siteFaviconUrl: imageUrl("siteFaviconUrl", builtinSiteIcon),
  };
  const blockedImageUrl = imageUrl("blockedImageUrl");
  const publicOrigin = origin("publicOrigin", true) ?? "";
  const imageOrigin = origin("imageOrigin", true);
  for (const key of ["hotlinkEnabled", "hotlinkAllowEmpty"])
    if (typeof v[key] !== "boolean") fail("/" + key, "Expected a boolean.");
  if (
    !Number.isSafeInteger(v.imageCacheMaxAge) ||
    (v.imageCacheMaxAge as number) < 0
  )
    fail("/imageCacheMaxAge", "Use a non-negative whole number of seconds.");
  for (const key of ["cacheBytes", "cacheTtlMs"])
    if (!Number.isSafeInteger(v[key]) || (v[key] as number) <= 0)
      fail("/" + key, "Use a positive whole number.");
  const runtime = {} as RuntimeSettings;
  for (const key of runtimeKeys) {
    const max = runtimeMaximums[key] ?? Number.MAX_SAFE_INTEGER;
    if (
      !Number.isSafeInteger(v[key]) ||
      (v[key] as number) <= 0 ||
      (v[key] as number) > max
    )
      fail("/" + key, `Use a whole number from 1 to ${max}.`);
    runtime[key] = v[key] as number;
  }
  const proxies: string[] = [];
  if (!Array.isArray(v.trustedProxies))
    fail("/trustedProxies", "Use a list of IP addresses or CIDR ranges.");
  else {
    for (const raw of v.trustedProxies) {
      if (typeof raw !== "string") {
        fail("/trustedProxies", "Use IP addresses or CIDR ranges.");
        break;
      }
      proxies.push(raw.trim());
    }
    try {
      createClientIpResolver(proxies);
    } catch {
      fail("/trustedProxies", "Use IP addresses or CIDR ranges.");
    }
  }
  const hosts: string[] = [];
  if (
    !Array.isArray(v.hotlinkAllowedHosts) ||
    v.hotlinkAllowedHosts.length > 200
  )
    fail("/hotlinkAllowedHosts", "Use up to 200 hostnames.");
  else
    for (const raw of v.hotlinkAllowedHosts) {
      const host = typeof raw === "string" ? raw.trim().toLowerCase() : "";
      const name = host.startsWith("*.") ? host.slice(2) : host;
      if (
        name.length > 253 ||
        !name ||
        !name
          .split(".")
          .every((label) =>
            /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
          )
      ) {
        fail(
          "/hotlinkAllowedHosts",
          "Use hostnames such as example.com or *.example.com.",
        );
        break;
      }
      hosts.push(host);
    }
  if (fields.length)
    throw new AppError(
      "INVALID_INPUT",
      "Invalid image delivery settings",
      400,
      fields,
    );
  return {
    ...runtime,
    ...guest,
    ...branding,
    cacheBytes: v.cacheBytes as number,
    cacheTtlMs: v.cacheTtlMs as number,
    publicOrigin: publicOrigin!,
    trustedProxies: [...new Set(proxies)],
    imageCacheMaxAge: v.imageCacheMaxAge as number,
    imageOrigin,
    blockedImageUrl,
    hotlinkEnabled: v.hotlinkEnabled as boolean,
    hotlinkAllowedHosts: [...new Set(hosts)],
    hotlinkAllowEmpty: v.hotlinkAllowEmpty as boolean,
  };
}

/** Single-process settings: persist atomically before applying to live services. */
export class DeliveryConfiguration {
  private value: DeliverySettings;
  private clientIp: ReturnType<typeof createClientIpResolver>;
  constructor(
    private readonly config: Settings,
    private readonly applyRuntime: (value: DeliverySettings) => void,
    readonly store = new SiteSettings(config.root),
  ) {
    this.clientIp = createClientIpResolver(config.trustedProxies);
    this.value = {
      ...(Object.fromEntries(
        runtimeKeys.map((key) => [key, config[key]]),
      ) as RuntimeSettings),
      guestMaxUploadBytes: config.guestMaxUploadBytes,
      guestDailyUploadLimit: config.guestDailyUploadLimit,
      ...defaultLocalization(),
      content: structuredClone(initialSiteContent),
      siteLogoUrl: builtinSiteIcon,
      siteFaviconUrl: builtinSiteIcon,
      cacheBytes: config.cacheBytes,
      cacheTtlMs: config.cacheTtlMs,
      publicOrigin: config.origin,
      trustedProxies: [...config.trustedProxies],
      imageCacheMaxAge: config.imageCacheMaxAge,
      blockedImageUrl: config.blockedImageUrl,
      imageOrigin:
        config.imageOrigin === config.origin ? null : config.imageOrigin,
      hotlinkEnabled: config.hotlinkEnabled,
      hotlinkAllowedHosts: [...config.hotlinkAllowedHosts],
      hotlinkAllowEmpty: config.hotlinkAllowEmpty,
    };
  }
  async load() {
    await this.store.load();
    const saved = this.store.get().delivery;
    if (saved) {
      const missingProxies = saved.trustedProxies === undefined;
      const value = validate({
        ...saved,
        trustedProxies: missingProxies
          ? this.config.trustedProxies
          : saved.trustedProxies,
      });
      if (missingProxies || saved.blockedImageUrl === undefined)
        await this.store.update((next) => {
          next.delivery = value;
        });
      this.apply(value);
    } else
      await this.store.update((next) => {
        next.delivery = this.value;
      });
    this.store.validators.push((next) => {
      if (next.delivery) validate(next.delivery);
    });
    this.store.listeners.push((next) => {
      if (
        next.delivery &&
        JSON.stringify(next.delivery) !== JSON.stringify(this.value)
      ) {
        const value = next.delivery;
        const origin = this.config.origin;
        const sameOrigin = value.publicOrigin === this.value.publicOrigin;
        this.apply(value);
        if (sameOrigin) {
          this.config.origin = origin;
          this.config.imageOrigin = value.imageOrigin ?? origin;
        }
      }
    });
  }
  get(): DeliverySettings {
    return structuredClone({ ...this.value, publicOrigin: this.config.origin });
  }
  resolveClientIp(peer: string, forwarded: string | null): string {
    return this.clientIp(peer, forwarded);
  }
  private apply(value: DeliverySettings) {
    this.clientIp = createClientIpResolver(value.trustedProxies);
    this.value = value;
    const { publicOrigin, ...delivery } = value;
    Object.assign(this.config, delivery, {
      origin: publicOrigin,
      secureCookie: publicOrigin.startsWith("https://"),
      imageOrigin: value.imageOrigin ?? publicOrigin,
    });
    this.applyRuntime(value);
  }
  async save(input: unknown): Promise<DeliverySettings> {
    const value = validate(input);
    await this.store.update((next) => {
      next.delivery = value;
    });
    return this.get();
  }
  async close() {
    await this.store.close();
  }
}

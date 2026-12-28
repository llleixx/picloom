<script setup lang="ts">
import { formatFileSize } from "../../../shared/file-size";
import { mimeLabels } from "../../../shared/upload-messages";
import OrganizationPicker from "./OrganizationPicker.vue";
import {
  ArrowRight,
  ChevronDown,
  Globe2,
  Monitor,
  Moon,
  Sun,
} from "lucide-vue-next";
import UploadIllustration from "./UploadIllustration.vue";
import UploadTarget from "./UploadTarget.vue";
import UploadQueue from "./UploadQueue.vue";
import CopySettings from "./CopySettings.vue";
import UploadOptions from "./UploadOptions.vue";
import { ref, onUnmounted, computed } from "vue";
import {
  extractClipboardUploads,
  isEditableElement,
  type ThemeContext,
} from "@picloom/theme-sdk";
import { useTheme } from "@picloom/theme-sdk/vue";
const props = defineProps<{ context: ThemeContext }>();
const ctx = props.context;
const { state: s, t } = useTheme(ctx);
function size(value: number) {
  return formatFileSize(value, s.value.locale);
}
const tagPicker = ref<InstanceType<typeof OrganizationPicker>>(),
  collectionPicker = ref<InstanceType<typeof OrganizationPicker>>();
const target = ref<InstanceType<typeof UploadTarget>>();
const queue = ref<InstanceType<typeof UploadQueue>>(),
  username = ref(""),
  password = ref("");
const profile = computed(() =>
  s.value.profiles.find(
    (p) => p.id === s.value.selectedProfileId && p.available,
  ),
);
// Carry theme selection through the guest sign-in, including the built-in fallback.
const loginUrl = new URL("/login?return=/", location.origin);
const pageQuery = new URLSearchParams(location.search);
for (const key of ["theme", "previewId", "previewVersion"]) {
  const value = pageQuery.get(key);
  if (value) loginUrl.searchParams.set(key, value);
}
const hasProfile = computed(() => s.value.profiles.some((p) => p.available));
const hint = computed(() => {
  const p = profile.value;
  if (!p) return;
  return (
    t("uploads.limit", { size: size(p.maxUploadBytes) }) +
    " · " +
    p.allowedMimeTypes
      .map((type) => mimeLabels[type] ?? type.replace("image/", ""))
      .join(" · ")
  );
});
function paste(e: ClipboardEvent) {
  if (s.value.page !== "home" || !profile.value || isEditableElement(e.target))
    return;
  const extracted = extractClipboardUploads(e.clipboardData);
  if (extracted.files.length) {
    e.preventDefault();
    ctx.uploads.add(extracted.files);
  } else if (extracted.urls.length) {
    e.preventDefault();
    ctx.uploads.addUrls(extracted.urls);
  }
}
window.addEventListener("paste", paste);
onUnmounted(() => window.removeEventListener("paste", paste));
async function login() {
  const value = password.value;
  password.value = "";
  await ctx.login(username.value, value);
}
const main = ref<HTMLElement>();
function skipNavigation() {
  main.value?.focus({ preventScroll: true });
  main.value?.scrollIntoView({ block: "start" });
}
</script>
<template>
  <div
    class="min-h-screen bg-background text-foreground"
    :class="{ dark: s.dark }"
  >
    <a
      class="skip-content"
      href="#main-content"
      @click.prevent="skipNavigation"
      >{{ t("ui.skipContent") }}</a
    >
    <header class="border-b border-border/75">
      <div
        class="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3 sm:px-7 sm:py-4"
      >
        <a
          href="/"
          class="flex min-w-0 items-center gap-2 text-base font-semibold tracking-tight sm:text-lg"
          @click.prevent="ctx.navigate('home')"
        >
          <img
            v-if="s.site.logoUrl"
            :src="s.site.logoUrl"
            alt=""
            class="size-7 shrink-0 object-contain sm:size-8"
          />
          <span
            class="line-clamp-2 min-w-0 [overflow-wrap:anywhere]"
            :title="s.site.name"
            >{{ s.site.name || t("home.brand") }}</span
          >
        </a>
        <div class="flex shrink-0 items-center gap-0.5 sm:gap-2">
          <label v-if="s.locales.length > 1" class="theme-option">
            <Globe2 :size="16" aria-hidden="true" />
            <span class="hidden sm:inline">{{
              s.languages.find((lang) => lang.tag === s.locale)?.name
            }}</span>
            <ChevronDown
              class="hidden sm:block"
              :size="13"
              aria-hidden="true"
            />
            <select
              :value="s.locale"
              :aria-label="t('themes.language')"
              @change="
                ctx.setLocale(($event.target as HTMLSelectElement).value)
              "
            >
              <option
                v-for="language in s.languages"
                :key="language.tag"
                :value="language.tag"
              >
                {{ language.name }}
              </option>
            </select>
          </label>
          <label class="theme-option" :title="t('themes.mode')">
            <component
              :is="s.mode === 'auto' ? Monitor : s.dark ? Moon : Sun"
              :size="17"
              aria-hidden="true"
            />
            <span class="hidden sm:inline">{{
              t(
                s.mode === "auto"
                  ? "themes.auto"
                  : s.dark
                    ? "ui.darkMode"
                    : "ui.lightMode",
              )
            }}</span>
            <ChevronDown
              class="hidden sm:block"
              :size="13"
              aria-hidden="true"
            />
            <select
              :value="s.mode"
              :aria-label="t('themes.mode')"
              @change="
                ctx.setMode(
                  ($event.target as HTMLSelectElement).value as
                    'light' | 'dark' | 'auto',
                )
              "
            >
              <option value="auto">{{ t("themes.auto") }}</option>
              <option value="light">{{ t("ui.lightMode") }}</option>
              <option value="dark">{{ t("ui.darkMode") }}</option>
            </select>
          </label>
          <a
            v-if="s.page === 'home'"
            class="ml-1 inline-flex min-h-10 items-center gap-1.5 pl-1.5 text-sm font-medium hover:text-primary sm:ml-2"
            :href="s.user ? '/app/images' : '/login?return=/app/images'"
            @click.prevent="ctx.navigate(s.user ? 'app' : 'login')"
          >
            {{ s.user ? t("ui.app") : t("ui.signIn")
            }}<ArrowRight
              class="hidden sm:block"
              :size="16"
              aria-hidden="true"
            />
          </a>
        </div>
      </div>
    </header>
    <main
      ref="main"
      id="main-content"
      tabindex="-1"
      v-if="s.page === 'home'"
      class="mx-auto max-w-[46rem] px-4 pb-12 sm:px-6"
      :class="
        s.uploads.length ? 'pt-5 sm:pt-8' : 'pt-7 sm:pt-[clamp(3rem,10vh,7rem)]'
      "
    >
      <div
        class="text-center"
        :class="s.uploads.length ? 'mb-4 sm:mb-6' : 'mb-5 sm:mb-8'"
      >
        <h1
          class="font-semibold tracking-tight"
          :class="
            s.uploads.length ? 'text-xl sm:text-2xl' : 'text-2xl sm:text-3xl'
          "
        >
          {{ t("home.title") }}
        </h1>
        <p
          v-if="s.site.description && !s.uploads.length"
          class="mt-2.5 text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere] sm:text-base"
        >
          {{ s.site.description }}
        </p>
      </div>
      <div class="space-y-4">
        <p v-if="s.loading" role="status" class="subtle py-6 text-center">
          {{ t("ui.loading") }}
        </p>
        <div
          v-else-if="s.error"
          role="alert"
          class="error-box flex flex-wrap items-center justify-between gap-2"
        >
          <p class="min-w-0 break-words">
            {{ hasProfile ? t("uploads.defaultsError") : s.error }}
          </p>
          <button
            class="min-h-8 font-medium underline underline-offset-4"
            @click="ctx.refresh()"
          >
            {{ t("ui.retry") }}
          </button>
        </div>
        <div
          v-else-if="!hasProfile"
          class="flex flex-col items-center rounded-2xl border bg-card/60 px-6 py-10 text-center sm:py-14"
        >
          <UploadIllustration />
          <p class="text-sm leading-6 text-muted-foreground">
            {{
              t(
                s.profiles.length
                  ? "home.unavailable"
                  : s.user
                    ? "users.noProfiles"
                    : "home.private",
              )
            }}
          </p>
          <button
            v-if="s.profiles.length"
            type="button"
            class="mt-3 min-h-9 text-sm font-medium text-primary hover:underline"
            @click="ctx.refresh()"
          >
            {{ t("ui.retry") }}
          </button>
          <a v-if="!s.user" :href="loginUrl.href" class="upload-primary mt-6"
            >{{ t("home.signInToUpload")
            }}<ArrowRight :size="16" aria-hidden="true"
          /></a>
        </div>
        <template v-if="hasProfile && !s.loading">
          <UploadTarget
            ref="target"
            :items="s.uploads"
            :disabled="!profile"
            :hint="hint"
            :t="t"
            @add="ctx.uploads.add"
            @show="queue?.show()"
          >
            <template #illustration><UploadIllustration /></template>
            <CopySettings
              :format="s.copy.format"
              :formats="s.copy.formats"
              :auto="s.copy.auto"
              :t="t"
              @change="(format, auto) => ctx.links.setPreferences(format, auto)"
            />
          </UploadTarget>
          <UploadOptions
            :tags="tagPicker?.selectedItems ?? []"
            :collections="collectionPicker?.selectedItems ?? []"
            :signed-in="!!s.user"
            :t="t"
            @remove="
              (kind, id) =>
                (kind === 'tags' ? tagPicker : collectionPicker)?.toggle(id)
            "
          >
            <template #profile>
              <label class="upload-profile">
                <select
                  :aria-label="t('ui.uploadProfile')"
                  :value="s.selectedProfileId"
                  @change="
                    ctx.selectProfile(
                      ($event.target as HTMLSelectElement).value,
                    )
                  "
                >
                  <option value="" disabled>
                    {{ t("ui.selectAProfile") }}
                  </option>
                  <option
                    v-for="p in s.profiles"
                    :key="p.id"
                    :value="p.id"
                    :disabled="!p.available"
                  >
                    {{ p.name }}{{ p.reason ? " · " + p.reason : "" }}
                  </option>
                </select>
              </label>
            </template>
            <template #tags
              ><OrganizationPicker
                ref="tagPicker"
                :context="ctx"
                :organization="s.organization"
                kind="tags"
            /></template>
            <template #collections
              ><OrganizationPicker
                ref="collectionPicker"
                :context="ctx"
                :organization="s.organization"
                kind="collections"
            /></template>
          </UploadOptions>
          <p v-if="!s.error && !profile" class="subtle" role="status">
            {{ t("profiles.required") }}
          </p>
        </template>
        <UploadQueue
          @empty="target?.focus()"
          ref="queue"
          :items="s.uploads"
          :actions="ctx.uploads"
          :links="ctx.links"
          :size="size"
          :t="t"
        />
      </div>
    </main>
    <main
      v-else
      ref="main"
      id="main-content"
      tabindex="-1"
      class="mx-auto max-w-[26rem] px-4 py-9 sm:py-20"
    >
      <p
        v-if="s.site.description"
        class="mb-6 text-center text-sm leading-6 text-muted-foreground [overflow-wrap:anywhere]"
      >
        {{ s.site.description }}
      </p>
      <form class="panel space-y-5 p-5 sm:p-8" @submit.prevent="login">
        <h1 class="text-xl font-semibold">{{ t("ui.signIn") }}</h1>
        <p v-if="s.login.expired" class="subtle">
          {{ t("ui.sessionExpiredSignInAgain") }}
        </p>
        <p v-if="s.login.unavailable" class="error-box">
          {{ t("ui.cannotReachTheServerTryAgain") }}
        </p>
        <label class="field"
          >{{ t("ui.username")
          }}<input
            v-model="username"
            class="native-select"
            autocomplete="username"
            required
        /></label>
        <label class="field"
          >{{ t("ui.password")
          }}<input
            v-model="password"
            class="native-select"
            type="password"
            autocomplete="current-password"
            required
        /></label>
        <p v-if="s.login.error" role="alert" class="error-box">
          {{ s.login.error }}
        </p>
        <button
          class="upload-primary w-full"
          type="submit"
          :disabled="s.login.busy"
        >
          {{ s.login.busy ? t("ui.signingIn") : t("ui.signIn") }}
        </button>
      </form>
    </main>
    <div
      role="status"
      aria-atomic="true"
      class="pointer-events-none fixed bottom-5 left-1/2 z-50 w-max max-w-[90vw] -translate-x-1/2"
      :class="
        s.notice && 'rounded-lg border bg-card px-4 py-2.5 text-sm shadow-sm'
      "
    >
      {{ s.notice }}
    </div>
  </div>
</template>

import { isSiteAdmin } from "../../shared/roles";
import { createRouter, createWebHistory, type RouteLocation } from "vue-router";
import {
  ApiError,
  getSession,
  onUnauthorized,
  session,
  setUnauthorizedHandler,
} from "./lib/api";
import Files from "./pages/Files.vue";
import { navigation } from "./lib/navigation";
export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior(to, from, savedPosition) {
    if (to.path !== from.path) return savedPosition ?? { top: 0 };
  },
  routes: [
    { path: "/app/themes", component: () => import("./pages/Themes.vue") },
    { path: "/app", redirect: "/app/images" },

    { path: "/app/images", component: Files },
    {
      path: "/app/collections",
      component: () => import("./pages/Collections.vue"),
    },
    { path: "/app/tags", component: () => import("./pages/Tags.vue") },
    {
      path: "/app/processing-runs",
      redirect: ({ query: { fileId, ...query } }: RouteLocation) => ({
        path: "/app/images",
        query: {
          ...query,
          history: typeof fileId === "string" && fileId ? fileId : "all",
        },
      }),
    },
    {
      path: "/app/config/processing-presets",
      component: () => import("./pages/ProcessingPresets.vue"),
    },
    { path: "/app/tokens", component: () => import("./pages/Tokens.vue") },
    { path: "/app/account", component: () => import("./pages/Account.vue") },
    { path: "/app/users", component: () => import("./pages/Users.vue") },
    { path: "/app/system", component: () => import("./pages/System.vue") },
    { path: "/app/settings", component: () => import("./pages/Settings.vue") },
    { path: "/app/plugins", component: () => import("./pages/Plugins.vue") },
    {
      path: "/app/config/pipelines",
      component: () => import("./pages/Pipelines.vue"),
    },
    {
      path: "/app/config/sources",
      component: () => import("./pages/StorageSources.vue"),
    },
    {
      path: "/app/config/groups",
      component: () => import("./pages/StorageGroups.vue"),
    },
    {
      path: "/app/config/profiles",
      component: () => import("./pages/UploadProfiles.vue"),
    },
  ].map((route) => ({
    ...route,
    meta: navigation.find((page) => page.path === route.path) ?? {},
  })),
});
router.beforeEach(async (to) => {
  if (to.path === "/" || to.path === "/login") {
    location.assign(to.fullPath);
    return false;
  }
  if (!session.value) {
    try {
      await getSession();
    } catch (e) {
      if (e instanceof ApiError && onUnauthorized(e, to.fullPath)) return false;
      location.assign(
        "/login?theme=default&return=" +
          encodeURIComponent(to.fullPath) +
          (e instanceof ApiError && e.status === 401 ? "" : "&unavailable=1"),
      );
      return false;
    }
  }
  if (to.meta.ownerOnly && session.value?.user.role !== "owner")
    return "/app/images";
  if (to.meta.adminOnly && !isSiteAdmin(session.value?.user.role))
    return "/app/images";
});
setUnauthorizedHandler((back = router.currentRoute.value.fullPath) => {
  if (router.currentRoute.value.path !== "/login")
    location.assign(
      "/login?theme=default&expired=1&return=" + encodeURIComponent(back),
    );
});

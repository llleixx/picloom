import type { Page } from "@playwright/test";
import { test, expect, login } from "./fixtures";

async function enableGuestUploads(page: Page, url: string) {
  await login(page, url);
  await page
    .getByRole("link", { name: "Upload Profiles", exact: true })
    .click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Allow guest uploads", { exact: true }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

const image = {
  name: "image.svg",
  mimeType: "image/svg+xml",
  buffer: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="green"/></svg>',
  ),
};

test("a stale session redirects once and returning home restores guest uploads", async ({
  page,
  context,
  service,
}) => {
  await enableGuestUploads(page, service.url);
  // Also cover cookies left by versions without the local login marker.
  await page.evaluate(() => localStorage.removeItem("picloom:hadSession"));
  await context.addCookies([
    { url: service.url, name: "session", value: "expired", httpOnly: true },
  ]);
  await page.goto(service.url + "/");
  await expect(page.getByText("Session expired. Sign in again.")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/login");
  expect(
    (await context.cookies()).some((cookie) => cookie.name === "session"),
  ).toBe(false);
  await page.getByRole("link", { name: "Picloom", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Choose files" }),
  ).toBeEnabled();
  await page.getByTestId("upload-input").setInputFiles(image);
  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Choose files" }),
  ).toBeEnabled();
  await expect(page).toHaveURL(service.url + "/");
});

test("losing the cookie before upload requires login and preserves the return page", async ({
  page,
  context,
  service,
}) => {
  await enableGuestUploads(page, service.url);
  const home = service.url + "/?theme=default";
  await page.goto(home);
  await expect(
    page.getByRole("link", { name: "App", exact: true }),
  ).toBeVisible();
  await context.clearCookies({ name: "session" });
  const upload = page.waitForResponse(service.url + "/api/files");
  await page.getByTestId("upload-input").setInputFiles(image);
  expect((await upload).status()).toBe(401);
  const expired = page.getByText("Session expired. Sign in again.");
  await expect(expired).toBeVisible();
  await page.getByLabel("Username", { exact: true }).fill("admin");
  await page.getByLabel("Password", { exact: true }).fill("test-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(home);
  await expect(
    page.getByRole("link", { name: "App", exact: true }),
  ).toBeVisible();
  expect(
    await (
      await page.request.get(service.url + "/api/files?owner=guest")
    ).json(),
  ).toEqual([]);

  // On a fresh load the local marker is the only evidence of the previous login.
  await context.clearCookies({ name: "session" });
  await page.reload();
  await expect(expired).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(expired).toHaveCount(0);
});

test("upload homepage, batch auto-copy and workspace navigation", async ({
  page,
  context,
  service,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(service.url + "/");
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await page.getByLabel("Username", { exact: true }).fill("admin");
  await page.getByLabel("Password", { exact: true }).fill("test-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page
    .getByRole("complementary")
    .getByRole("link", { name: "Picloom", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Upload images", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Choose files", exact: true }),
  ).toBeEnabled();
  const copySettings = page.getByRole("button", { name: /^Copy format:/ });
  const copyFormat = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await copySettings.click();
  await expect(copyFormat("URL")).toHaveAttribute("aria-pressed", "true");
  await copyFormat("Markdown").click();
  await expect(copyFormat("Markdown")).not.toBeVisible();
  await copySettings.click();
  await page.getByLabel("Auto-copy after upload").check();
  await page.keyboard.press("Escape");
  await expect(copyFormat("Markdown")).not.toBeVisible();
  await page.getByTestId("upload-input").setInputFiles([
    { ...image, name: "one.svg" },
    { ...image, name: "two.svg" },
  ]);
  await expect(page.getByText("Uploaded", { exact: true })).toHaveCount(2);
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/^!\[\]\(https?:\/\/[^<>\n]+\)\n!\[\]\(https?:\/\/[^<>\n]+\)$/);
  await page.getByRole("link", { name: "App" }).click();
  await expect(
    page.getByRole("heading", { name: "Images", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("complementary")
    .getByRole("link", { name: "Picloom", exact: true })
    .click();
  // Entering the workspace loads a separate document; completed queues are not persisted.
  await expect(page.getByText("Uploaded", { exact: true })).toHaveCount(0);
});

test("guest upload login preserves the default theme override through the return trip", async ({
  page,
  service,
}) => {
  await page.goto(service.url + "/?theme=default");
  await page.getByRole("link", { name: "Sign in to upload" }).click();
  await page.getByLabel("Username", { exact: true }).fill("admin");
  expect(new URL(page.url()).searchParams.get("theme")).toBe("default");
  await page.getByLabel("Password", { exact: true }).fill("test-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("button", { name: "Choose files" }),
  ).toBeEnabled();
  await expect(page).toHaveURL(service.url + "/?theme=default");
});

test("a temporarily unavailable guest profile does not imply a private site", async ({
  page,
  service,
}) => {
  await page.route("**/api/upload-profiles", (route) =>
    route.fulfill({
      json: [
        {
          id: "guest",
          name: "Public",
          enabled: true,
          available: false,
          reasonCode: "UNAVAILABLE",
          reason: "Upload profile unavailable",
          allowedMimeTypes: [],
          maxUploadBytes: 1000,
        },
      ],
    }),
  );
  await page.goto(service.url + "/");
  await expect(
    page.getByRole("link", { name: "Sign in to upload" }),
  ).toBeVisible();
  await expect(
    page.getByText("Only signed-in users can upload images here."),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
});

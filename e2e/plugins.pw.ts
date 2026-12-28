import { test, expect, login } from "./fixtures";
import { demoPackage } from "../tests/package-fixtures";
test("install a ZIP, create an instance, block referenced uninstall, remove instance and uninstall", async ({
  page,
  service,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await login(page, service.url);
  await page.getByRole("link", { name: "Plugins", exact: true }).click();
  const packages = await (
    await page.request.get(service.url + "/api/plugins")
  ).json();
  const builtinCount = packages.filter(
    (plugin: { source: string }) => plugin.source === "builtin",
  ).length;
  expect(builtinCount).toBeGreaterThan(0);
  await expect(page.getByText("Built-in", { exact: true })).toHaveCount(
    builtinCount,
  );
  const builtinStorage = page.locator("article").filter({
    has: page.getByText("builtin.local", { exact: true }),
  });
  await expect(
    builtinStorage.getByRole("button", { name: /^More actions for / }),
  ).toHaveCount(0);
  await expect(
    builtinStorage.getByRole("button", { name: "Uninstall" }),
  ).toHaveCount(0);
  await builtinStorage.getByRole("button", { name: "Create source" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page).toHaveURL(/app\/config\/sources/);
  await page.goto(service.url + "/app/plugins");
  await page.getByLabel("Upload package", { exact: true }).setInputFiles({
    name: "example.zip",
    mimeType: "application/zip",
    buffer: demoPackage(),
  });
  await expect(
    page.getByRole("dialog", { name: "Install plugin?" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Install", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", { name: "I trust this plugin and allow it to run." })
    .check();
  await page.getByRole("button", { name: "Install", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const card = page.locator("article").filter({
    has: page.getByRole("heading", {
      name: "Example path plugin",
      exact: true,
    }),
  });
  await expect(
    card.getByRole("button", { name: "Details", exact: true }),
  ).toBeVisible();
  await expect(card.getByText("References: 0", { exact: true })).toBeVisible();
  await page.screenshot({
    path: "outputs/plugins-management.png",
    fullPage: true,
  });
  await page
    .getByRole("link", { name: "Upload Profiles", exact: true })
    .click();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page
    .getByLabel("Profile name", { exact: true })
    .fill("Install test profile");
  await page
    .getByLabel("Path plugin", { exact: true })
    .selectOption("example.date@1.0.0");
  const group = (
    await (await page.request.get(service.url + "/api/storage-groups")).json()
  )[0];
  await page
    .getByLabel("Storage group", { exact: true })
    .selectOption(group.id);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("link", { name: "Plugins", exact: true }).click();
  await card.getByRole("button", { name: /^More actions for / }).click();
  await expect(
    page.getByRole("menuitem", { name: "Uninstall", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await page
    .getByRole("link", { name: "Upload Profiles", exact: true })
    .click();
  const ownerRow = page
    .getByRole("heading", { name: "Install test profile", exact: true })
    .locator("../..");
  await ownerRow
    .getByRole("button", {
      name: "More actions for Install test profile",
      exact: true,
    })
    .click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page
    .getByRole("button", { name: "Confirm delete", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("link", { name: "Plugins", exact: true }).click();
  await card.getByRole("button", { name: /^More actions for / }).click();
  await page.getByRole("menuitem", { name: "Uninstall", exact: true }).click();
  await page
    .getByRole("button", { name: "Uninstall plugin", exact: true })
    .click();
  await expect(card).toHaveCount(0);
  await service.restart();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Example path plugin", exact: true }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("admin cannot navigate to package management but can configure installed plugins", async ({
  page,
  service,
  browser,
}) => {
  await login(page, service.url);
  const session = await (
    await page.request.get(service.url + "/api/auth/session")
  ).json();
  const created = await page.request.post(service.url + "/api/users", {
    headers: { "x-csrf-token": session.csrfToken },
    data: {
      username: "package-admin",
      password: "package-password-123",
      role: "admin",
    },
  });
  expect(created.status()).toBe(201);
  const context = await browser.newContext();
  try {
    const admin = await context.newPage();
    await admin.goto(service.url + "/app/plugins");
    await admin.getByLabel("Username", { exact: true }).fill("package-admin");
    await admin
      .getByLabel("Password", { exact: true })
      .fill("package-password-123");
    await admin.getByRole("button", { name: "Sign in" }).click();
    await expect(admin).toHaveURL(service.url + "/app/images");
    await expect(
      admin.getByRole("link", { name: "Plugins", exact: true }),
    ).toHaveCount(0);
    await admin.goto(service.url + "/app/plugins/");
    await expect(admin).toHaveURL(service.url + "/app/images");
    await admin
      .getByRole("link", { name: "Storage Sources", exact: true })
      .click();
    await expect(
      admin.getByRole("heading", { name: "Storage Sources", exact: true }),
    ).toBeVisible();
    expect(
      (await admin.request.get(service.url + "/api/plugins")).status(),
    ).toBe(200);
    const adminSession = await (
      await admin.request.get(service.url + "/api/auth/session")
    ).json();
    expect(
      (
        await admin.request.post(service.url + "/api/plugins/install", {
          headers: { "x-csrf-token": adminSession.csrfToken },
          data: { ticket: "forbidden", confirmTrusted: true },
        })
      ).status(),
    ).toBe(403);
  } finally {
    await context.close();
  }
});

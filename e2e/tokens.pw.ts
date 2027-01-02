import { expect, login, test } from "./fixtures";
import { SITE_SCOPES, TOKEN_SCOPES, siteScopesFor } from "../shared/api";

test("a site token can be permanent and connection details omit the secret", async ({
  page,
  request,
  context,
  service,
}) => {
  await login(page, service.url);
  await page.goto(service.url + "/app/tokens");
  const create = page.getByRole("button", { name: "Create token" });
  await create.click();
  await page.getByLabel("Token name").fill("Trusted tool");
  await page.getByLabel("Valid for").selectOption("never");
  const preset = page.getByLabel("Permission preset");
  await expect(preset).toHaveValue("upload");
  await preset.selectOption("site");
  await expect(page.getByText(/This token can install plugins/)).toBeVisible();
  await expect(page.locator('input[value^="site:"]:checked')).toHaveCount(
    SITE_SCOPES.length,
  );
  await expect(
    page.locator('input[value^="files:"]:checked:disabled'),
  ).toHaveCount(TOKEN_SCOPES.length);
  await expect(
    page.getByRole("combobox", { name: "Upload profiles" }),
  ).toHaveCount(0);
  await create.click();
  const token = await page.getByLabel("New token").inputValue();
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: service.url,
  });
  await page
    .getByRole("button", { name: "Copy details without token" })
    .click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain(service.url + "/api/openapi.json");
  const details = await page.evaluate(() => navigator.clipboard.readText());
  expect(details).toContain(service.url + "/api/auth/permissions");
  expect(details).toContain(service.url + "/api/mcp");
  expect(details).toContain("MCP_ENABLED=true");
  expect(details).toContain("Streamable HTTP");
  expect(details).toContain("may incur charges");
  expect(details).toContain("Authorization: Bearer <TOKEN>");
  expect(details).not.toContain(token);

  // The standalone request fixture has no browser cookies.
  const spec = await (
    await request.get(service.url + "/api/openapi.json")
  ).json();
  const permissions = await (
    await request.get(service.url + "/api/auth/permissions", {
      headers: { Authorization: "Bearer " + token },
    })
  ).json();
  expect(permissions).toMatchObject({ kind: "token", expiresAt: null });
  for (const path of ["/api/plugins/install", "/api/themes/install"])
    expect(permissions.operationIds).toContain(
      spec.paths[path].post.operationId,
    );
  expect(permissions.operationIds).not.toContain(
    spec.paths["/api/tokens"].post.operationId,
  );
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const records = page.locator(".record-list");
  await expect(records.getByText(/Never expires/)).toBeVisible();
  await expect(records.getByText("Themes", { exact: true })).toBeVisible();
  const tokens = await (
    await page.request.get(service.url + "/api/tokens")
  ).json();
  expect(tokens).toMatchObject([
    {
      name: "Trusted tool",
      expiresAt: null,
      scopes: SITE_SCOPES,
      profileIds: null,
    },
  ]);
});

test("toggling site files restores personal choices until a preset replaces them", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page.goto(service.url + "/app/tokens");
  await page.getByRole("button", { name: "Create token" }).click();
  const preset = page.getByLabel("Permission preset");
  const profiles = page.getByRole("combobox", { name: "Upload profiles" });
  const clear = page.getByRole("button", { name: "Clear all" });
  await profiles.selectOption("selected");
  await page.getByRole("button", { name: "Select all" }).click();
  await expect(profiles).toHaveCount(0);
  await clear.click();
  await expect(preset).toHaveValue("upload");
  await expect(profiles).toHaveValue("selected");

  await page.getByRole("checkbox", { name: /^Files and library/ }).check();
  await preset.selectOption("site");
  await clear.click();
  await expect(page.locator('input[value^="files:"]:checked')).toHaveCount(0);
});

test("custom scopes combine personal uploads with selected modules and respect dependencies", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page.goto(service.url + "/app/tokens");
  const create = page.getByRole("button", { name: "Create token" });
  await create.click();
  await page.getByLabel("Token name").fill("Storage setup");
  const preset = page.getByLabel("Permission preset");
  await preset.selectOption("personal");
  await expect(page.locator('input[value^="files:"]:checked')).toHaveCount(
    TOKEN_SCOPES.length,
  );
  await preset.selectOption("custom");
  await expect(create).toBeDisabled();
  await page.getByRole("button", { name: "Select all" }).click();
  const secrets = page.getByRole("checkbox", { name: /^View saved secrets/ });
  await expect(secrets).not.toBeChecked();
  await page.getByRole("button", { name: "Clear all" }).click();
  await secrets.check();
  const configuration = page.getByRole("checkbox", {
    name: /^Storage and processing/,
  });
  await expect(configuration).toBeChecked();
  await configuration.uncheck();
  await expect(secrets).not.toBeChecked();
  await expect(create).toBeDisabled();
  const processSite = page.locator('input[value="site:processing"]');
  const siteFiles = page.locator('input[value="site:files"]');
  await processSite.check();
  await expect(siteFiles).toBeChecked();
  await siteFiles.uncheck();
  await expect(processSite).not.toBeChecked();
  const processMine = page.locator('input[value="files:process"]');
  const read = page.locator('input[value="files:read"]');
  await processMine.check();
  await expect(read).toBeChecked();
  await read.uncheck();
  await expect(processMine).not.toBeChecked();
  await configuration.check();
  await page.getByRole("checkbox", { name: /^Upload/ }).check();
  await page.getByRole("checkbox", { name: /^Plugins/ }).check();
  await expect(preset).toHaveValue("custom");
  await create.click();
  await expect(page.getByLabel("New token")).toBeVisible();
  const [token] = await (
    await page.request.get(service.url + "/api/tokens")
  ).json();
  expect(token.scopes.sort()).toEqual([
    "files:upload",
    "site:configuration",
    "site:plugins",
  ]);
});

test("admin and member see only the modules they can delegate", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const { csrfToken } = await (
    await page.request.get(service.url + "/api/auth/session")
  ).json();
  const password = "test-password-123";
  for (const role of ["admin", "member"] as const) {
    const created = await page.request.post(service.url + "/api/users", {
      headers: { "x-csrf-token": csrfToken },
      data: { username: "test-" + role, password, role },
    });
    expect(created.status()).toBe(201);
  }
  for (const role of ["admin", "member"] as const) {
    const signedIn = await page.request.post(service.url + "/api/auth/login", {
      data: { username: "test-" + role, password },
    });
    expect(signedIn.ok()).toBe(true);
    await page.goto(service.url + "/app/tokens");
    await page.getByRole("button", { name: "Create token" }).click();
    await expect(page.getByLabel("Token name")).toBeVisible();
    const modules = page.locator('input[value^="site:"]');
    await expect(modules).toHaveCount(siteScopesFor(role).length);
    await expect(
      page.getByRole("checkbox", { name: /^(Plugins|Themes|Backups)/ }),
    ).toHaveCount(0);
    await expect(page.locator('option[value="site"]')).toHaveCount(
      role === "admin" ? 1 : 0,
    );
  }
});

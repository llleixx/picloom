import { test, expect, login } from "./fixtures";
import { zip } from "../tests/package-fixtures";

test("external versions coexist; preview can be cancelled, completed and old version uninstalled", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const session = await (
    await page.request.get(service.url + "/api/auth/session")
  ).json();
  const headers = { "x-csrf-token": session.csrfToken };
  for (const version of ["1.0.0", "2.0.0", "3.0.0"]) {
    const schema = {
      type: "object",
      properties:
        version === "1.0.0"
          ? {}
          : {
              folder: {
                "x-ui": { labelKey: "settings.folder.label" },
                type: "string",
                minLength: 1,
              },
            },
      required: version === "1.0.0" ? [] : ["folder"],
      additionalProperties: false,
    };
    const manifest = {
      id: "example.upgrade-path",
      version,
      kind: "path",
      apiVersion: 1,
      entry: "index.js",
      defaultLocale: "en-US",
      messages: {
        "en-US": {
          "package.name": "Upgrade path",
          "settings.folder.label": "Folder",
        },
      },
      configSchemaVersion: version === "1.0.0" ? 1 : 2,
      configSchema: schema,
    };
    const code = `export default { manifest: ${JSON.stringify(manifest)}, module: { async createInstance({config}) { return { async generate({record}) { return {logicalKey:(config.folder ? config.folder+'/' : '')+record.id+'.png'} } } } } }`;
    const bytes = zip({
      "plugin.json": JSON.stringify(manifest),
      "index.js": code,
    });
    const inspection = await page.request.post(
      service.url + "/api/plugins/inspect",
      {
        headers,
        multipart: {
          file: {
            name: "plugin.zip",
            mimeType: "application/zip",
            buffer: bytes,
          },
        },
      },
    );
    expect(inspection.status()).toBe(200);
    const { ticket } = await inspection.json();
    expect(
      (
        await page.request.post(service.url + "/api/plugins/install", {
          headers,
          data: { ticket, confirmTrusted: true },
        })
      ).status(),
    ).toBe(201);
  }
  await page.goto(service.url + "/app/config/profiles");
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await page
    .getByLabel("Path plugin", { exact: true })
    .selectOption("example.upgrade-path@1.0.0");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const profiles = await (
    await page.request.get(service.url + "/api/upload-profiles")
  ).json();
  const detail = () =>
    page.request
      .get(service.url + "/api/upload-profiles/" + profiles[0].id)
      .then((r) => r.json());
  const old = await detail();
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await page
    .getByRole("combobox", { name: /^Target version/ })
    .selectOption("2.0.0");
  let previewAttempts = 0;
  await page.route(
    "**/api/plugin-configurations/*/upgrade-preview",
    async (route) => {
      previewAttempts++;
      if (previewAttempts === 1)
        await route.fulfill({
          status: 500,
          json: {
            error: { code: "INTERNAL_ERROR", message: "Temporary failure" },
          },
        });
      else await route.continue();
    },
  );
  await page
    .getByRole("button", { name: "Preview upgrade", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("Temporary failure");
  await page
    .getByRole("button", { name: "Preview upgrade", exact: true })
    .click();
  await expect(page.getByLabel("Folder", { exact: true })).toBeVisible();
  expect(previewAttempts).toBe(2);
  expect((await detail()).path.version).toBe("1.0.0");
  await page
    .getByRole("button", { name: "Cancel upgrade", exact: true })
    .click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.unroute("**/api/plugin-configurations/*/upgrade-preview");
  await page.goto(service.url + "/app/plugins");
  await page.getByRole("button", { name: "Upgrade", exact: true }).click();
  await page
    .getByRole("combobox", { name: /^Target version/ })
    .selectOption("2.0.0");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Upgrade", exact: true })
    .click();
  await expect(page.getByLabel("Folder", { exact: true })).toBeVisible();
  expect((await detail()).path.version).toBe("1.0.0");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByLabel("Folder", { exact: true })).toHaveCount(0);
  expect((await detail()).path.version).toBe("1.0.0");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Upgrade", exact: true })
    .click();
  await page.getByLabel("Folder", { exact: true }).fill("new");
  await page.getByRole("button", { name: "Save upgrade", exact: true }).click();
  await expect(page.getByLabel("Folder", { exact: true })).toHaveCount(0);
  expect((await detail()).path).toMatchObject({
    key: old.path.key,
    version: "2.0.0",
    config: { folder: "new" },
  });
  // Same schema: one click commits without opening a configuration editor.
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Upgrade", exact: true })
    .click();
  await expect(
    page.getByText("All configurations are up to date."),
  ).toBeVisible();
  await expect(page.getByLabel("Folder", { exact: true })).toHaveCount(0);
  await expect(
    page
      .getByRole("dialog")
      .getByRole("button", { name: "Upgrade", exact: true }),
  ).toHaveCount(0);
  expect((await detail()).path).toMatchObject({
    version: "3.0.0",
    config: { folder: "new" },
  });
  expect(
    (
      await page.request.delete(
        service.url + "/api/plugins/example.upgrade-path/versions/1.0.0",
        { headers },
      )
    ).status(),
  ).toBe(200);
  await service.restart();
  expect((await detail()).path).toMatchObject({
    key: old.path.key,
    version: "3.0.0",
    ready: true,
  });
});

import { test, expect, login } from "./fixtures";
import sharp from "sharp";

test.use({ scenario: "seed" });
for (const postSave of [false, true]) {
  test(`replace from image details keeps the link${postSave ? " after post-save replacement" : ""}`, async ({
    page,
    service,
  }) => {
    await login(page, service.url);
    const files = await (
      await page.request.get(service.url + "/api/files")
    ).json();
    const old = Array.isArray(files) ? files[0] : files.items[0];
    if (postSave) {
      const session = await (
        await page.request.get(service.url + "/api/auth/session")
      ).json();
      const headers = { "X-CSRF-Token": session.csrfToken };
      const pipeline = await page.request.post(service.url + "/api/pipelines", {
        headers,
        data: {
          name: "Background resize",
          kind: "post_save",
          steps: [
            {
              pluginId: "builtin.sharp",
              version: "1.0.0",
              config: { w: 8, format: "webp" },
            },
          ],
        },
      });
      expect(pipeline.status()).toBe(201);
      const profiles = await (
        await page.request.get(service.url + "/api/upload-profiles")
      ).json();
      const editor = await (
        await page.request.get(
          `${service.url}/api/upload-profiles/${profiles[0].id}`,
        )
      ).json();
      const updated = await page.request.put(
        `${service.url}/api/upload-profiles/${editor.id}`,
        {
          headers,
          data: {
            ...editor,
            expectedVersion: editor.configVersion,
            postSavePipelineId: (await pipeline.json()).id,
          },
        },
      );
      expect(updated.status()).toBe(200);
    }
    await page.goto(`${service.url}/app/images?file=${old.id}`);
    await page
      .getByRole("button", { name: "Replace image", exact: true })
      .click();
    const dialog = page.getByRole("dialog").filter({
      has: page.getByRole("heading", { name: "Replace image", exact: true }),
    });
    const buffer = await sharp({
      create: { width: 17, height: 9, channels: 3, background: "red" },
    })
      .png()
      .toBuffer();
    await dialog.locator('input[type="file"]').setInputFiles({
      name: "replacement.png",
      mimeType: "image/png",
      buffer,
    });
    const completed = page.waitForResponse(
      (r) =>
        r.url().endsWith(`/api/files/${old.id}/replace`) &&
        r.request().method() === "POST",
    );
    await dialog
      .getByRole("button", { name: "Replace image", exact: true })
      .click();
    const response = await completed;
    expect(response.status()).toBe(200);
    const result = await response.json();
    expect(result.id).not.toBe(old.id);
    expect(new URL(result.url).pathname).toBe(new URL(old.url).pathname);
    await expect(page).toHaveURL(new RegExp(`file=${result.id}`));
    await expect(
      page.getByRole("button", { name: "Replace image", exact: true }),
    ).toBeVisible();
    const image = await page.request.get(result.url);
    expect(image.ok()).toBe(true);
    if (postSave) {
      expect(await sharp(await image.body()).metadata()).toMatchObject({
        width: 8,
        format: "webp",
      });
    } else {
      expect(await image.body()).toEqual(buffer);
    }
  });
}

test("cancelled replacements and failed batches never carry over to another attempt", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page
    .getByTestId("file-card")
    .first()
    .getByRole("button", { name: /^Open / })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Replace image",
    exact: true,
  });
  const submit = dialog.getByRole("button", {
    name: "Replace image",
    exact: true,
  });
  const input = dialog.locator("input[type=file]");
  const open = async () => {
    await page
      .getByRole("button", { name: "Replace image", exact: true })
      .click();
    await expect(submit).toBeDisabled();
    await expect(input).toHaveValue("");
  };
  const requests: string[] = [];
  await page.route("**/api/files/*/replace", async (route) => {
    requests.push(route.request().url());
    return route.fulfill({
      status: 503,
      json: { error: { code: "TEST", message: "Offline" } },
    });
  });
  for (const action of ["Cancel", "Escape", "Close"]) {
    await open();
    await input.setInputFiles({
      name: "cancelled.png",
      mimeType: "image/png",
      buffer: Buffer.from("test"),
    });
    await expect(submit).toBeEnabled();
    if (action === "Cancel") {
      const original = page.url();
      await submit.press("ArrowRight");
      await expect(input).toHaveValue(/cancelled\.png$/);
      await expect(submit).toBeFocused();
      expect(page.url()).toBe(original);
    }
    if (action === "Escape") await page.keyboard.press("Escape");
    else
      await dialog.getByRole("button", { name: action, exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  expect(requests).toHaveLength(0);
  await open();
  await input.setInputFiles({
    name: "empty.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(0),
  });
  await submit.click();
  await expect(dialog.locator(".error-box")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await open();
  await expect(dialog.locator(".error-box")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "Next image" }).click();
  await open();
  expect(requests).toHaveLength(0);
});

test("Back keeps the detail open while a replacement is in progress", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page
    .getByTestId("file-card")
    .first()
    .getByRole("button", { name: /^Open / })
    .click();
  await page
    .getByRole("button", { name: "Replace image", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Replace image",
    exact: true,
  });
  const detailURL = page.url();
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/files/*/replace", async (route) => {
    await gate.promise;
    await route.fulfill({
      status: 503,
      json: { error: { code: "TEST", message: "Offline" } },
    });
  });
  await dialog.locator("input[type=file]").setInputFiles({
    name: "replacement.png",
    mimeType: "image/png",
    buffer: await sharp({
      create: { width: 16, height: 16, channels: 3, background: "red" },
    })
      .png()
      .toBuffer(),
  });
  const request = page.waitForRequest("**/api/files/*/replace");
  await dialog
    .getByRole("button", { name: "Replace image", exact: true })
    .click();
  try {
    await request;
    await page.goBack();
    await expect(page).toHaveURL(detailURL);
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  } finally {
    gate.resolve();
  }
  await expect(dialog.locator(".error-box")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.goBack();
  await expect(page).not.toHaveURL(detailURL);
});

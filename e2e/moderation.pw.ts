import { test, expect, login } from "./fixtures";
import sharp from "sharp";
test.use({ scenario: "moderation" });
test("blocked images can be privately previewed and restored by an administrator", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page
    .getByRole("button", { name: "Upload images", exact: true })
    .first()
    .click();
  const buffer = await sharp({
    create: { width: 32, height: 24, channels: 3, background: "green" },
  })
    .png()
    .toBuffer();
  const uploaded = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === "/api/files" &&
      r.request().method() === "POST",
  );
  await page
    .getByTestId("upload-input")
    .setInputFiles({ name: "review.png", mimeType: "image/png", buffer });
  const result = await (await uploaded).json();
  await expect(page.getByText("Uploaded", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(service.url + "/api/files/" + result.id)
          ).json()
        ).status,
    )
    .toBe("blocked");
  const blockedResponse = await page.request.get(result.url);
  expect(blockedResponse.status()).toBe(200);
  expect(blockedResponse.headers()["content-type"]).toBe("image/webp");
  expect(blockedResponse.headers()["cache-control"]).toBe("no-store");
  await page.getByLabel("File status", { exact: true }).selectOption("blocked");
  const card = page.getByTestId("file-card");
  await expect(card).toHaveCount(1);
  let detailRequests = 0;
  await page.route(`**/api/files/${result.id}`, async (route) => {
    detailRequests++;
    const response = await route.fetch();
    if (detailRequests === 1) {
      const body = await response.json();
      await route.fulfill({
        response,
        json: { ...body, status: "ready", backgroundPending: true },
      });
    } else await route.fulfill({ response });
  });
  let listRequests = 0;
  page.on("request", (request) => {
    if (
      new URL(request.url()).pathname === "/api/files" &&
      request.method() === "GET"
    )
      listRequests++;
  });
  await card.getByRole("button", { name: /^Open / }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("Public access is blocked.", { exact: true }),
  ).toBeVisible();
  await expect.poll(() => listRequests).toBeGreaterThan(0);
  await expect(dialog.locator("img")).toHaveAttribute(
    "src",
    /\/api\/files\/[^/]+\/preview$/,
  );
  await expect(dialog.locator("img")).toHaveJSProperty("naturalWidth", 32);
  await expect(dialog.getByLabel("Access link", { exact: true })).toHaveCount(
    0,
  );
  const historyLink = dialog.getByRole("link", { name: "Processing history" });
  const history = page.getByRole("dialog", { name: "Processing history" });
  async function checkDecision() {
    await historyLink.click();
    await expect(
      history.getByText("Post-Save Pipeline", { exact: true }),
    ).toBeVisible();
    await expect(history.getByText("Completed", { exact: true })).toBeVisible();
    await history
      .getByRole("button", { name: "Processing Results", exact: true })
      .click();
    await expect(history.getByText("Block", { exact: true })).toBeVisible();
    await expect(
      history.getByText("Test content", { exact: true }),
    ).toBeVisible();
    await expect(history.getByText("82", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(history).toBeHidden();
  }
  await checkDecision();

  await dialog
    .getByRole("button", { name: "Restore access", exact: true })
    .click();
  await expect(dialog.getByLabel("Access link", { exact: true })).toBeVisible();
  const restoredResponse = await page.request.get(result.url);
  expect(restoredResponse.status()).toBe(200);
  expect(restoredResponse.headers()["content-type"]).toBe("image/png");
  await checkDecision();
  const settledRequests = detailRequests;
  await page.waitForTimeout(3500);
  expect(detailRequests).toBe(settledRequests);

  await dialog
    .getByRole("button", { name: "Process image", exact: true })
    .click();
  const sheet = page.getByTestId("manual-processing");
  await sheet
    .getByLabel("Plugin or preset")
    .selectOption({ label: "Image Processing · 1.0.0" });
  await sheet.getByLabel("Width", { exact: true }).fill("16");
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  await sheet.getByRole("button", { name: "Confirm replacement" }).click();
  await expect(sheet).toBeHidden();
  await historyLink.click();
  const pipeline = history.getByRole("region", { name: "Post-Save Pipeline" });
  await pipeline.getByRole("button", { name: "Processing Results" }).click();
  await expect(pipeline.getByText("Block", { exact: true })).toBeVisible();
  await expect(pipeline).not.toContainText("Completed");
  const independent = history.getByRole("region", {
    name: "Independent processing",
  });
  await expect(independent.getByRole("article")).toContainText("Completed");
});

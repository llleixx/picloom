import { test, expect, login, expandDetails } from "./fixtures";
import sharp from "sharp";

test("API tokens can be created and revoked", async ({ page, service }) => {
  await login(page, service.url);
  await page.getByRole("link", { name: "API Tokens", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Create token" }).click();
  await page.getByLabel("Token name").fill("Blog");
  const upload = page.getByRole("checkbox", { name: /^Upload/ });
  await expect(upload).toBeChecked();
  await page
    .getByRole("combobox", { name: "Upload profiles" })
    .selectOption("selected");
  await upload.uncheck();
  await expect(
    page.getByRole("combobox", { name: "Upload profiles" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Create token" }),
  ).toBeDisabled();
  await page.getByRole("checkbox", { name: /^Read/ }).check();
  await page.getByRole("checkbox", { name: /^Organize/ }).check();
  await page.getByRole("button", { name: "Create token" }).click();
  const token = await page.getByLabel("New token").inputValue();
  expect(token.length).toBeGreaterThan(30);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.reload();
  await expect(page.getByLabel("New token")).toHaveCount(0);
  const row = page.getByText("Blog", { exact: true }).locator("..");
  await expect(row.getByText("Read", { exact: true })).toBeVisible();
  await expect(row.getByText("Organize", { exact: true })).toBeVisible();
  await expect(row.getByText(/upload profiles/i)).toHaveCount(0);
  const main = page.getByRole("main");
  const contentWidth = await main.evaluate((element) => {
    const style = getComputedStyle(element);
    return (
      element.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight)
    );
  });
  for (const selector of ["header", "form", ".record-list"]) {
    const bounds = await main.locator(selector).boundingBox();
    expect(bounds?.width).toBeCloseTo(contentWidth);
  }
  await page.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Blog · ••••");
  await page.getByRole("button", { name: "Revoke token", exact: true }).click();
  await expect(page.getByText("Revoked", { exact: true })).toBeVisible();
});

test.describe("separate image domain", () => {
  test.use({ scenario: "image-origin" });
  test("image embedding and processing previews work without CORS", async ({
    page,
    service,
  }) => {
    await login(page, service.url);
    await page
      .getByRole("button", { name: "Upload images", exact: true })
      .first()
      .click();
    const buffer = await sharp({
      create: { width: 40, height: 20, channels: 3, background: "green" },
    })
      .png()
      .toBuffer();
    await page
      .getByTestId("upload-input")
      .setInputFiles({ name: "a.png", mimeType: "image/png", buffer });
    await expect(page.getByText("Uploaded", { exact: true })).toHaveCount(1);
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: /^Open / }).click();
    const original = await page
      .getByLabel("Access link", { exact: true })
      .inputValue();
    expect(new URL(original).hostname).toBe("localhost");
    await expect(
      page.getByRole("dialog").locator("img").first(),
    ).toHaveJSProperty("naturalWidth", 40);
    await expandDetails(page, "link-parameters");
    await page
      .getByRole("button", { name: "Add parameter", exact: true })
      .click();
    await page.getByRole("button", { name: /^Width\s/ }).click();
    await page.getByLabel("Width", { exact: true }).fill("8");
    const request = page.waitForRequest((req) => req.url().includes("?w=8"));
    await page
      .getByRole("button", { name: "Generate preview", exact: true })
      .click();
    expect(new URL((await request).url()).origin).toBe(service.url);
    await expect(page.getByLabel("Access link", { exact: true })).toHaveValue(
      original + "?w=8",
    );
    await expect(
      page.getByRole("dialog").locator('img[src^="blob:"]'),
    ).toHaveJSProperty("naturalWidth", 8);
  });
});

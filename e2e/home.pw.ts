import { test, expect } from "./fixtures";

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
  const buffer = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="green"/></svg>',
  );
  await page.getByTestId("upload-input").setInputFiles([
    { name: "one.svg", mimeType: "image/svg+xml", buffer },
    { name: "two.svg", mimeType: "image/svg+xml", buffer },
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

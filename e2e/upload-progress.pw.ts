import { expect, login, test } from "./fixtures";

test("pending uploads can reopen across admin routes and guard document reload only until settled", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/files", async (route) => {
    if (route.request().method() === "POST") await gate.promise;
    await route.continue();
  });
  const dialogs: string[] = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.type());
    await dialog.dismiss();
  });
  const progress = page.getByRole("button", { name: "Uploading · 6 left" });
  const panel = page.getByRole("dialog", { name: "Upload images" });
  await page
    .getByRole("button", { name: "Upload images", exact: true })
    .click();
  await expect(
    panel.getByRole("button", { name: "Choose files" }),
  ).toBeEnabled();
  await panel.getByTestId("upload-input").setInputFiles(
    Array.from({ length: 6 }, (_, i) => ({
      name: `${i}.svg`,
      mimeType: "image/svg+xml",
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="green"/></svg>',
      ),
    })),
  );
  await expect(panel.getByTestId("upload-row")).toHaveCount(6);
  await page.keyboard.press("Escape");
  await expect(progress).toBeVisible();
  await page.getByRole("link", { name: "API Tokens", exact: true }).click();
  await expect(page).toHaveURL(service.url + "/app/tokens");
  expect(dialogs).toEqual([]);

  await page.evaluate(() => location.reload());
  await expect.poll(() => dialogs).toEqual(["beforeunload"]);
  await page.setViewportSize({ width: 320, height: 570 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await progress.click();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(panel.getByTestId("upload-row")).toHaveCount(6);
  await page.keyboard.press("Escape");
  await expect(progress).toBeVisible();
  gate.resolve();
  await expect(page.getByRole("button", { name: /Uploading ·/ })).toHaveCount(
    0,
  );
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "API Tokens", exact: true }),
  ).toBeVisible();
  expect(dialogs).toEqual(["beforeunload"]);
});

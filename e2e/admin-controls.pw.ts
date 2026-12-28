import { expect, login, test } from "./fixtures";

test("the upload area has one picker and dialogs respect reduced motion", async ({
  page,
  service,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await login(page, service.url);
  await expect(
    page.locator('aside a[href="/app/account"]'),
  ).toHaveAccessibleName("admin Owner Account");
  const upload = page
    .getByRole("button", { name: "Upload images", exact: true })
    .first();
  await upload.click();
  const dialog = page.getByRole("dialog");
  const choose = dialog.getByRole("button", {
    name: "Choose files",
    exact: true,
  });
  await expect(choose).toBeEnabled();
  await expect(choose).toHaveAccessibleDescription(/Drop images here.*paste/);
  await expect(
    dialog.getByRole("button", { name: "Drop images here" }),
  ).toHaveCount(0);
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  for (const action of [
    () => choose.press("Enter"),
    async () => {
      const text = await dialog
        .getByText("Drop images here", { exact: true })
        .boundingBox();
      if (!text) throw new Error("Missing upload hint");
      await page.mouse.click(text.x + text.width / 2, text.y + text.height / 2);
    },
  ]) {
    const chooser = page.waitForEvent("filechooser");
    await action();
    await (await chooser).setFiles([]);
  }
  async function checkDialog() {
    await expect(dialog).toHaveCSS("animation-name", "none");
    await expect(close).toHaveCSS("width", "40px");
    await expect(close).toHaveCSS("height", "40px");
    await close.click();
    await expect(dialog).toHaveCount(0);
  }
  await checkDialog();
  await expect(upload).toBeFocused();
  await page.getByRole("link", { name: "Storage Groups", exact: true }).click();
  await page.setViewportSize({ width: 375, height: 812 });
  const create = page
    .getByRole("button", { name: "Create", exact: true })
    .first();
  await create.click();
  await checkDialog();
  await expect(create).toBeFocused();
});

test("an unavailable lazy page can be retried without losing the current screen", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page.route("**/assets/System-*.js", (route) => route.abort(), {
    times: 1,
  });
  await page.getByRole("link", { name: "System", exact: true }).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Couldn’t load the requested page.");
  await expect(
    page.getByRole("heading", { name: "Images", exact: true }),
  ).toBeVisible();
  await alert.getByRole("link").click();
  await expect(
    page.getByRole("heading", { name: "System", exact: true }),
  ).toBeVisible();
  await expect(alert).toHaveCount(0);
});

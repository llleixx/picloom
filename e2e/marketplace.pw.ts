import { test, expect, login } from "./fixtures";

test.use({ scenario: "marketplace" });

test("browse, filter, and install community plugins and official themes from marketplace", async ({
  page,
  service,
}) => {
  await login(page, service.url);

  // 1. Plugin Marketplace: filter by publisher, verify community repo notice, confirm trust & install
  await page.getByRole("link", { name: "Plugins", exact: true }).click();
  await page.getByRole("tab", { name: "Marketplace", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Official Sample Path", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Acme Slug Path", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "outputs/plugins-marketplace.png",
    fullPage: true,
  });

  await page
    .getByLabel("All sources", { exact: true })
    .selectOption("community");
  await expect(
    page.getByRole("heading", { name: "Official Sample Path", exact: true }),
  ).toHaveCount(0);

  const communityRow = page.locator("article").filter({
    has: page.getByRole("heading", { name: "Acme Slug Path", exact: true }),
  });
  await communityRow
    .getByRole("button", { name: "Install", exact: true })
    .click();

  const dialog = page.getByRole("dialog", { name: "Install plugin?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("acme/picloom-slug-path");
  await dialog
    .getByRole("checkbox", {
      name: "I trust this plugin and allow it to run.",
    })
    .check();
  await dialog.getByRole("button", { name: "Install", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    communityRow.getByRole("button", { name: "Installed", exact: true }),
  ).toBeDisabled();

  // 2. Theme Marketplace: browse & install official theme
  await page.getByRole("link", { name: "Themes", exact: true }).click();
  await page.getByRole("tab", { name: "Marketplace", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /Example Studio Theme/ }),
  ).toBeVisible();
  await page.screenshot({
    path: "outputs/themes-marketplace.png",
    fullPage: true,
  });

  await page.getByRole("button", { name: "Install", exact: true }).click();
  const themeDialog = page.getByRole("dialog", { name: "Install theme?" });
  await expect(themeDialog).toBeVisible();
  await expect(
    themeDialog.getByRole("button", { name: "Install", exact: true }),
  ).toBeDisabled();
  await themeDialog.getByRole("checkbox", { name: /trust/i }).check();
  await themeDialog
    .getByRole("button", { name: "Install", exact: true })
    .click();
  await expect(themeDialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Installed", exact: true }),
  ).toBeDisabled();

  await page.getByRole("tab", { name: "Installed", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /Example · v1\.3\.0/ }),
  ).toBeVisible();
});

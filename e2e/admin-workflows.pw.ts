import { expect, login, test } from "./fixtures";

test("settings navigation keeps edits, confirms leaving and clears the warning after saving", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const images = page.getByRole("link", { name: "Images", exact: true });
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const name = page.getByRole("textbox", { name: /^Site name/ });
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  await name.fill("New site");
  const unsaved = page.getByText("Unsaved changes", { exact: true });
  await expect(unsaved).toBeInViewport();
  const nav = page.getByRole("navigation", { name: "Settings sections" });
  await nav.getByRole("button", { name: "Cache", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Cache", exact: true }),
  ).toBeInViewport();
  await expect(unsaved).toBeInViewport();
  await images.click();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(name).toHaveValue("New site");
  await page.setViewportSize({ width: 375, height: 780 });
  await nav.getByRole("combobox").selectOption("upload");
  await expect(
    page.getByRole("heading", { name: "Upload", exact: true }),
  ).toBeInViewport();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Settings saved", { exact: true })).toBeVisible();
  await expect(unsaved).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  await page.setViewportSize({ width: 1360, height: 880 });
  await images.click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(name).toHaveValue("New site");
  await name.fill("Discard this");
  await images.click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(
    page.getByRole("heading", { name: "Images", exact: true }),
  ).toBeVisible();
});

test("plugin references, keyboard tabs and upload information", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page.getByRole("link", { name: "Plugins", exact: true }).click();
  const local = page
    .getByRole("article")
    .filter({ hasText: "Local Storage" })
    .first();
  await expect(page.locator("main .page-header p")).toHaveCount(0);
  await expect(local.getByText(/^References: [1-9]/)).toBeVisible();
  await expect(local.getByRole("button", { name: /^References/ })).toHaveCount(
    0,
  );
  await local.getByRole("button", { name: "Details", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Plugin details" }),
  ).toContainText("Default");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "Installed" }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Marketplace" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByRole("button", { name: "Upload info" }).click();
  await expect(page.getByText(/ZIP only/)).toBeVisible();
  await expect(page.getByText(/Only the Owner can install/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText(/ZIP only/)).toHaveCount(0);
});

test.describe("image library", () => {
  test.use({ scenario: "seed" });
  test("quick copy uses the saved link format in both views and search can be cleared", async ({
    page,
    context,
    service,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: service.url,
    });
    await page.addInitScript(() =>
      localStorage.setItem("copyFormat", "Markdown"),
    );
    await login(page, service.url);
    const cards = page.getByTestId("file-card");
    await expect(cards).toHaveCount(24);
    for (const view of ["Grid view", "List view"]) {
      await page.getByRole("button", { name: view }).click();
      const open = cards
        .first()
        .getByRole("button", { name: /^(Open|Preview) / });
      await expect(open).toHaveCount(1);
      await cards.first().getByRole("checkbox").focus();
      await page.keyboard.press("Tab");
      await expect(open).toBeFocused();
      await page.keyboard.press("Tab");
      const button = cards
        .first()
        .getByRole("button", { name: /^Copy Markdown link for/ });
      await expect(button).toBeFocused();
      await page.evaluate(() => navigator.clipboard.writeText(""));
      await button.click();
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toMatch(/^!\[\]\(https?:.*\)$/);
      await expect(cards.first().getByRole("checkbox")).not.toBeChecked();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    const search = page.getByRole("textbox", { name: "Search images" });
    await search.fill("unmatched-image-name");
    await search.press("Enter");
    await expect(
      page.getByRole("heading", { name: "No images found" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Clear search", exact: true })
      .click();
    await expect(search).toHaveValue("");
    await expect(cards).toHaveCount(24);
    await cards.first().getByRole("checkbox").check();
    await cards.last().scrollIntoViewIfNeeded();
    await expect(
      page.getByRole("button", { name: "Copy links", exact: true }),
    ).toBeInViewport();
  });
});

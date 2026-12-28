import { expect, login, test } from "./fixtures";

test("empty libraries and searches have different recovery actions", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await expect(page.getByText("Upload an image to get started.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Upload images" })).toHaveCount(
    1,
  );
  for (const kind of ["collections", "tags"]) {
    await page.goto(service.url + "/app/" + kind);
    const empty = page.getByText(`No ${kind} yet`);
    await expect(empty).toBeVisible();
    if (kind === "collections") {
      await page.getByRole("button", { name: "Sort by Name A–Z" }).click();
      await page
        .getByRole("menuitemradio", { name: "Recently created" })
        .click();
      await expect(
        page.getByRole("button", { name: "Sort by Recently created" }),
      ).toBeVisible();
    }
    const search = page.getByRole("textbox", { name: `Search ${kind}` });
    await search.fill("Seasons");
    await expect(
      page.getByText(`No ${kind} found for “Seasons”`),
    ).toBeVisible();
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(search).toBeFocused();
    await expect(empty).toBeVisible();
  }
});

test.describe("short screen library", () => {
  test.use({
    scenario: "seed",
    viewport: { width: 320, height: 570 },
    hasTouch: true,
  });
  test("clearing a submitted query retains filters and selection tools follow scrolling", async ({
    page,
    service,
  }) => {
    await login(page, service.url);
    await page.goto(service.url + "/app/images?mimeType=image%2Fpng");
    const search = page.getByRole("textbox", { name: "Search images" });
    await search.fill("unmatched");
    await page.getByRole("button", { name: "Search images" }).tap();
    await expect(
      page.getByRole("heading", { name: "No images found for “unmatched”" }),
    ).toBeVisible();
    await expect(page.locator("main footer")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Upload images" }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: "Clear search" }),
    ).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Clear search" }).tap();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(
      page.getByRole("button", { name: "Remove filter: PNG" }),
    ).toBeVisible();
    const images = page.getByTestId("file-card");
    await expect(images).toHaveCount(24);
    await images.first().getByRole("checkbox").tap();
    await page
      .getByRole("button", { name: "Next page", exact: true })
      .scrollIntoViewIfNeeded();
    const copy = page.getByRole("button", { name: "Copy links" });
    await expect(copy).toBeInViewport({ ratio: 1 });
    const more = page.getByRole("button", { name: "More selection actions" });
    await expect(more).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await more.tap();
    await page.getByRole("menuitem", { name: "Delete selected" }).tap();
    await expect(
      page.getByRole("dialog").getByRole("button", { name: "Confirm delete" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).tap();
    await more.tap();
    await page.getByRole("menuitem", { name: "Clear selection" }).tap();
    await expect(copy).toHaveCount(0);
  });
});

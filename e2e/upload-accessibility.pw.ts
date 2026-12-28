import { expect, login, test } from "./fixtures";

test.use({ reducedMotion: "reduce" });

for (const entry of ["homepage", "admin"]) {
  test(`${entry} supports keyboard navigation and accessible, paged upload results`, async ({
    page,
    service,
  }) => {
    await page.addInitScript(() => {
      let contents = "";
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            contents = text;
          },
          readText: async () => contents,
        },
      });
    });
    await login(page, service.url);
    if (entry === "homepage") await page.goto(service.url + "/");
    else await page.reload();
    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(main).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(main.locator(":focus")).toHaveCount(1);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await page.setViewportSize({ width: 320, height: 570 });
    if (entry === "admin") await button("Upload images").first().press("Enter");
    const choose = button("Choose files");
    await expect(choose).toBeEnabled();
    await page.emulateMedia({
      forcedColors: "active",
      reducedMotion: "reduce",
    });
    await choose.focus();
    await expect(choose).toHaveCSS("border-top-style", "solid");
    await expect(choose).toHaveCSS("outline-style", "solid");
    await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" });
    let id = 0;
    await page.route("**/api/files", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      id++;
      await route.fulfill({
        json: { id: String(id), url: service.url + "/mock/" + id },
      });
    });
    await page.route("**/mock/*", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"/>',
      }),
    );
    await page.getByTestId("upload-input").setInputFiles(
      Array.from({ length: 27 }, (_, i) => ({
        name: `summer-${i + 1}.svg`,
        mimeType: "image/svg+xml",
        buffer: Buffer.from("sample"),
      })),
    );
    const rows = page.getByTestId("upload-row");
    await expect(
      page.getByRole("status").filter({ hasText: "27/27 uploaded" }),
    ).toHaveCount(1);
    await expect(rows).toHaveCount(25);
    const pages = page.getByRole("combobox", { name: "Upload queue page" });
    await pages.focus();
    await page.keyboard.press("ArrowDown");
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute("aria-posinset", "26");
    await expect(rows.first()).toHaveAttribute("aria-setsize", "27");
    await page.keyboard.press("Tab");
    const copy = button("Copy").first();
    await expect(copy).toBeFocused();
    await expect(copy).toHaveAccessibleDescription("summer-26.svg");
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("status").filter({ hasText: "Copied" }),
    ).toBeVisible();
    await button("Copy all (27)").press("Enter");
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            new Set((await navigator.clipboard.readText()).split("\n")).size,
        ),
      )
      .toBe(27);
    await pages.selectOption("1");
    await page.getByTestId("upload-input").setInputFiles({
      name: "latest.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from("sample"),
    });
    await button("View queue").press("Enter");
    await expect(pages).toHaveValue("2");
    await expect(
      rows.last().getByRole("button", { name: "Copy", exact: true }),
    ).toHaveAccessibleDescription("latest.svg");
    await button("Clear completed").press("Enter");
    await expect(rows).toHaveCount(0);
    await expect(choose).toBeFocused();
    await expect(
      page.getByRole("status").filter({ hasText: "Upload queue cleared" }),
    ).toHaveCount(1);
  });
}

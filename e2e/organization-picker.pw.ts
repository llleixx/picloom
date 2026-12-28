import { test, expect, login } from "./fixtures";

for (const entry of ["homepage", "admin"]) {
  test(`${entry} loads only open pickers, debounces search and never creates on Enter`, async ({
    page,
    service,
  }) => {
    await login(page, service.url);
    const lookups: string[] = [];
    const created: string[] = [];
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/api\/(tags|collections)(\?|$)/, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === "POST") {
        const name = request.postDataJSON().name;
        created.push(name);
        await route.fulfill({ status: 201, json: { id: "new", name } });
        return;
      }
      const query = url.searchParams.get("q") ?? "";
      lookups.push(url.pathname + "?" + query);
      if (query === "Island") await delayed;
      const names = ["Island", "Forest"].filter((name) =>
        name.toLowerCase().includes(query.toLowerCase()),
      );
      await route.fulfill({
        json: names.map((name) => ({ id: name, name })),
        headers: { "X-Total-Count": String(names.length) },
      });
    });
    await page.goto(service.url + (entry === "homepage" ? "/" : "/app/images"));
    if (entry === "admin")
      await page
        .getByRole("button", { name: "Upload images", exact: true })
        .click();
    const open = page.getByRole("button", { name: "Add tags", exact: true });
    await expect(open).toBeVisible();
    expect(lookups).toEqual([]);
    await open.click();
    const picker = page.getByRole("group", { name: "Tags", exact: true });
    const search = picker.getByRole("textbox");
    const create = picker.getByRole("button", { name: "Create", exact: true });
    const forest = picker.getByRole("button", { name: "Forest", exact: true });
    await expect(forest).toBeVisible();
    expect(lookups).toEqual(["/api/tags?"]);
    await search.pressSequentially("Island");
    await expect(forest).not.toBeVisible();
    await expect
      .poll(() => lookups)
      .toEqual(["/api/tags?", "/api/tags?Island"]);
    await expect(create).toBeDisabled();
    await search.fill("forest");
    await search.press("Enter");
    await expect(forest).toBeVisible();
    await expect(create).toBeDisabled();
    release();
    await forest.click();
    await expect(
      page.getByRole("button", { name: "Remove Forest", exact: true }),
    ).toBeVisible();
    await expect(picker.getByRole("button", { name: "Island" })).toHaveCount(0);

    await search.fill("Unknown");
    await search.press("Enter");
    await expect(picker.getByText("No matching results")).toBeVisible();
    await expect(create).toBeEnabled();
    await search.dispatchEvent("compositionstart");
    await search.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await expect(create).toBeDisabled();
    await search.dispatchEvent("compositionend");
    await expect(create).toBeEnabled();
    expect(created).toEqual([]);
    await create.click();
    await expect(
      page.getByRole("button", { name: "Remove Unknown" }),
    ).toBeVisible();
    expect(created).toEqual(["Unknown"]);
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Remove Forest" }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Add collections", exact: true })
      .click();
    await expect.poll(() => lookups.at(-1)).toBe("/api/collections?");
  });
}

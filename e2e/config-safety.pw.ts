import { expect, login, test } from "./fixtures";

for (const [route, api, field] of [
  ["groups", "storage-groups", "Group name"],
  ["sources", "storage-sources", "Source name"],
  ["profiles", "upload-profiles", "Profile name"],
] as const) {
  test(`${route}: guard unsaved edits, clear stale drafts and retry the intended record`, async ({
    page,
    service,
  }) => {
    await login(page, service.url);
    const endpoint = service.url + "/api/" + api;
    const [first] = await (await page.request.get(endpoint)).json();
    const record = await (
      await page.request.get(endpoint + "/" + first.id)
    ).json();
    const second = { ...record, id: "record-b", name: "Record B" };
    const writes: string[] = [];
    let attempts = 0;
    await page.route(endpoint + "**", async (route) => {
      const request = route.request();
      if (request.method() !== "GET") {
        writes.push(request.method() + " " + request.url());
        return route.fulfill({ json: second });
      }
      if (request.url() === endpoint)
        return route.fulfill({
          json: [first, { ...first, id: second.id, name: second.name }],
        });
      if (request.url() === endpoint + "/" + second.id) {
        attempts++;
        if (attempts === 1)
          return route.fulfill({
            status: 503,
            json: { error: { code: "TEST", message: "Offline" } },
          });
        if (attempts === 2) return route.fulfill({ json: record });
        return route.fulfill({ json: second });
      }
      return route.continue();
    });

    await page.goto(service.url + "/app/config/" + route);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const name = page.getByLabel(field, { exact: true });
    await button("Edit").first().click();
    await name.fill("Unsaved draft A");
    await page.keyboard.press("Escape");
    await button("Keep editing").click();
    await expect(name).toHaveValue("Unsaved draft A");
    await button("Cancel").click();
    await button("Discard changes").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await button("Edit").last().click();
    await expect(page.getByRole("alert")).toContainText("Offline");
    await expect(page.getByRole("dialog")).toHaveAccessibleName(
      /Edit .*Record B/,
    );
    await expect(name).toHaveCount(0);
    await expect(button("Save")).toHaveCount(0);
    await button("Retry").click();
    await expect(page.getByRole("alert")).toContainText("Load failed");
    await expect(button("Save")).toHaveCount(0);
    await button("Retry").click();
    await expect(name).toHaveValue("Record B");
    expect(writes).toEqual([]);
    await name.fill("New name");
    await button("Save").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(writes).toEqual(["PUT " + endpoint + "/record-b"]);
  });
}

test("mobile group editor resets pending selections and skips confirmation for reverted changes", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(service.url + "/app/config/groups");
  const create = page.getByRole("button", { name: "Create", exact: true });
  const member = page.getByLabel("Storage member");
  const add = page.getByRole("button", { name: "Add member", exact: true });
  await create.click();
  const field = page.getByLabel("Group name");
  await field.fill("Temporary");
  await field.fill("");
  await member.selectOption({ index: 1 });
  const memberBox = (await member.boundingBox())!;
  expect((await add.boundingBox())!.y).toBeGreaterThan(
    memberBox.y + memberBox.height,
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await create.click();
  await expect(member).toHaveValue("");
  await expect(add).toBeDisabled();
});

test("a delayed group request can't replace a new draft, and Back respects unsaved edits", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page.getByRole("link", { name: "Storage Groups", exact: true }).click();
  const pending = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  let attempts = 0;
  await page.route("**/api/storage-groups/*", async (route) => {
    const result = await route.fetch();
    if (++attempts === 1) await pending.promise;
    else await second.promise;
    await route.fulfill({ response: result });
  });
  const edit = page.getByRole("button", { name: "Edit", exact: true }).first();
  const field = page.getByLabel("Group name");
  const dialog = page.getByRole("dialog");
  await edit.click();
  await expect(dialog.getByRole("status")).toBeVisible();
  await expect.poll(() => attempts).toBe(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await field.fill("New group");
  pending.resolve();
  await page.goBack();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(field).toHaveValue("New group");
  await page.mouse.click(20, 300);
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(dialog).toHaveCount(0);
  await edit.click();
  await expect(dialog.getByRole("status")).toBeVisible();
  await expect.poll(() => attempts).toBe(2);
  second.resolve();
  await expect(field).toHaveValue("Local");
  await expect(field).toBeFocused({ timeout: 1500 });
  await field.fill("Another draft");
  await page.goBack();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(
    page.getByRole("heading", { name: "Images", exact: true }),
  ).toBeVisible();
});

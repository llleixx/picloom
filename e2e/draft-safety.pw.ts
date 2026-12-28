import { test, expect, login } from "./fixtures";

test("guard changes in pipeline, user, collection and tag editors", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  for (const [path, trigger, label] of [
    ["config/pipelines", "Create", "Pipeline name"],
    ["users", "Create", "Username"],
    ["tokens", "Create token", "Token name"],
    ["collections", "Create collection", "Name"],
    ["tags", "Create tag", "Name"],
  ] as const) {
    await page.goto(service.url + "/app/" + path);
    await button(trigger).click();
    const field = dialog.getByLabel(label, { exact: true });
    await field.fill("Draft");
    await page.keyboard.press("Escape");
    await button("Keep editing").click();
    await expect(field).toHaveValue("Draft");
    await field.fill("");
    if (path === "config/pipelines") {
      await button("Add step").click();
      await button("Cancel").click();
      await button("Keep editing").click();
      await expect(dialog.getByLabel("Processor plugin")).toBeVisible();
      await button("Remove").click();
    }
    await button("Cancel").click();
    await expect(dialog).toHaveCount(0);
    await button(trigger).click();
    await field.fill("Discard this");
    await button("Close").click();
    await button("Discard changes").click();
    await expect(dialog).toHaveCount(0);
    await button(trigger).click();
    await expect(field).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});

test("pipeline edits cannot be silently overwritten while saving", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page.goto(service.url + "/app/config/pipelines");
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/pipelines", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await gate.promise;
    await route.fulfill({
      status: 503,
      json: { error: { code: "OFFLINE", message: "Offline" } },
    });
  });
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const field = dialog.getByLabel("Pipeline name");
  await field.fill("My draft");
  const pending = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/api/pipelines"),
  );
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await pending;
  try {
    expect(await field.isDisabled()).toBe(true);
    await expect(
      dialog.getByRole("button", { name: "Add step" }),
    ).toBeDisabled();
  } finally {
    gate.resolve();
  }
  await expect(field).toBeEnabled();
  await expect(field).toHaveValue("My draft");
});

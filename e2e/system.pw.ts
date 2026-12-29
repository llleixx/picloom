import { test, expect, login } from "./fixtures";

test.use({ scenario: "backup" });

test("PostgreSQL shows backup actions and warns before overwriting the database", async ({
  page,
  service,
}) => {
  await page.route("**/api/system/status", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), database: "postgres" },
    });
  });
  await login(page, service.url);
  await page.goto(service.url + "/app/system?view=system");
  await expect(page.getByText("No backups yet", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Import backup", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Create Backup", exact: true })
    .click();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Restoring overwrites Picloom data in PostgreSQL.",
  );
});

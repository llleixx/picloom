import { expect, login, test } from "./fixtures";

test.use({ viewport: { width: 320, height: 570 }, hasTouch: true });

for (const entry of ["homepage", "admin"]) {
  test(`${entry} keeps failed uploads out of the clipboard and distinguishes batches`, async ({
    page,
    service,
  }) => {
    await page.addInitScript(() => {
      let clipboard = "initial";
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text: string) => {
            clipboard = text;
          },
          readText: async () => clipboard,
        },
      });
    });
    await login(page, service.url);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    if (entry === "homepage") await page.goto(service.url + "/");
    else await button("Upload images").first().click();
    const choose = button("Choose files");
    await expect(choose).toBeEnabled();
    for (const key of ["Enter", "Space"]) {
      const dialog = page.waitForEvent("filechooser");
      await choose.press(key);
      await (await dialog).setFiles([]);
    }
    const input = page.getByTestId("upload-input");
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    await input.setInputFiles({
      name: "bad.png",
      mimeType: "image/png",
      buffer: Buffer.from("invalid"),
    });
    const failure = page.getByTestId("upload-row").first();
    await expect(failure.getByRole("alert")).toContainText("Invalid image");
    await expect(failure.locator("code")).toBeHidden();
    await failure.getByText("Request ID").click();
    await expect(failure.locator("code")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Copy all/ })).toHaveCount(
      0,
    );
    expect(await clipboard()).toBe("initial");
    for (const [i, color] of ["green", "blue"].entries()) {
      await input.setInputFiles({
        name: `island-sunset-photos-december-0${i + 1}.svg`,
        mimeType: "image/svg+xml",
        buffer: Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="${color}"/></svg>`,
        ),
      });
      await expect(page.getByText("Uploaded", { exact: true })).toHaveCount(
        i + 1,
      );
    }
    await expect(button("View queue")).toBeInViewport();
    await button("View queue").tap();
    await expect(
      page.getByRole("heading", { name: /Upload queue/i }),
    ).toBeFocused();
    const fields = page.getByRole("textbox", {
      name: "Upload result",
      exact: true,
    });
    const first = await fields.first().inputValue(),
      last = await fields.last().inputValue();
    expect(last).not.toBe(first);
    await button("Copy latest (1)").tap();
    await expect.poll(clipboard).toBe(last);
    await button("Copy all (2)").tap();
    await expect.poll(clipboard).toBe(first + "\n" + last);
    await button("Clear completed").tap();
    await expect(page.getByTestId("upload-row")).toHaveCount(1);
    await expect(failure).toContainText("bad.png");
    for (const url of [first, last])
      expect((await page.request.get(url)).ok()).toBeTruthy();
    await button("Remove from queue").tap();
    await expect(button("View queue")).toHaveCount(0);
    await expect(choose).toBeEnabled();
  });
  test(`${entry} leaves available profiles usable when the default fails`, async ({
    page,
    service,
  }) => {
    await login(page, service.url);
    await page.route(
      "**/api/upload-defaults",
      (r) =>
        r.fulfill({
          status: 503,
          json: { error: { code: "TEST", message: "Offline" } },
        }),
      { times: 1 },
    );
    if (entry === "homepage") await page.goto(service.url + "/");
    else
      await page
        .getByRole("button", { name: "Upload images", exact: true })
        .first()
        .click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("You can still choose a profile");
    const profile = page.getByRole("combobox", {
      name: "Upload profile",
      exact: true,
    });
    await profile.selectOption({ index: 1 });
    const id = await profile.inputValue();
    expect(id).toBeTruthy();
    const choose = page.getByRole("button", { name: "Choose files" });
    await expect(choose).toBeEnabled();
    await alert.getByRole("button", { name: "Retry" }).click();
    await expect(alert).toBeHidden();
    await expect(profile).toHaveValue(id);
    await expect(choose).toBeEnabled();
  });
}

test("a long brand fits both screens and guest sign-in returns to upload", async ({
  page,
  service,
}) => {
  const name = "PicloomDesignResourcesArchive";
  await page.route("**/api/client-settings", async (r) => {
    const response = await r.fetch(),
      json = await response.json();
    json.content["en-US"].name = name;
    await r.fulfill({ response, json });
  });
  const checkWidth = async () => {
    await expect(page.getByText(name, { exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  };
  await page.goto(service.url + "/");
  await checkWidth();
  await page.getByRole("link", { name: "Sign in to upload" }).tap();
  await page.getByLabel("Username", { exact: true }).fill("admin");
  await checkWidth();
  await page.getByLabel("Password", { exact: true }).fill("test-password-123");
  await page.getByRole("button", { name: "Sign in" }).tap();
  await expect(page).toHaveURL(service.url + "/");
  await expect(
    page.getByRole("button", { name: "Choose files" }),
  ).toBeEnabled();
});

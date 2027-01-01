import { readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import type { Page, Response } from "@playwright/test";
import { test, expect, login } from "./fixtures";
import type {
  ProcessingOption,
  ProcessingRunInput,
  ProcessingRun,
} from "../shared/processing";
test.use({ scenario: "seed" });

async function downloadPreview(page: Page, name: string, preview: Response) {
  const sheet = page.getByTestId("manual-processing");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    sheet.getByRole("link", { name, exact: true }).click(),
  ]);
  expect(await readFile(await download.path())).toEqual(await preview.body());
  await expect(sheet.getByTestId("processing-preview")).toBeVisible();
  return download.suggestedFilename();
}

test("an existing image can be processed directly and only changes on approval", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page
    .getByTestId("file-card")
    .first()
    .getByRole("button", { name: /^Open / })
    .click();
  const before = new URL(page.url()).searchParams.get("file")!;
  const file = async (id: string) =>
    (await page.request.get(service.url + "/api/files/" + id)).json();
  const original = await file(before);
  await page
    .getByRole("button", { name: "Process image", exact: true })
    .click();
  const sheet = page.getByTestId("manual-processing");
  const picker = sheet.getByLabel("Plugin or preset");
  await picker.selectOption({ label: "Image Processing · 1.0.0" });
  await sheet.getByLabel("Width", { exact: true }).fill("160");
  await sheet.getByLabel("Output format").selectOption({ label: "webp" });
  const processed = page.waitForResponse("**/api/processing-runs/*/preview");
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  const preview = sheet.getByTestId("processing-preview");
  await expect(preview.getByText(/160 × 120/)).toBeVisible();
  expect(
    await downloadPreview(page, "Download result", await processed),
  ).toMatch(/\.webp$/);
  expect((await file(before)).width).toBe(original.width);
  await sheet.getByRole("button", { name: "Adjust settings" }).click();
  await sheet.getByLabel("Width", { exact: true }).fill("240");
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  await expect(preview.getByText(/240 × 180/)).toBeVisible();
  await sheet.getByRole("button", { name: "Confirm replacement" }).click();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("file"))
    .not.toBe(before);
  const id = new URL(page.url()).searchParams.get("file")!;
  expect(id).toBeTruthy();
  expect(await file(id)).toMatchObject({
    width: 240,
    height: 180,
    url: original.url,
  });
  await page
    .getByRole("button", { name: "Process image", exact: true })
    .click();
  await picker.selectOption({ label: "Image Processing · 1.0.0" });
  await sheet.getByLabel("Width", { exact: true }).fill("120");
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  await expect(preview.getByText(/120 × 90/)).toBeVisible();
  await page.keyboard.press("Escape");
  const historyLink = page
    .getByTestId("detail-body")
    .getByRole("link", { name: "Processing history" });
  const history = page.getByRole("dialog", { name: "Processing history" });
  await historyLink.click();
  await expect(page).toHaveURL(new RegExp("history=" + id));
  await history.getByRole("button", { name: "Review preview" }).click();
  const historyUrl = page.url();
  await sheet.getByRole("button", { name: "Compare full size" }).click();
  await expect(
    page.getByTestId("image-viewer").getByRole("img", { name: "Processed" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(historyUrl);
  await sheet.getByRole("button", { name: "Confirm replacement" }).click();
  await expect(sheet.getByText(/Succeeded 1/)).toBeVisible();
  await page.keyboard.press("Escape");
  const completed = history
    .getByRole("article")
    .filter({ hasText: "Completed" });
  await expect(completed).toHaveCount(2);
  await expect(
    history.getByRole("heading", { name: "Independent processing" }),
  ).toBeVisible();
  await expect(
    history.getByRole("heading", { name: "Post-Save Pipeline" }),
  ).toHaveCount(0);
  await page.goBack();
  await expect(historyLink).toBeVisible();
  const detailUrl = page.url();
  const latest = new URL(detailUrl).searchParams.get("file")!;
  expect(latest).not.toBe(id);
  expect(await file(latest)).toMatchObject({ width: 120, url: original.url });
  await historyLink.click();
  await expect(page).toHaveURL(new RegExp("history=" + latest));
  await completed.last().getByRole("button").click();
  await sheet.getByRole("link", { name: latest }).click();
  await expect(sheet).toBeHidden();
  await expect(history).toBeHidden();
  await expect(page).toHaveURL(detailUrl);
  await expect(historyLink).toBeVisible();
});

test("a processing preset can be saved, edited and removed without a pipeline", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page.getByRole("link", { name: "Processing presets" }).click();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Preset name").fill("Blog images");
  await sheet
    .getByLabel("Plugin", { exact: true })
    .selectOption({ label: "Image Processing · 1.0.0" });
  await sheet.getByLabel("Let members").check();
  await sheet.getByLabel("Allow changes to Width", { exact: true }).uncheck();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Available to members")).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(
    sheet.getByLabel("Allow changes to Width", { exact: true }),
  ).not.toBeChecked();
  await sheet.getByLabel("Let members").uncheck();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Admins only")).toBeVisible();
  await page
    .getByRole("button", { name: "More actions for Blog images" })
    .click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Confirm delete" }).click();
  await expect(page.getByText(/No processing presets yet/)).toBeVisible();
});

test("mobile batch asks before external calls and retries only the failed items", async ({
  page,
  service,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const option: ProcessingOption = {
    name: "Classify",
    pluginId: "third-party.label",
    version: "1.3.0",
    kind: "organize",
    external: true,
    source: { type: "preset", presetId: "labels", configVersion: 4 },
    defaultLocale: "en-US",
    messages: { "en-US": { "package.name": "Test labels" } },
    paramsSchema: {
      type: "object",
      properties: {
        switcher: { type: "boolean" },
        weight: { type: "integer" },
      },
      additionalProperties: false,
    },
    defaultParams: { switcher: true },
  };
  await page.route("**/api/processing-options", (route) =>
    route.fulfill({ json: [option] }),
  );
  const submitted: ProcessingRunInput[] = [];
  let run: ProcessingRun;
  await page.route("**/api/processing-runs", (route) => {
    const body = route.request().postDataJSON() as ProcessingRunInput;
    submitted.push(body);
    if (submitted.length === 1) return route.abort();
    run = {
      ...option,
      id: "run",
      status: "partial",
      confirmed: true,
      createdAt: Date.now(),
      items: body.fileIds.map((fileId, i) => ({
        id: "item-" + i,
        fileId,
        resultFileId: null,
        currentFileId: fileId,
        status: i ? "failed" : "success",
        error: i ? "PROCESSING_INTERRUPTED" : null,
      })),
    };
    return route.fulfill({
      status: 202,
      json: {
        ...run,
        status: "pending",
        items: run.items.map((item) => ({
          ...item,
          status: "pending",
          error: null,
        })),
      },
    });
  });
  let polls = 0;
  await page.route("**/api/processing-runs/run", (route) =>
    ++polls === 1 ? route.abort() : route.fulfill({ json: run }),
  );
  let retried: unknown;
  await page.route("**/api/processing-runs/run/retry", (route) => {
    retried = route.request().postDataJSON();
    return route.fulfill({
      status: 202,
      json: {
        ...run,
        status: "partial",
        items: run.items.map((item) =>
          item.id === "item-1"
            ? { ...item, status: "success", error: null }
            : item,
        ),
      },
    });
  });
  await login(page, service.url);
  const cards = page.getByTestId("file-card");
  for (let i = 0; i < 3; i++) await cards.nth(i).getByRole("checkbox").check();
  await page.getByRole("button", { name: "More selection actions" }).click();
  await page.getByRole("menuitem", { name: "Process images" }).click();
  const sheet = page.getByTestId("manual-processing");
  await sheet
    .getByLabel("Plugin or preset")
    .selectOption({ label: "Classify" });
  await sheet.getByLabel("switcher").selectOption("false");
  await sheet.getByLabel("weight").fill("0");
  const start = sheet.getByRole("button", { name: "Start processing" });
  await expect(start).toBeDisabled();
  await sheet.getByRole("checkbox", { name: /I agree/ }).check();
  await start.click();
  await expect(sheet.getByRole("alert")).toBeVisible();
  await start.click();
  const retry = sheet.getByRole("button", { name: /Retry selected/ });
  await sheet
    .getByRole("checkbox", { name: /^Retry / })
    .last()
    .uncheck();
  await expect(retry).toHaveText("Retry selected (1)");
  await expect(sheet.getByRole("link", { name: /Download/ })).toHaveCount(0);
  await expect(retry).toBeDisabled();
  expect(polls).toBe(2);
  expect(submitted).toHaveLength(2);
  expect(submitted[0]).toEqual(submitted[1]);
  expect(submitted[0]).toMatchObject({
    source: option.source,
    confirmedExternal: true,
    params: { switcher: false, weight: 0 },
  });
  expect(submitted[0]!.fileIds).toHaveLength(3);
  await sheet.getByRole("checkbox", { name: /Retrying/ }).check();
  await retry.click();
  await expect(sheet.getByText(/Succeeded 2 .* Failed 1/)).toBeVisible();
  expect(retried).toEqual({ itemIds: ["item-1"], confirmedExternal: true });
  expect(await sheet.evaluate((e) => e.scrollWidth <= innerWidth)).toBe(true);
});

test("copying a saved step creates an independent disabled preset", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const { csrfToken } = await (
    await page.request.get(service.url + "/api/auth/session")
  ).json();
  const pipeline = await page.request.post(service.url + "/api/pipelines", {
    headers: { "X-CSRF-Token": csrfToken },
    data: {
      name: "Resize",
      kind: "post_save",
      steps: [
        { pluginId: "builtin.sharp", version: "1.0.0", config: { w: 100 } },
      ],
    },
  });
  expect(pipeline.status()).toBe(201);
  await page.getByRole("link", { name: "Processing presets" }).click();
  await page.getByRole("button", { name: "Copy from pipeline" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Post-save step")
    .selectOption({ label: "Resize · Step 1 · Image Processing" });
  await dialog.getByLabel("Preset name").fill("Small");
  await dialog.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(dialog.getByLabel("Enable this preset")).not.toBeChecked();
  await expect(dialog.getByLabel("Let members")).not.toBeChecked();
  await expect(dialog.getByLabel("Width", { exact: true }).first()).toHaveValue(
    "100",
  );
});

test("batch preview uses the selected sample and confirms replacement for both images", async ({
  page,
  service,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, service.url);
  await expect(
    page.getByRole("link", { name: "My processing tasks" }),
  ).toBeVisible();
  const cards = page.getByTestId("file-card");
  for (let i = 0; i < 2; i++) await cards.nth(i).getByRole("checkbox").check();
  await page.getByRole("button", { name: "More selection actions" }).click();
  await page.getByRole("menuitem", { name: "Process images" }).click();
  const sheet = page.getByTestId("manual-processing");
  await sheet
    .getByLabel("Plugin or preset")
    .selectOption({ label: "Image Processing · 1.0.0" });
  const [sample] = await sheet
    .getByLabel("Preview image")
    .selectOption({ index: 1 });
  await sheet.getByLabel("Width", { exact: true }).fill("200");
  const posted = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      request.url().endsWith("/api/processing-runs"),
  );
  const processed = page.waitForResponse("**/api/processing-runs/*/preview");
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  expect((await posted).postDataJSON().fileIds[0]).toBe(sample);
  const confirm = sheet.getByRole("button", { name: "Replace 2 images" });
  await expect(confirm).toBeEnabled();
  expect(
    await downloadPreview(page, "Download sample", await processed),
  ).toMatch(/\.png$/);
  expect(await sheet.evaluate((e) => e.scrollWidth <= innerWidth)).toBe(true);
  await confirm.click();
  await expect(sheet.getByText(/Succeeded 2/)).toBeVisible();
});

test("history keeps the gallery selection and opens old links in a drawer", async ({
  page,
  service,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, service.url);
  const gallery = service.url + "/app/images?order=asc";
  await page.goto(gallery);
  const checkbox = page.getByTestId("file-card").first().getByRole("checkbox");
  await checkbox.check();
  await page.getByRole("link", { name: "My processing tasks" }).click();
  const tasks = page.getByRole("dialog", { name: "My processing tasks" });
  await expect(tasks.getByText("No processing tasks yet.")).toBeVisible();
  await expect(page).toHaveURL(gallery + "&history=all");
  expect(await tasks.evaluate((e) => e.scrollWidth <= innerWidth)).toBe(true);
  await page.goBack();
  await expect(page).toHaveURL(gallery);
  await expect(tasks).toBeHidden();
  await expect(checkbox).toBeChecked();

  await page.goto(service.url + "/app/processing-runs?fileId=older-image");
  await expect(page).toHaveURL(service.url + "/app/images?history=older-image");
  const history = page.getByRole("dialog", { name: "Processing history" });
  await history.getByRole("link", { name: "View all tasks" }).click();
  await expect(page).toHaveURL(service.url + "/app/images?history=all");
  await tasks.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(service.url + "/app/images");
});

test("history stops polling when the pipeline replaces the open image", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page.clock.install();
  let missing = false;
  let requests = 0;
  await page.route("**/api/files/*/operations", (route) => {
    requests++;
    if (missing)
      return route.fulfill({
        status: 404,
        json: { error: { code: "NOT_FOUND" } },
      });
    return route.fulfill({
      json: {
        replicas: [],
        tasks: [
          {
            id: "pipeline",
            kind: "action",
            status: "running",
            attempts: 1,
            pipelineId: "resize",
            replicaId: null,
            error: null,
            retryError: null,
          },
        ],
      },
    });
  });
  await page
    .getByTestId("file-card")
    .first()
    .getByRole("button", { name: /^Open / })
    .click();
  await page.getByRole("link", { name: "Processing history" }).click();
  const history = page.getByRole("dialog", { name: "Processing history" });
  const pipeline = history.getByRole("region", { name: "Post-Save Pipeline" });
  await expect(pipeline).toContainText("Running");
  missing = true;
  await page.clock.fastForward(3000);
  await expect(history).toContainText("This image is no longer available");
  await expect(pipeline).toHaveCount(0);
  await expect(
    history.getByRole("link", { name: "View all tasks" }),
  ).toBeVisible();
  const stopped = requests;
  await page.clock.fastForward(6000);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("detail-body")).toHaveCount(0);
  expect(requests).toBe(stopped);
});

test("a preview can be reopened and discarded from history", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page
    .getByTestId("file-card")
    .first()
    .getByRole("button", { name: /^Open / })
    .click();
  const before = new URL(page.url()).searchParams.get("file")!;
  await page
    .getByRole("button", { name: "Process image", exact: true })
    .click();
  const sheet = page.getByTestId("manual-processing");
  await sheet
    .getByLabel("Plugin or preset")
    .selectOption({ label: "Image Processing · 1.0.0" });
  await sheet.getByLabel("Width", { exact: true }).fill("64");
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  await expect(
    sheet.getByRole("button", { name: "Confirm replacement" }),
  ).toBeEnabled();
  await page.goto(service.url + "/app/images");
  await expect(
    page
      .getByRole("navigation")
      .getByRole("link", { name: "My processing tasks" }),
  ).toHaveCount(0);
  const details: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "GET" &&
      /\/api\/processing-runs\/[^/]+$/.test(request.url())
    )
      details.push(request.url());
  });
  await page
    .getByRole("main")
    .getByRole("link", { name: "My processing tasks" })
    .click();
  await expect(page).toHaveURL(service.url + "/app/images?history=all");
  await expect(page).toHaveTitle(/Images/);
  const tasks = page.getByRole("dialog", { name: "My processing tasks" });
  const review = tasks.getByRole("button", { name: "Review preview" });
  await expect(review).toBeVisible();
  expect(details).toHaveLength(0);
  await page.clock.install();
  const processed = page.waitForResponse("**/api/processing-runs/*/preview");
  await review.click();
  await expect(sheet.getByTestId("processing-preview")).toBeVisible();
  await downloadPreview(page, "Download result", await processed);
  expect(details).toHaveLength(1);
  const compare = sheet.getByRole("button", { name: "Compare full size" });
  await compare.click();
  await expect(page.getByTestId("image-viewer")).toBeVisible();
  await page.clock.fastForward("15:01");
  await expect(page).toHaveURL(service.url + "/app/images?history=all");
  await expect(page.getByTestId("image-viewer")).toBeHidden();
  await expect(compare).toBeDisabled();
  await expect(sheet.getByText(/This preview has expired/)).toBeVisible();
  await expect(
    sheet.getByRole("link", { name: "Download result" }),
  ).toHaveCount(0);
  await expect(
    sheet.getByRole("button", { name: "Confirm replacement" }),
  ).toBeDisabled();
  await sheet.getByRole("button", { name: "Discard preview" }).click();
  await expect(sheet.getByText("Cancelled", { exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Back to tasks" }).click();
  await expect(tasks.getByText("Cancelled", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(service.url + "/app/images");
  expect(
    (
      await (
        await page.request.get(service.url + "/api/files/" + before)
      ).json()
    ).width,
  ).toBe(640);
});

async function prepareBatch(page: Page, url: string) {
  await login(page, url);
  const cards = page.getByTestId("file-card");
  for (let i = 0; i < 2; i++) await cards.nth(i).getByRole("checkbox").check();
  await page.getByRole("button", { name: "Process images" }).click();
  const sheet = page.getByTestId("manual-processing");
  await sheet
    .getByLabel("Plugin or preset")
    .selectOption({ label: "Image Processing · 1.0.0" });
  await sheet.getByLabel("Width", { exact: true }).fill("123");
  return sheet;
}

async function replaceSecondImage(page: Page, url: string) {
  const second = page.getByLabel("Preview image").locator("option").nth(1);
  const name = await second.innerText();
  const id = await second.getAttribute("value");
  const { csrfToken } = await (
    await page.request.get(url + "/api/auth/session")
  ).json();
  const [, , replacement] = await (
    await page.request.get(url + "/api/files?limit=3")
  ).json();
  const replaced = await page.request.post(
    url + "/api/files/" + id + "/replace",
    {
      headers: { "X-CSRF-Token": csrfToken },
      data: {
        replacementId: replacement.id,
        replacementPath: new URL(replacement.url).pathname,
      },
    },
  );
  expect(replaced.ok()).toBe(true);
  return name;
}

test("batch approval excludes unavailable images and explains why", async ({
  page,
  service,
}) => {
  const sheet = await prepareBatch(page, service.url);
  const name = await replaceSecondImage(page, service.url);
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  await expect(sheet.getByTestId("processing-preview")).toBeVisible();
  await expect(
    sheet.getByRole("listitem").filter({ hasText: name }),
  ).toContainText(/Not found|image or its processing settings changed/);
  await expect(sheet.getByText("Ready for replacement: 1")).toBeVisible();
  await expect(
    sheet.getByRole("link", { name: "Download sample" }),
  ).toBeVisible();
  await expect(sheet).not.toContainText("replace all 2 images");
  await sheet.getByRole("button", { name: "Replace 1 image" }).click();
  await expect(sheet.getByText(/Succeeded 1 .* Failed 1/)).toBeVisible();
  await sheet.getByText("Close", { exact: true }).click();
  const tasksLink = page.getByRole("link", { name: "My processing tasks" });
  await expect(tasksLink).toContainText("1");
  await tasksLink.click();
  const tasks = page.getByRole("dialog", { name: "My processing tasks" });
  const batch = tasks.getByRole("article");
  await expect(batch).toContainText("Partially completed");
  await batch.getByRole("button", { name: "View batch" }).click();
  await sheet.getByRole("link").click();
  await page
    .getByTestId("detail-body")
    .getByRole("link", { name: "Processing history" })
    .click();
  const history = page.getByRole("dialog", { name: "Processing history" });
  const item = history.getByRole("article");
  await expect(item.getByText("Completed", { exact: true })).toBeVisible();
  await expect(item).not.toContainText("Partially completed");
  await item.getByRole("button", { name: "View batch" }).click();
  await expect(sheet.getByText(/Succeeded 1 .* Failed 1/)).toBeVisible();
});

test("closing a running batch refreshes the gallery and keeps later selections", async ({
  page,
  service,
}) => {
  const sheet = await prepareBatch(page, service.url);
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  const confirm = sheet.getByRole("button", { name: "Replace 2 images" });
  await expect(confirm).toBeEnabled();
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/processing-runs/*", async (route) => {
    await gate.promise;
    await route.continue();
  });
  await confirm.click();
  await sheet.getByText("Close", { exact: true }).click();
  const cards = page.getByTestId("file-card");
  const other = cards.nth(2).getByRole("checkbox");
  await other.check();
  gate.resolve();
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  await expect(cards.filter({ hasText: "123 × 92" })).toHaveCount(2);
  await expect(other).toBeChecked();
  await cards.first().getByRole("checkbox").check();
  await page.getByRole("button", { name: "Process images" }).click();
  await sheet
    .getByLabel("Plugin or preset")
    .selectOption({ label: "Image Processing · 1.0.0" });
  await sheet.getByLabel("Width", { exact: true }).fill("80");
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  await expect(confirm).toBeEnabled();
});

test("a lost retry response recovers the preview without repeating the request", async ({
  page,
  service,
}) => {
  const sheet = await prepareBatch(page, service.url);
  const key = await sheet
    .getByLabel("Preview image")
    .locator("option")
    .first()
    .innerText();
  const path = join(
    service.root,
    "originals",
    key.slice(0, 2),
    key.slice(2, 4),
    key,
  );
  await rename(path, path + ".paused");
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  const retry = sheet.getByRole("button", { name: "Retry failed items" });
  await expect(retry).toBeEnabled();
  await rename(path + ".paused", path);
  const responses: number[] = [];
  await page.route("**/api/processing-runs/*/retry", async (route) => {
    const accepted = await route.fetch();
    responses.push(accepted.status());
    await route.abort();
  });
  await retry.click();
  await expect(sheet.getByTestId("processing-preview")).toBeVisible();
  await expect(sheet.getByRole("alert")).toHaveCount(0);
  expect(responses).toEqual([202]);
});

test("closing after a lost confirmation response still reconciles the selected images", async ({
  page,
  service,
}) => {
  const sheet = await prepareBatch(page, service.url);
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  const confirm = sheet.getByRole("button", { name: "Replace 2 images" });
  await expect(confirm).toBeEnabled();
  const confirmations: number[] = [];
  await page.route("**/api/processing-runs/*/confirm", async (route) => {
    const response = await route.fetch();
    confirmations.push(response.status());
    await route.abort();
  });
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/processing-runs/*", async (route) => {
    await gate.promise;
    await route.continue();
  });
  await confirm.click();
  await expect(sheet.getByRole("alert")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).not.toBeVisible();
  gate.resolve();
  const cards = page.getByTestId("file-card");
  await expect(cards.filter({ hasText: "123 × 92" })).toHaveCount(2);
  await expect(cards.getByRole("checkbox", { checked: true })).toHaveCount(0);
  expect(confirmations).toEqual([202]);
});

test("full-size comparisons reuse one batch preview and preserve the sheet", async ({
  page,
  service,
}) => {
  const sheet = await prepareBatch(page, service.url);
  const requests: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().includes("/api/processing-runs") &&
      request.method() === "POST"
    )
      requests.push(request.url());
  });
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  await sheet.getByRole("button", { name: "Compare full size" }).click();
  const viewer = page.getByTestId("image-viewer");
  const original = viewer.getByRole("img", { name: "Original" });
  const processed = viewer.getByRole("img", { name: "Processed" });
  await expect(original).toHaveAttribute(
    "src",
    /\/api\/files\/[^/]+\/preview$/,
  );
  await expect(original).toHaveJSProperty("naturalWidth", 640);
  await expect(processed).toHaveJSProperty("naturalWidth", 123);
  await expect(viewer.getByRole("navigation")).toHaveCount(0);
  const divider = viewer.getByRole("slider");
  await expect(divider).toHaveValue("50");
  await divider.press("ArrowRight");
  await expect(divider).toHaveValue("51");
  const bounds = (await divider.boundingBox())!;
  await page.mouse.move(735, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(355, bounds.y + bounds.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(Number(await divider.inputValue())).toBeLessThan(30);
  const button = (name: string) =>
    viewer.getByRole("button", { name, exact: true });
  await button("Side by side").click();
  await button("Zoom in").click();
  const width = async (image: typeof original) =>
    (await image.boundingBox())!.width;
  expect(await width(original)).toBeCloseTo(await width(processed), 0);
  const linked = await width(original);
  await button("Sync zoom and pan").click();
  await button("Zoom in").click();
  expect(await width(original)).toBe(linked);
  expect(await width(processed)).toBeGreaterThan(linked);
  await button("Toggle").click();
  await expect(original).toBeHidden();
  const initial = await width(processed);
  await page.keyboard.down("Space");
  await expect(original).toBeVisible();
  await expect(processed).toBeHidden();
  await page.keyboard.up("Space");
  await expect(processed).toBeVisible();
  expect(await width(processed)).toBe(initial);
  await button("Original").click();
  await expect(original).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(
    sheet.getByRole("button", { name: "Replace 2 images" }),
  ).toBeEnabled();
  await sheet.getByRole("button", { name: "Adjust settings" }).click();
  await expect(sheet.getByLabel("Width", { exact: true })).toHaveValue("123");
  expect(
    requests.filter((url) => url.endsWith("/processing-runs")),
  ).toHaveLength(1);
  await expect(
    page.getByTestId("file-card").locator("input:checked"),
  ).toHaveCount(2);
});

test.describe("touch comparison", () => {
  test.use({ hasTouch: true });
  test("a crop starts side by side, pinch spans the slider and a hold reveals the original", async ({
    page,
    service,
  }) => {
    const sheet = await prepareBatch(page, service.url);
    await sheet.getByLabel("Height", { exact: true }).fill("123");
    await sheet.getByLabel("Fit", { exact: true }).selectOption("cover");
    await sheet.getByRole("button", { name: "Generate preview" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await sheet.getByRole("button", { name: "Compare full size" }).tap();
    const viewer = page.getByTestId("image-viewer");
    const original = viewer.getByRole("img", { name: "Original" });
    const result = viewer.getByRole("img", { name: "Processed" });
    await expect(result).toHaveJSProperty("naturalHeight", 123);
    const top = (await original.boundingBox())!;
    expect((await result.boundingBox())!.y).toBeGreaterThanOrEqual(
      top.y + top.height,
    );
    await viewer.getByRole("button", { name: "Slider", exact: true }).tap();
    const touch = await page.context().newCDPSession(page);
    const dispatch = (
      type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
      ...xs: number[]
    ) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: xs.map((x, id) => ({ x, y: 410, id })),
      });
    await dispatch("touchStart", 145, 245);
    await dispatch("touchMove", 85, 305);
    await dispatch("touchEnd");
    await expect
      .poll(async () => (await result.boundingBox())!.width)
      .toBeGreaterThan(600);
    await dispatch("touchStart", 195);
    await dispatch("touchMove", 310);
    await dispatch("touchEnd");
    await expect
      .poll(async () => Number(await viewer.getByRole("slider").inputValue()))
      .toBeGreaterThan(65);
    await viewer.getByRole("button", { name: "Toggle", exact: true }).tap();
    await expect(original).toBeHidden();
    await dispatch("touchStart", 150);
    await expect(original).toBeVisible();
    await dispatch("touchCancel");
    await expect(result).toBeVisible();
    await page.goBack();
    await expect(
      sheet.getByRole("button", { name: "Adjust settings" }),
    ).toBeVisible();
  });
});

test("retrying image details opens the existing comparison", async ({
  page,
  service,
}) => {
  const sheet = await prepareBatch(page, service.url);
  const sample = await sheet.getByLabel("Preview image").inputValue();
  await page.route(
    "**/api/files/" + sample,
    (route) =>
      route.fulfill({ status: 503, json: { error: { code: "UNAVAILABLE" } } }),
    { times: 1 },
  );
  await sheet.getByRole("button", { name: "Generate preview" }).click();
  const preview = sheet.getByTestId("processing-preview");
  await expect(preview.getByRole("alert")).toContainText("Service unavailable");
  await preview.getByRole("button", { name: "Retry", exact: true }).click();
  await sheet.getByRole("button", { name: "Compare full size" }).click();
  await expect(
    page.getByTestId("image-viewer").getByRole("img", { name: "Original" }),
  ).toBeVisible();
});

for (const replaced of [false, true]) {
  test(`an expired comparison keeps the valid selection ${replaced ? "after a replacement" : "for the whole batch"}`, async ({
    page,
    service,
  }) => {
    const sheet = await prepareBatch(page, service.url);
    if (replaced) await replaceSecondImage(page, service.url);
    await sheet.getByRole("button", { name: "Generate preview" }).click();
    await sheet.getByRole("button", { name: "Compare full size" }).click();
    await expect(
      page.getByTestId("image-viewer").getByRole("img", { name: "Processed" }),
    ).toBeVisible();
    await service.restart();
    await expect(sheet.getByText(/This preview has expired/)).toBeVisible({
      timeout: 16000,
    });
    await expect(page.getByTestId("image-viewer")).toBeHidden();
    await sheet.getByRole("button", { name: "Adjust settings" }).click();
    await expect(sheet.getByLabel("Width", { exact: true })).toHaveValue("123");
    await expect(
      page.getByTestId("file-card").locator("input:checked"),
    ).toHaveCount(replaced ? 1 : 2);
  });
}

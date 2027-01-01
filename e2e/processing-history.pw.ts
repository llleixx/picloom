import { test, expect, login } from "./fixtures";

test.use({ scenario: "seed" });

const failedTask = {
  id: "notify",
  kind: "action",
  status: "failed",
  attempts: 1,
  pipelineId: "publish",
  replicaId: null,
  error: "ACTION_FAILED",
  failedStep: { id: "hook", name: "Notify subscribers" },
  retryError: null,
};

test("a retry survives reopening history and updates the gallery until it settles", async ({
  page,
  service,
}) => {
  let running = false;
  await page.route("**/api/files?*", async (route) => {
    const response = await route.fetch();
    const files = await response.json();
    files[0].postSaveIssue = !running;
    await route.fulfill({ response, json: files });
  });
  await page.route("**/api/files/*/operations", (route) => {
    const task = running
      ? { ...failedTask, status: "running", error: null, failedStep: null }
      : failedTask;
    return route.fulfill({ json: { replicas: [], tasks: [task] } });
  });
  const release = Promise.withResolvers<void>();
  await page.route("**/api/tasks/notify/retry", async (route) => {
    await release.promise;
    running = true;
    await route.fulfill({ json: { ok: true } });
  });
  await login(page, service.url);
  const card = page.getByTestId("file-card").first();
  await expect(card).toContainText("Post-save processing failed");
  await card.getByRole("button", { name: /^Open / }).click();
  const link = page.getByRole("link", { name: "Processing history" });
  await link.click();
  const retry = page.getByRole("button", { name: "Retry task" });
  await retry.click();
  await expect(retry).toBeDisabled();
  await page.keyboard.press("Escape");
  await link.click();
  await expect(retry).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(link).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("detail-body")).toBeHidden();
  release.resolve();
  await expect(card).not.toContainText("Post-save processing failed");
  await page.route(
    "**/api/files/*/operations",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  running = false;
  await expect(card).toContainText("Post-save processing failed");
});

test("the gallery picks up tags when independent processing finishes in another session", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  await page.clock.install();
  const tags = [{ id: "forest", name: "Forest" }];
  let pending = true;
  await page.route("**/api/files/*", async (route) => {
    const response = await route.fetch();
    const file = await response.json();
    file.backgroundPending = pending;
    if (!pending) file.tags = tags;
    await route.fulfill({ response, json: file });
  });
  const card = page.getByTestId("file-card").first();
  await card.getByRole("button", { name: /^Open / }).click();
  const detail = page.getByTestId("detail-body");
  const processImage = detail.getByRole("button", { name: "Process image" });
  await expect(processImage).toBeDisabled();
  await page.route("**/api/files?*", async (route) => {
    const response = await route.fetch();
    const files = await response.json();
    files[0].tags = tags;
    await route.fulfill({ response, json: files });
  });
  pending = false;
  await page.clock.fastForward(3000);
  await expect(processImage).toBeEnabled();
  await expect(detail.getByText("Forest")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toContainText("Forest");
});

test("a blocked image hides conflicting retries and keeps its history after a failed deletion", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  let status = "blocked";
  await page.route("**/api/files/*", async (route) => {
    const response = await route.fetch();
    const file = await response.json();
    file.status = status;
    file.processingResults = [
      {
        stepId: "review",
        pluginId: "test.review",
        pluginVersion: "1.0.0",
        completedAt: Date.now(),
        status: "block",
      },
    ];
    await route.fulfill({ response, json: file });
  });
  const task = { ...failedTask, retryError: "CONFLICT" };
  await page.route("**/api/files/*/operations", (route) =>
    route.fulfill({ json: { replicas: [], tasks: [task] } }),
  );
  const card = page.getByTestId("file-card").first();
  await card.getByRole("button", { name: /^Open / }).click();
  const link = page.getByRole("link", { name: "Processing history" });
  await link.click();
  const pipeline = page.getByRole("region", { name: "Post-Save Pipeline" });
  await expect(pipeline).toContainText("Notify subscribers");
  await expect(
    pipeline.getByRole("button", { name: "Retry task" }),
  ).toHaveCount(0);
  await expect(pipeline).not.toContainText("Configuration changed");
  await page.keyboard.press("Escape");
  await expect(link).toBeVisible();

  status = "delete_failed";
  await page.unroute("**/api/files/*/operations");
  await page.reload();
  await expect(page.getByTestId("detail-body")).toContainText("Delete failed");
  await expect(link).toBeVisible();
  await link.click();
  await pipeline.getByRole("button", { name: "Processing Results" }).click();
  await expect(pipeline.getByText("Block", { exact: true })).toBeVisible();
  await expect(pipeline).toContainText(
    "intermediate replacements are never published",
  );
});

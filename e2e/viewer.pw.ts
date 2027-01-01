import type { FileView } from "../shared/api";
import { expect, login, test } from "./fixtures";

test.use({ scenario: "seed" });
const open = { name: "View full image", exact: true };

test("the filmstrip crosses pages in the filtered gallery and preserves browser history", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const api = service.url + "/api/";
  const { csrfToken } = await (
    await page.request.get(api + "auth/session")
  ).json();
  const files: FileView[] = await (
    await page.request.get(api + "files?order=asc")
  ).json();
  const ids = files.map((file) => file.id);
  const headers = { "X-CSRF-Token": csrfToken };
  const filters = new URLSearchParams({ q: ".png", order: "asc" });
  for (const kind of ["tag", "collection"]) {
    const { id } = await (
      await page.request.post(api + kind + "s", {
        data: { name: "Summer" },
        headers,
      })
    ).json();
    const batch = await page.request.post(api + "files/batch-" + kind + "s", {
      data: { ids, add: [id] },
      headers,
    });
    expect(batch.ok()).toBe(true);
    filters.set(kind, id);
  }
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto(service.url + "/app/images?" + filters);
  const gallery = page.url();
  const cards = page.getByTestId("file-card");
  await expect(cards).toHaveCount(24);
  const card = cards.nth(8);
  await card.getByRole("checkbox").check();
  const nextPage = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === "/api/files" && url.searchParams.get("offset") === "24"
    );
  });
  await card.getByRole("button", open).click();
  const viewer = page.getByTestId("image-viewer");
  const strip = viewer.getByRole("navigation", { name: "Thumbnails" });
  await expect(viewer.getByText("9 / 25")).toBeVisible();
  const last = strip.getByRole("button", { name: /^25 · / });
  await expect(last).toHaveCount(0);
  await strip.hover();
  await page.mouse.wheel(0, 1500);
  await last.click();
  const query = new URL((await nextPage).url()).searchParams;
  for (const [name, value] of filters) expect(query.get(name)).toBe(value);
  await expect(viewer.getByText("25 / 25")).toBeVisible();
  await expect(last).toHaveAttribute("aria-current", "true");
  await expect(viewer.getByRole("heading")).toHaveText(
    files[24]!.logicalKey.split("/").pop()!,
  );
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.getByText("24 / 25")).toBeVisible();
  await expect(strip.getByRole("button", { name: /^24 · / })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(viewer.getByText("24 / 25")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("viewer") === ids[24],
  );
  await viewer.getByRole("button", { name: "Hide thumbnails" }).click();
  await expect(strip).toBeHidden();
  await viewer.getByRole("button", { name: "Show thumbnails" }).click();
  await expect(last).toBeInViewport({ ratio: 1 });
  await page.goBack();
  await expect(page).toHaveURL(gallery);
  await expect(card.getByRole("checkbox")).toBeChecked();
  await page.goForward();
  await expect(viewer.getByText("25 / 25")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(gallery);
  await expect(card).toBeInViewport();
});

test("list and detail viewers share zoom, pan and the current image", async ({
  page,
  service,
}) => {
  await page.setViewportSize({ width: 860, height: 500 });
  await login(page, service.url);
  await page.getByRole("button", { name: "List view" }).click();
  const first = page.getByTestId("file-card").first();
  await first.getByRole("button", open).click();
  const viewer = page.getByTestId("image-viewer");
  const image = viewer.getByRole("img");
  const zoom = viewer.getByTestId("zoom-percent");
  await expect(image).toHaveJSProperty("naturalWidth", 640);
  const fit = await zoom.innerText();
  await page.mouse.dblclick(430, 220);
  await expect(zoom).toHaveText("100%");
  await viewer.getByRole("button", { name: "Hide thumbnails" }).click();
  await expect(viewer.getByRole("navigation")).toBeHidden();
  await expect(image).toHaveCSS("width", "640px");
  await viewer.getByRole("button", { name: "Show thumbnails" }).click();
  await page.mouse.move(430, 220);
  await page.keyboard.press("=");
  await expect(zoom).toHaveText("125%");
  await page.mouse.wheel(0, -200);
  await expect
    .poll(async () => (await image.boundingBox())?.width)
    .toBeGreaterThan(800);
  const before = (await image.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(430, 160, { steps: 4 });
  await page.mouse.up();
  await expect
    .poll(async () => (await image.boundingBox())?.y)
    .toBeLessThan(before.y);
  await page.keyboard.press("0");
  await expect(zoom).toHaveText(fit);
  await page.keyboard.press("Escape");
  await first.getByRole("button", { name: /^Open / }).click();
  await page.getByRole("dialog").getByRole("button", open).click();
  await viewer.getByRole("button", { name: "Next image" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("at") === "1");
  const current = new URL(page.url()).searchParams.get("viewer");
  const name = await viewer.getByRole("heading").innerText();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(
    (url) =>
      !url.searchParams.has("viewer") &&
      url.searchParams.get("file") === current,
  );
  await expect(page.getByRole("dialog").getByRole("heading")).toHaveText(name);
});

test("forward from detail returns keyboard control to the viewer", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const first = page.getByTestId("file-card").first();
  await first.getByRole("button", { name: /^Open / }).click();
  await page.getByRole("dialog").getByRole("button", open).click();
  const viewer = page.getByTestId("image-viewer");
  await viewer.getByRole("button", { name: "Next image" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("at") === "1");
  const second = new URL(page.url()).searchParams.get("viewer");
  await page.goBack();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("file") === second,
  );
  await page.goForward();
  await expect(
    viewer.getByRole("button", { name: "Close", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL((url) => url.searchParams.get("at") === "2");
  const third = new URL(page.url()).searchParams.get("viewer");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(page).toHaveURL((url) => url.searchParams.get("file") === third);
  await page.goBack();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("viewing a photo keeps the unfinished tag edit in its detail", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const first = page.getByTestId("file-card").first();
  await first.getByRole("button", { name: /^Open / }).click();
  const detail = page.getByRole("dialog");
  await detail.getByRole("button", { name: "Add tags", exact: true }).click();
  const search = detail.getByLabel("Search tags", { exact: true });
  await search.fill("Summer");
  await detail.getByRole("button", open).click();
  await page
    .getByTestId("image-viewer")
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await expect(search).toHaveValue("Summer");
});

test("a deleted original leaves the surrounding gallery navigable", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const cards = page.getByTestId("file-card");
  await expect(cards).toHaveCount(24);
  const { csrfToken } = await (
    await page.request.get(service.url + "/api/auth/session")
  ).json();
  const files: FileView[] = await (
    await page.request.get(service.url + "/api/files?limit=3")
  ).json();
  const deleted = await page.request.delete(
    service.url + "/api/files/" + files[1]!.id,
    {
      headers: { "X-CSRF-Token": csrfToken },
    },
  );
  expect(deleted.ok()).toBe(true);
  await cards.nth(1).getByRole("button", open).click();
  const viewer = page.getByTestId("image-viewer");
  await expect(viewer.getByText(/Image unavailable/)).toBeVisible();
  await expect(viewer.getByRole("navigation")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("img")).toHaveAttribute(
    "src",
    "/api/files/" + files[2]!.id + "/preview",
  );
  await expect(viewer.getByText("2 / 24")).toBeVisible();
});

test.describe("touch viewer", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  test("swipe navigates at fit, drag pans after pinch, and double tap resets", async ({
    page,
    service,
  }) => {
    await login(page, service.url);
    await page.getByTestId("file-card").first().getByRole("button", open).tap();
    const viewer = page.getByTestId("image-viewer");
    const image = viewer.getByRole("img");
    await expect(image).toBeVisible();
    const touch = await page.context().newCDPSession(page);
    async function gesture(start: number[], end: number[], hold = 0) {
      for (const [type, xs] of [
        ["touchStart", start],
        ["touchMove", end],
        ["touchEnd", []],
      ] as const) {
        await touch.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: xs.map((x, id) => ({ x, y: 410, id })),
        });
        if (type === "touchStart" && hold) await page.waitForTimeout(hold);
      }
    }
    await gesture([290], [110], 550);
    await expect(viewer.getByText("2 / 25")).toBeVisible();
    await expect(image).toBeVisible();
    await gesture([145, 245], [80, 310]);
    await expect
      .poll(async () => (await image.boundingBox())?.width)
      .toBeGreaterThan(600);
    const before = (await image.boundingBox())!;
    await gesture([290], [110]);
    await expect
      .poll(async () => (await image.boundingBox())?.x)
      .toBeLessThan(before.x);
    await expect(viewer.getByText("2 / 25")).toBeVisible();
    await page.touchscreen.tap(195, 410);
    await page.touchscreen.tap(195, 410);
    await expect(image).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 844, height: 390 });
    await expect
      .poll(async () => (await image.boundingBox())?.height)
      .toBeLessThan(290);
    await expect(image).toBeInViewport({ ratio: 1 });
    await expect(
      viewer.getByRole("button", { name: "Close", exact: true }),
    ).toBeInViewport();
  });
});

test("a reordered link follows the file ID and recovers from a failed original", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const files: FileView[] = await (
    await page.request.get(service.url + "/api/files?limit=3")
  ).json();
  const id = files[1]!.id;
  await page.route(
    "**/api/files/" + id + "/preview",
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await page.goto(service.url + "/app/images?viewer=" + id + "&at=0");
  const viewer = page.getByTestId("image-viewer");
  await expect(viewer.getByRole("alert")).toBeVisible();
  await viewer.getByRole("button", { name: "Retry" }).click();
  await expect(viewer.getByRole("img")).toHaveAttribute(
    "src",
    "/api/files/" + id + "/preview",
  );
  await expect(viewer.getByRole("button", { name: /^2 · / })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("img")).toHaveAttribute(
    "src",
    "/api/files/" + files[2]!.id + "/preview",
  );
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(service.url + "/app/images");
  await page.goto(service.url + "/app/images?viewer=" + id + "&at=98");
  await expect(viewer.getByRole("img")).toHaveAttribute(
    "src",
    "/api/files/" + id + "/preview",
  );
  await expect(
    viewer.getByRole("button", { name: "Previous image" }),
  ).toBeVisible();
});

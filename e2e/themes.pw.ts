import { zip } from "../tests/package-fixtures";
import { test, expect, login } from "./fixtures";
import { themePackage } from "../tests/theme-fixtures";
const code = `export function mount(el, ctx) {
 const draw = s => { el.replaceChildren(); const h = document.createElement('h1'); h.textContent = ctx.config.heading + ' ' + s.page; el.append(h);
 const input = document.createElement('input'); input.type='file'; input.setAttribute('aria-label','Theme upload'); input.onchange=()=>ctx.uploads.add(Array.from(input.files)); el.append(input);
 const p = document.createElement('p'); p.textContent=s.uploads.map(u=>u.status).join(','); el.append(p);
 const copy = document.createElement('button'); copy.textContent='Theme copy all'; copy.onclick=ctx.links.copyAll; el.append(copy);
 const button = document.createElement('button'); button.textContent='Theme login'; button.onclick=()=>ctx.navigate('login'); el.append(button);
 const language = document.createElement('button'); language.textContent='Chinese'; language.onclick=()=>ctx.setLocale('zh-CN'); el.append(language);
 const translated=document.createElement('p'); translated.textContent=ctx.localized(ctx.config.welcome); el.append(translated);
 }; const stop = ctx.subscribe(draw); return {dispose(){stop();el.replaceChildren();}};
}`;

test("theme installation, drafts, preview, full replacement, upload, isolation and recovery", async ({
  page,
  service,
  context,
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
  await page.getByRole("link", { name: "Themes", exact: true }).click();
  await expect(page.getByLabel("Upload ZIP (up to 20 MB)")).toBeEnabled();
  await expect(page.locator('main a[href="/?theme=default"]')).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Configure", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('main a[href="/login?theme=default"]')).toHaveCount(
    1,
  );
  await page.getByRole("button", { name: /^More actions for / }).click();
  await expect(
    page.getByRole("menuitem", { name: "Preview login", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByLabel("Upload ZIP (up to 20 MB)").setInputFiles({
    name: "theme.zip",
    mimeType: "application/zip",
    buffer: themePackage("1.0.0", code),
  });
  const installDialog = page.getByRole("dialog", { name: "Install theme?" });
  await expect(installDialog).toBeVisible();
  await expect(
    installDialog.getByRole("button", { name: "Install", exact: true }),
  ).toBeDisabled();
  await installDialog
    .getByLabel("I trust this theme and its access to login credentials.")
    .check();
  await installDialog
    .getByRole("button", { name: "Install", exact: true })
    .click();
  await expect(installDialog).toHaveCount(0);
  await expect(page.getByText("example.theme", { exact: true })).toBeVisible();
  const actions = page
    .getByRole("article")
    .filter({ hasText: "example.theme" })
    .locator("footer");
  const configure = actions.getByRole("button", {
    name: "Configure",
    exact: true,
  });
  const enable = actions.getByRole("button", { name: "Enable", exact: true });
  const more = actions.getByRole("button", { name: /^More actions for / });
  for (const button of [configure, enable, more])
    await expect(button).toBeVisible();
  const positions = await Promise.all(
    [configure, enable, more].map((button) => button.boundingBox()),
  );
  expect(new Set(positions.map((box) => box?.y)).size).toBe(1);
  await more.click();
  await expect(
    page.getByRole("menuitem", { name: "Set as default" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await configure.click();
  await page.getByLabel("heading", { exact: true }).fill("Candidate");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByLabel("heading", { exact: true })).toHaveValue(
    "Candidate",
  );
  await expect(
    page.getByText("Preview uses the last saved configuration."),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Save configuration", exact: true })
    .click();
  await expect(
    page.getByText("Configuration saved", { exact: true }),
  ).toBeVisible();
  const previewPromise = context.waitForEvent("page");
  await page.getByRole("button", { name: "Preview home", exact: true }).click();
  const preview = await previewPromise;
  await expect(
    preview.getByRole("heading", { name: "Candidate home" }),
  ).toBeVisible();
  await preview.close();
  await page.getByLabel("Enable theme", { exact: true }).check();
  await page
    .getByRole("button", { name: "Save configuration", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("link", { name: "/?theme=example.theme@1.0.0", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog").locator('a[href="/?theme=example.theme@1.0.0"]'),
  ).toHaveCount(1);
  // Default site `/` still uses built-in default while enabled theme works via ?theme=
  await page.goto(service.url + "/");
  await expect(
    page.getByRole("button", { name: "Choose files", exact: true }),
  ).toBeVisible();
  await page.goto(service.url + "/?theme=example.theme@1.0.0");
  await expect(
    page.getByRole("heading", { name: "Candidate home" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Theme login" }).click();
  await expect(page).toHaveURL(/\/login\?.*theme=example\.theme(%40|@)1\.0\.0/);
  await expect(
    page.getByRole("heading", { name: "Candidate login" }),
  ).toBeVisible();
  await page.goto(service.url + "/app/themes");
  await page
    .getByRole("button", { name: "Configure", exact: true })
    .last()
    .click();
  await page.getByLabel("heading", { exact: true }).fill("Published");
  await page
    .getByRole("button", { name: "Save and set as default", exact: true })
    .click();
  await expect(
    page.getByText("Default theme updated", { exact: true }),
  ).toBeVisible();
  await page.goto(service.url + "/");
  await expect(
    page.getByRole("heading", { name: "Published home" }),
  ).toBeVisible();
  await page.getByLabel("Theme upload").setInputFiles({
    name: "test.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>',
    ),
  });
  await expect(page.getByText("success", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Theme copy all" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "/i/",
  );

  await page.getByRole("button", { name: "Theme login" }).click();
  await expect(
    page.getByRole("heading", { name: "Published login" }),
  ).toBeVisible();
  await expect(page.getByText("success", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Chinese" }).click();
  await expect(page.getByText("欢迎", { exact: true })).toBeVisible();
  await page.evaluate(() => localStorage.setItem("language", "en-US"));
  const themeRequests: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/assets/themes/")) themeRequests.push(req.url());
  });
  await page.goto(service.url + "/app/themes");
  await expect(
    page.getByRole("heading", { name: "Themes", exact: true }),
  ).toBeVisible();
  expect(themeRequests).toEqual([]);
  await page.goto(
    service.url + "/login?theme=default&return=https://evil.invalid",
  );
  await page.getByLabel("Username", { exact: true }).fill("admin");
  await page.getByLabel("Password", { exact: true }).fill("wrong");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Password", { exact: true }).fill("test-password-123");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(service.url + "/app/images");
  expect(themeRequests).toEqual([]);
});

test("a login-only theme keeps its actions aligned when an update wraps", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const manifest = {
    id: "example.login",
    version: "1.0.0",
    defaultLocale: "en-US",
    messages: { "en-US": { "package.name": "Login" } },
    pages: { login: { entry: "login.js" } },
    configSchema: { type: "object", properties: { title: { type: "string" } } },
  };
  const version = "1.1.0-beta.1234567890+build.1234567890";
  await page.route("**/api/marketplace", (route) =>
    route.fulfill({
      json: {
        packages: [{ ...manifest, type: "theme", version, pages: ["login"] }],
      },
    }),
  );
  await page.route("**/api/themes", async (route) => {
    const [builtin] = await (await route.fetch()).json();
    await route.fulfill({
      json: [
        builtin,
        {
          ...builtin,
          source: "external",
          active: false,
          manifest,
          config: { title: "" },
        },
      ],
    });
  });
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto(service.url + "/app/themes");
  const cards = page.getByRole("article");
  const card = cards.filter({ hasText: manifest.id });
  await expect(
    card.getByRole("button", { name: "Update v" + version }),
  ).toBeVisible();
  const actions = page.getByRole("button", { name: /^More actions for / });
  const offsets = await actions.evaluateAll((buttons) =>
    buttons.map((button) => button.getBoundingClientRect().top),
  );
  expect(offsets).toHaveLength(2);
  expect(offsets[0]).toBe(offsets[1]);
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  const href = "/login?theme=example.login@1.0.0";
  await expect(card.getByRole("link")).toHaveAttribute("href", href);
  await expect(
    card.getByRole("button", { name: "Copy sign-in link" }),
  ).toBeVisible();
  await card.getByRole("button", { name: "Configure" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("link")).toHaveAttribute("href", href);
  await expect(
    drawer.getByRole("button", { name: "Preview login" }),
  ).toBeVisible();
  await expect(
    drawer.getByRole("button", { name: "Preview home" }),
  ).toHaveCount(0);
});

test("default bypass works when theme API fails and broken mount falls back", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const csrf = await page.evaluate(
    async () => (await (await fetch("/api/auth/session")).json()).csrfToken,
  );
  const stageResponse = await page.request.post(
    service.url + "/api/themes/inspect",
    {
      headers: { "X-CSRF-Token": csrf },
      multipart: {
        file: {
          name: "theme.zip",
          mimeType: "application/zip",
          buffer: themePackage(
            "1.0.0",
            'export function mount(){throw new Error("broken")}',
          ),
        },
      },
    },
  );
  const stage = await stageResponse.json();
  expect(
    (
      await page.request.post(service.url + "/api/themes/install", {
        headers: { "X-CSRF-Token": csrf },
        data: { ticket: stage.ticket, confirmTrusted: true },
      })
    ).ok(),
  ).toBeTruthy();
  await page.request.put(service.url + "/api/theme", {
    headers: { "X-CSRF-Token": csrf },
    data: {
      id: "example.theme",
      version: "1.0.0",
    },
  });
  await page.goto(service.url + "/");
  await expect(
    page.getByRole("button", { name: "Choose files", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Using the default theme.", { exact: false }),
  ).toBeVisible();
  await page.route("**/api/theme", (route) => route.abort());
  await page.goto(service.url + "/login?theme=default");
  await expect(page.getByLabel("Username", { exact: true })).toBeVisible();
});

test("late async mounts are disposed after a page switch", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const csrf = await page.evaluate(
    async () => (await (await fetch("/api/auth/session")).json()).csrfToken,
  );
  const entry = `export async function mount(el, ctx) {
    const page = ctx.getSnapshot().page;
    const title = document.createElement('h1'); title.textContent = page; el.append(title);
    const button = document.createElement('button'); button.textContent='Switch now'; button.onclick=()=>ctx.navigate('login'); el.append(button);
    const stop = ctx.subscribe(()=>{});
    if(page==='home') await new Promise(r=>setTimeout(r,500));
    return {dispose(){stop();window.disposedPage=page;el.replaceChildren();}};
  }`;
  const staged = await (
    await page.request.post(service.url + "/api/themes/inspect", {
      headers: { "X-CSRF-Token": csrf },
      multipart: {
        file: {
          name: "theme.zip",
          mimeType: "application/zip",
          buffer: themePackage("1.0.0", entry),
        },
      },
    })
  ).json();
  await page.request.post(service.url + "/api/themes/install", {
    headers: { "X-CSRF-Token": csrf },
    data: { ticket: staged.ticket, confirmTrusted: true },
  });
  await page.request.put(service.url + "/api/theme", {
    headers: { "X-CSRF-Token": csrf },
    data: {
      id: "example.theme",
      version: "1.0.0",
    },
  });
  await page.goto(service.url + "/");
  await page.getByRole("button", { name: "Switch now" }).click();
  await expect(
    page.getByRole("heading", { name: "login", exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as any).disposedPage))
    .toBe("home");
  await expect(page.getByRole("heading")).toHaveCount(1);
});

test("localized arrays have one structure and persist edits without language fallback", async ({
  page,
  service,
}) => {
  const { zip } = await import("../tests/package-fixtures");
  await login(page, service.url);
  await page.getByRole("link", { name: "Themes", exact: true }).click();
  await expect(page.getByLabel("Upload ZIP (up to 20 MB)")).toBeEnabled();
  await page.getByLabel("Upload ZIP (up to 20 MB)").setInputFiles({
    name: "array-theme.zip",
    mimeType: "application/zip",
    buffer: zip({
      "theme.json": JSON.stringify({
        id: "test.arrays",
        version: "1.0.0",
        apiVersion: 1,
        defaultLocale: "en-US",
        messages: { "en-US": { "package.name": "Arrays" } },
        pages: { home: { entry: "entry.js" } },
        configSchema: {
          type: "object",
          properties: {
            choice: {
              type: "object",
              properties: { a: { type: "integer" }, b: { type: "integer" } },
              enum: [
                { a: 1, b: 2 },
                { a: 3, b: 4 },
              ],
              default: { b: 2, a: 1 },
            },
            rows: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  title: { type: "string", "x-localized": true },
                  url: { type: "string" },
                },
              },
            },
          },
        },
      }),
      "entry.js": "export function mount(){return {dispose(){}}}",
    }),
  });
  const installDialog = page.getByRole("dialog", { name: "Install theme?" });
  await expect(installDialog).toBeVisible();
  await installDialog
    .getByLabel("I trust this theme and its access to login credentials.")
    .check();
  await installDialog
    .getByRole("button", { name: "Install", exact: true })
    .click();
  await expect(installDialog).toHaveCount(0);
  await expect(page.getByText("test.arrays", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Configure", exact: true })
    .last()
    .click();
  await expect(
    page.getByRole("button", { name: "Preview home", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Preview login", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel("choice", { exact: true })).toHaveValue(
    JSON.stringify({ a: 1, b: 2 }),
  );
  await page
    .getByLabel("choice", { exact: true })
    .selectOption(JSON.stringify({ a: 3, b: 4 }));
  await expect(
    page.getByRole("button", { name: "Add item", exact: true }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await page.getByLabel("title · English", { exact: true }).fill("English");
  await page.getByLabel("url", { exact: true }).fill("/one");
  await page
    .getByRole("button", { name: "Edit translations · title", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: /^Edit translations/ });
  await expect(dialog.getByLabel("简体中文", { exact: true })).toHaveValue("");
  await dialog.getByLabel("简体中文", { exact: true }).fill("中文");
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByLabel("url", { exact: true })).toHaveValue("/one");
  await expect(page.getByLabel("title · English", { exact: true })).toHaveValue(
    "English",
  );
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await page
    .getByRole("button", { name: "Edit translations · title", exact: true })
    .nth(1)
    .click();
  await dialog.getByLabel("简体中文", { exact: true }).fill("第二项");
  await dialog.getByRole("button", { name: "Confirm", exact: true }).click();
  await page.getByRole("button", { name: "Move item up", exact: true }).click();
  await page
    .getByRole("button", { name: "Save configuration", exact: true })
    .click();
  await expect(
    page.getByText("Configuration saved", { exact: true }),
  ).toBeVisible();
  const themes = await (
    await page.request.get(service.url + "/api/themes")
  ).json();
  const config = themes.find(
    (theme: any) => theme.manifest.id === "test.arrays",
  ).config;
  expect(config.choice).toEqual({ a: 3, b: 4 });
  expect(config.rows).toEqual([
    { title: { "zh-CN": "第二项" } },
    { title: { "en-US": "English", "zh-CN": "中文" }, url: "/one" },
  ]);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page
    .getByRole("button", {
      name: "More actions for Arrays · v1.0.0",
      exact: true,
    })
    .click();
  await page.getByRole("menuitem", { name: "Uninstall", exact: true }).click();
  const uninstallDialog = page.getByRole("dialog", {
    name: "Uninstall theme?",
  });
  await expect(uninstallDialog).toBeVisible();
  await uninstallDialog
    .getByRole("button", { name: "Uninstall theme", exact: true })
    .click();
  await expect(uninstallDialog).toHaveCount(0);
  await expect(page.getByText("test.arrays", { exact: true })).toHaveCount(0);
});

test("theme entry, styles, preview and context assets preserve literal percent paths", async ({
  page,
  service,
}) => {
  await login(page, service.url);
  const csrf = await page.evaluate(
    async () => (await (await fetch("/api/auth/session")).json()).csrfToken,
  );
  const headers = { "X-CSRF-Token": csrf };
  const entry = "资源/entry%23.js",
    style = "资源/style%25.css",
    picture = "资源/picture%2F.svg";
  const manifest = {
    id: "example.paths",
    version: "1.0.0",
    apiVersion: 1,
    defaultLocale: "en-US",
    messages: { "en-US": { "package.name": "Paths" } },
    pages: { home: { entry, styles: [style] } },
    preview: "资源/preview%2F.png",
  };
  const bytes = zip({
    "theme.json": JSON.stringify(manifest),
    [entry]: `export function mount(el, ctx) {
      const heading = document.createElement('h1'); heading.textContent = 'Encoded resources'; el.append(heading);
      const img = document.createElement('img'); img.alt = 'Theme asset'; img.src = ctx.asset(${JSON.stringify(picture)}); el.append(img);
      return { dispose() { el.replaceChildren(); } };
    }`,
    [style]: "h1 { color: rgb(12, 34, 56); }",
    [picture]:
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="red"/></svg>',
    [manifest.preview]: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=",
      "base64",
    ),
  });
  const inspected = await page.request.post(
    service.url + "/api/themes/inspect",
    {
      headers,
      multipart: {
        file: {
          name: "paths.zip",
          mimeType: "application/zip",
          buffer: bytes,
        },
      },
    },
  );
  expect(inspected.ok()).toBeTruthy();
  const stage = await inspected.json();
  expect(
    (
      await page.request.post(service.url + "/api/themes/install", {
        headers,
        data: { ticket: stage.ticket, confirmTrusted: true },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto(service.url + "/app/themes");
  await expect
    .poll(() =>
      page
        .locator("img")
        .evaluateAll((images) =>
          images.some(
            (img) =>
              img instanceof HTMLImageElement &&
              img.src.includes("preview%252F.png") &&
              img.naturalWidth > 0,
          ),
        ),
    )
    .toBeTruthy();
  const cards = page.locator("main article");
  await expect(cards).toHaveCount(2);
  await expect(cards.locator("img")).toHaveCount(2);
  const homeOnly = cards.filter({ hasText: manifest.id });
  await homeOnly.getByRole("button", { name: /^More actions for / }).click();
  await expect(
    page.getByRole("menuitem", { name: "Preview home" }),
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "Preview login" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await homeOnly.getByRole("button", { name: "Enable", exact: true }).click();
  await expect(
    homeOnly.getByRole("link", {
      name: "/?theme=example.paths@1.0.0",
      exact: true,
    }),
  ).toBeVisible();
  await expect(homeOnly.getByRole("link")).toHaveCount(1);
  await expect(
    homeOnly.getByRole("button", { name: "Copy sign-in link" }),
  ).toHaveCount(0);
  const [first, second] = await cards.evaluateAll((elements) =>
    elements.map((element) => {
      const { top, bottom } = element.getBoundingClientRect();
      const title = element.querySelector("h2")!.getBoundingClientRect().top;
      return { top, bottom, title };
    }),
  );
  expect(second).toEqual(first);
  await page.setViewportSize({ width: 375, height: 800 });
  const narrow = await cards.evaluateAll((elements) =>
    elements.map((element) => element.getBoundingClientRect().top),
  );
  expect(narrow[1]).toBeGreaterThan(narrow[0]!);
  await page.setViewportSize({ width: 1440, height: 1000 });
  expect(
    (
      await page.request.put(service.url + "/api/theme", {
        headers,
        data: {
          id: manifest.id,
          version: manifest.version,
        },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto(service.url + "/");
  await expect(
    page.getByRole("heading", { name: "Encoded resources" }),
  ).toHaveCSS("color", "rgb(12, 34, 56)");
  await expect
    .poll(() =>
      page
        .getByAltText("Theme asset")
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(20);
});

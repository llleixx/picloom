import assert from "node:assert/strict";
import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { githubQuery, releaseCredits, type Credit } from "./release-credits";

export const repository = "llleixx/picloom";
const image = repository;
const source = `https://github.com/${repository}`;
const stablePattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const versionPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-rc\.(0|[1-9]\d*))?$/;
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const commitHeaderPattern = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/;

export interface ReleaseEntry {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
}

export interface CommitRecord {
  sha: string;
  subject: string;
  body?: string;
}

function parseVersion(version: string) {
  const match = versionPattern.exec(version);
  if (!match) return null;
  return {
    base: `${match[1]}.${match[2]}.${match[3]}`,
    rc: match[4] === undefined ? null : BigInt(match[4]),
  };
}

export function releaseVersion(tag: string, packageVersion: string) {
  const version = tag.startsWith("v") ? tag.slice(1) : "";
  assert.ok(versionPattern.test(version), "Expected vX.Y.Z or vX.Y.Z-rc.N");
  assert.equal(version, packageVersion, "Tag and package.json version differ");
  return { version, prerelease: version.includes("-rc.") };
}

export function assertRegistryDependencies(
  pkg: Record<string, any>,
  lock: string,
) {
  const local =
    /(?:file:|link:|workspace:|\.local-packages|(?:^|[@\s"'])\.{0,2}[\\/]|(?:^|[@\s"'])[A-Za-z]:[\\/])/;
  for (const section of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
    "overrides",
    "resolutions",
  ]) {
    const walk = (value: unknown) => {
      if (typeof value === "string")
        assert.ok(!local.test(value), `Local dependency in ${section}`);
      else if (value && typeof value === "object")
        for (const child of Object.values(value)) walk(child);
    };
    walk(pkg[section]);
  }
  const locked = Bun.JSONC.parse(lock) as {
    packages?: Record<string, unknown[]>;
    workspaces?: Record<string, Record<string, any>>;
  };
  for (const entry of Object.values(locked.packages ?? {})) {
    for (const resolution of entry.slice(0, 2)) {
      if (typeof resolution === "string")
        assert.ok(
          !local.test(resolution),
          "Lockfile contains local dependencies",
        );
    }
  }
  for (const workspace of Object.values(locked.workspaces ?? {})) {
    assertRegistryDependencies(workspace, "{}");
  }
}

export function compareStable(a: string, b: string) {
  assert.ok(stablePattern.test(a) && stablePattern.test(b));
  const left = a.split(".").map(BigInt),
    right = b.split(".").map(BigInt);
  for (let i = 0; i < 3; i++)
    if (left[i] !== right[i]) return left[i]! > right[i]! ? 1 : -1;
  return 0;
}

function compareVersions(a: string, b: string) {
  const left = parseVersion(a),
    right = parseVersion(b);
  assert.ok(left && right);
  const baseDiff = compareStable(left.base, right.base);
  if (baseDiff !== 0) return baseDiff;
  if (left.rc === right.rc) return 0;
  if (left.rc === null) return 1;
  if (right.rc === null) return -1;
  return left.rc > right.rc ? 1 : -1;
}

export function shouldUpdateLatest(version: string, releases: ReleaseEntry[]) {
  if (!stablePattern.test(version)) return false;
  return !releases.some(
    (r) =>
      !r.draft &&
      !r.prerelease &&
      r.tag_name.startsWith("v") &&
      stablePattern.test(r.tag_name.slice(1)) &&
      compareStable(r.tag_name.slice(1), version) > 0,
  );
}

export function previousReleaseTag(
  version: string,
  releases: ReleaseEntry[],
): string | null {
  const current = parseVersion(version);
  assert.ok(current, "Invalid release version");
  let best: string | null = null;
  for (const release of releases) {
    if (release.draft || !release.tag_name.startsWith("v")) continue;
    const candidateVersion = release.tag_name.slice(1);
    const parsed = parseVersion(candidateVersion);
    if (!parsed) continue;
    if (current.rc === null) {
      if (release.prerelease || parsed.rc !== null) continue;
      if (compareStable(parsed.base, current.base) >= 0) continue;
    } else {
      const earlierStable =
        !release.prerelease &&
        parsed.rc === null &&
        compareStable(parsed.base, current.base) < 0;
      const earlierSameBaseRc =
        parsed.base === current.base &&
        parsed.rc !== null &&
        parsed.rc < current.rc;
      if (!earlierStable && !earlierSameBaseRc) continue;
    }
    if (!best || compareVersions(candidateVersion, best.slice(1)) > 0) {
      best = release.tag_name;
    }
  }
  return best;
}

export function extractTagAnnotation(
  tag: string,
  refType: string,
  rawMessage: string,
): string | null {
  if (refType.trim() !== "tag") return null;
  const cleaned = rawMessage
    .replace(/-----BEGIN (?:PGP|SSH) SIGNATURE-----[\s\S]*$/, "")
    .trim();
  if (!cleaned) return null;
  const version = tag.startsWith("v") ? tag.slice(1) : tag;
  const trivial = new Set([
    tag,
    version,
    `Release ${tag}`,
    `Release ${version}`,
    `chore(release): prepare ${version}`,
    `chore(release): ${tag}`,
  ]);
  if (trivial.has(cleaned)) return null;
  return cleaned;
}

export function parseGitLog(raw: string): CommitRecord[] {
  if (!raw) return [];
  const commits: CommitRecord[] = [];
  for (const entry of raw.split("\0")) {
    const trimmed = entry.replace(/^\n+/, "");
    if (!trimmed) continue;
    const [sha, subject, body = ""] = trimmed.split("\x1f");
    if (sha?.trim() && subject?.trim()) {
      commits.push({
        sha: sha.trim(),
        subject: subject.trim(),
        body: body.trim(),
      });
    }
  }
  return commits;
}

type ChangelogCategory =
  "Added" | "Changed" | "Deprecated" | "Removed" | "Fixed" | "Security";

const categoryOrder: ChangelogCategory[] = [
  "Added",
  "Changed",
  "Deprecated",
  "Removed",
  "Fixed",
  "Security",
];

const internalScopes = new Set([
  "ci",
  "test",
  "tests",
  "docs",
  "release",
  "dev",
  "lint",
  "build",
]);

function capitalizeSummary(text: string): string {
  const trimmed = text.trim();
  return /^[a-z](?![A-Z])/.test(trimmed)
    ? `${trimmed[0]!.toUpperCase()}${trimmed.slice(1)}`
    : trimmed;
}

function commitLink(sha: string): string {
  return `[${sha.slice(0, 7)}](${source}/commit/${sha})`;
}

function thanks(credits: Credit[]) {
  const list = new Intl.ListFormat("en");
  const byAuthor = new Map<string, string[]>();
  for (const { login, kind, number } of credits) {
    const items = byAuthor.get(login) ?? [];
    items.push(
      kind === "issue"
        ? `reporting [#${number}](${source}/issues/${number})`
        : `contributing [PR #${number}](${source}/pull/${number})`,
    );
    byAuthor.set(login, items);
  }
  const contributions = Array.from(
    byAuthor,
    ([login, items]) => `@${login} for ${list.format(items)}`,
  );
  return `Thanks to ${list.format(contributions)}.`;
}

function classifyCommit(
  type: string,
  scope: string | undefined,
  isBreaking: boolean,
): ChangelogCategory | null {
  if (type === "security" || (type === "fix" && scope === "security")) {
    return "Security";
  }
  if (isBreaking) return "Changed";
  if (scope && internalScopes.has(scope)) return null;
  switch (type) {
    case "feat":
      return "Added";
    case "perf":
    case "style":
      return "Changed";
    case "deprecate":
      return "Deprecated";
    case "remove":
      return "Removed";
    case "fix":
      return "Fixed";
    default:
      return null;
  }
}

export function formatReleaseNotes(input: {
  tag: string;
  version: string;
  sha: string;
  digest: string;
  date?: string | null;
  previousTag?: string | null;
  annotation?: string | null;
  commits?: CommitRecord[];
  credits?: ReadonlyMap<string, Credit[]>;
}) {
  const buckets = new Map<ChangelogCategory, string[]>(
    categoryOrder.map((c) => [c, []]),
  );
  const breakingItems: string[] = [];
  const credited = new Set<number>();
  function uncredited(sha: string) {
    const items = input.credits?.get(sha) ?? [];
    return items.filter(({ number }) => {
      if (credited.has(number)) return false;
      credited.add(number);
      return true;
    });
  }
  function entry(sha: string, text: string) {
    const credits = uncredited(sha);
    // Move a trailing "(#123)" into the linked acknowledgement.
    const title = text.replace(/\s+\(#(\d+)\)$/, (suffix, n) =>
      credits.some((c) => c.number === Number(n)) ? "" : suffix,
    );
    const line = `- ${title} (${commitLink(sha)})`;
    return credits.length ? `${line} — ${thanks(credits)}` : line;
  }

  const commits = [...(input.commits ?? [])].reverse();
  for (const commit of commits) {
    const match = commitHeaderPattern.exec(commit.subject);
    const bodyBreaking = /^BREAKING[ -]CHANGE:\s*(.+)$/m.exec(
      commit.body ?? "",
    )?.[1];
    if (!match) {
      if (bodyBreaking) {
        breakingItems.push(
          entry(
            commit.sha,
            `**Breaking:** ${capitalizeSummary(commit.subject)} — ${bodyBreaking.trim()}`,
          ),
        );
      }
      continue;
    }
    const [, type = "", scope, bang, summary = ""] = match;
    const isBreaking = Boolean(bang || bodyBreaking);
    const category = classifyCommit(type, scope, isBreaking);
    if (!category) continue;

    const cleanScope =
      category === "Security" && scope === "security" ? undefined : scope;
    const scopePrefix = cleanScope ? `**${cleanScope}:** ` : "";
    const breakingPrefix = isBreaking ? "**Breaking:** " : "";
    const note =
      bodyBreaking && bodyBreaking.trim() !== summary.trim()
        ? ` — ${bodyBreaking.trim()}`
        : "";
    const line = entry(
      commit.sha,
      `${breakingPrefix}${scopePrefix}${capitalizeSummary(summary)}${note}`,
    );
    if (isBreaking && category === "Changed") {
      breakingItems.push(line);
    } else {
      buckets.get(category)!.push(line);
    }
  }
  if (breakingItems.length) {
    buckets.set("Changed", [...breakingItems, ...buckets.get("Changed")!]);
  }

  const versionLabel = input.previousTag
    ? `[${input.version}](${source}/compare/${input.previousTag}...${input.tag})`
    : `[${input.version}](${source}/releases/tag/${input.tag})`;
  const dateSuffix = input.date ? ` - ${input.date}` : "";

  const sections: string[] = [`## ${versionLabel}${dateSuffix}`];
  if (input.annotation?.trim()) {
    sections.push(input.annotation.trim());
  }
  for (const category of categoryOrder) {
    const lines = buckets.get(category)!;
    if (lines.length) {
      sections.push(`### ${category}\n\n${lines.join("\n")}`);
    }
  }
  // Contributions such as documentation PRs have no changelog entry.
  const remaining = commits.flatMap((c) => uncredited(c.sha));
  if (remaining.length)
    sections.push(`### Acknowledgements\n\n${thanks(remaining)}`);
  sections.push(
    [
      "### Container Image",
      "",
      `- Image: [\`${image}:${input.version}\`](https://hub.docker.com/r/${image}/tags?name=${encodeURIComponent(input.version)})`,
      `- Digest: \`${image}@${input.digest}\``,
      "- Platforms: `linux/amd64`, `linux/arm64`",
      `- Commit: ${commitLink(input.sha)}`,
    ].join("\n"),
  );
  if (input.previousTag) {
    sections.push(
      `**Full Changelog**: ${source}/compare/${input.previousTag}...${input.tag}`,
    );
  }
  return `${sections.join("\n\n")}\n`;
}

async function command(args: string[]) {
  const child = Bun.spawn(args, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  assert.equal(code, 0, `${args[0]} ${args[1]} failed: ${err}`);
  return out.trim();
}

async function tryCommand(args: string[], cwd?: string) {
  const child = Bun.spawn(args, { cwd, stdout: "pipe", stderr: "pipe" });
  const [out, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  return code === 0 ? out : null;
}

export interface Registry {
  get(path: string): Promise<{ value: any; digest: string | null } | null>;
}

function registryClient(): Registry {
  let token: string | undefined;
  return {
    async get(path) {
      if (!token) {
        const response = await fetch(
          `https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repository}:pull`,
          { signal: AbortSignal.timeout(30_000) },
        );
        assert.ok(
          response.ok,
          `Registry token request failed: ${response.status}`,
        );
        token = (await response.json()).token;
        assert.ok(token, "Registry token missing");
      }
      const response = await fetch(
        `https://registry-1.docker.io/v2/${repository}/${path}`,
        {
          headers: {
            authorization: `Bearer ${token}`,
            accept:
              "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json",
          },
          signal: AbortSignal.timeout(30_000),
        },
      );
      if (response.status === 404) return null;
      assert.ok(response.ok, `Registry request failed: ${response.status}`);
      return {
        value: await response.json(),
        digest: response.headers.get("docker-content-digest"),
      };
    },
  };
}

async function inspectPlatform(
  registry: Registry,
  digest: string,
  arch: string,
  version: string,
  sha: string,
) {
  assert.ok(digestPattern.test(digest), "Invalid image digest");
  const manifest = await registry.get(`manifests/${digest}`);
  assert.ok(
    manifest && digestPattern.test(manifest.value?.config?.digest ?? ""),
    `Missing ${arch} manifest`,
  );
  const config = await registry.get(`blobs/${manifest.value.config.digest}`);
  assert.ok(config, `Missing ${arch} image configuration`);
  assert.equal(config.value?.os, "linux");
  assert.equal(config.value?.architecture, arch);
  const labels = config.value?.config?.Labels ?? {};
  assert.equal(labels["org.opencontainers.image.revision"], sha);
  assert.equal(labels["org.opencontainers.image.version"], version);
  assert.equal(labels["org.opencontainers.image.source"], source);
}

export async function inspectVersion(
  registry: Registry,
  version: string,
  sha: string,
) {
  const index = await registry.get(`manifests/${version}`);
  if (!index) return null;
  assert.ok(
    index.digest && digestPattern.test(index.digest),
    "Missing version digest",
  );
  assert.ok(
    Array.isArray(index.value.manifests),
    "Expected a multi-platform image",
  );
  const manifests = index.value.manifests;
  assert.equal(manifests.length, 2, "Expected exactly two image platforms");
  for (const arch of ["amd64", "arm64"]) {
    const matches = manifests.filter(
      (m: any) =>
        m.platform?.os === "linux" && m.platform?.architecture === arch,
    );
    assert.equal(matches.length, 1, `Missing or duplicated linux/${arch}`);
    await inspectPlatform(registry, matches[0].digest, arch, version, sha);
  }
  return index.digest;
}

async function metadata() {
  assert.equal(
    process.env.GITHUB_REPOSITORY,
    repository,
    "Release repository mismatch",
  );
  let tagName: string;
  let sha: string;
  let pkg: Record<string, any>;
  let lock: string;
  if (process.env.GITHUB_REF_TYPE === "tag") {
    tagName = process.env.GITHUB_REF_NAME ?? "";
    sha = await command(["git", "rev-parse", "HEAD"]);
    pkg = await Bun.file("package.json").json();
    lock = await readFile("bun.lock", "utf8");
  } else if (
    process.env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
    process.env.RELEASE_TAG
  ) {
    assert.equal(
      process.env.GITHUB_REF,
      "refs/heads/main",
      "Manual release dispatch must run from main",
    );
    tagName = process.env.RELEASE_TAG.trim();
    sha = await command([
      "git",
      "rev-parse",
      "--verify",
      `refs/tags/${tagName}^{commit}`,
    ]);
    pkg = JSON.parse(await command(["git", "show", `${sha}:package.json`]));
    lock = await command(["git", "show", `${sha}:bun.lock`]);
  } else {
    assert.fail("Releases require a pushed tag or workflow_dispatch tag");
  }
  const version = releaseVersion(tagName, pkg.version);
  assertRegistryDependencies(pkg, lock);
  await command(["git", "merge-base", "--is-ancestor", sha, "origin/main"]);
  return { ...version, sha, tag: `v${version.version}` };
}

async function output(values: Record<string, string | boolean>) {
  assert.ok(process.env.GITHUB_OUTPUT, "GITHUB_OUTPUT required");
  await appendFile(
    process.env.GITHUB_OUTPUT,
    Object.entries(values)
      .map(([k, v]) => `${k}=${v}\n`)
      .join(""),
  );
}

export async function collectReleaseNotes(
  tag: string,
  version: string,
  sha: string,
  digest: string,
  releases: ReleaseEntry[],
  cwd?: string,
  query?: typeof githubQuery,
) {
  let annotation: string | null = null;
  const tagInfo = await tryCommand(
    [
      "git",
      "for-each-ref",
      "--format=%(objecttype)%0a%(contents:subject)%0a%0a%(contents:body)",
      `refs/tags/${tag}`,
    ],
    cwd,
  );
  if (tagInfo) {
    const newline = tagInfo.indexOf("\n");
    if (newline !== -1) {
      annotation = extractTagAnnotation(
        tag,
        tagInfo.slice(0, newline),
        tagInfo.slice(newline + 1),
      );
    }
  }

  const commitDate = (
    await tryCommand(["git", "show", "-s", "--format=%cs", sha], cwd)
  )?.trim();

  let previousTag = previousReleaseTag(version, releases);
  let commits: CommitRecord[] = [];
  if (previousTag) {
    const verified = await tryCommand(
      [
        "git",
        "rev-parse",
        "--verify",
        "--quiet",
        `refs/tags/${previousTag}^{commit}`,
      ],
      cwd,
    );
    if (verified) {
      const rawLog = await tryCommand(
        [
          "git",
          "log",
          "-z",
          "--no-merges",
          "--format=%H%x1f%s%x1f%b",
          `${previousTag}..${sha}`,
        ],
        cwd,
      );
      if (rawLog !== null) commits = parseGitLog(rawLog);
    } else {
      previousTag = null;
    }
  }
  return formatReleaseNotes({
    tag,
    version,
    sha,
    digest,
    date: commitDate || null,
    previousTag,
    annotation,
    commits,
    credits: query
      ? await releaseCredits(repository, commits, query)
      : undefined,
  });
}

async function finalize() {
  const { version, prerelease, sha, tag } = await metadata();
  const registry = registryClient();
  let digest = await inspectVersion(registry, version, sha);
  const releases = JSON.parse(
    await command([
      "gh",
      "api",
      "--paginate",
      "--slurp",
      `repos/${repository}/releases?per_page=100`,
    ]),
  ).flat();
  const existing = releases.find((r: any) => r.tag_name === tag);
  if (!digest) {
    assert.ok(
      !existing,
      "A Release already exists without a matching version image",
    );
    const refs = [];
    for (const arch of ["amd64", "arm64"]) {
      const candidate = (
        await readFile(join("release-digests", `digest-${arch}.txt`), "utf8")
      ).trim();
      await inspectPlatform(registry, candidate, arch, version, sha);
      refs.push(`${image}@${candidate}`);
    }
    await command([
      "docker",
      "buildx",
      "imagetools",
      "create",
      "--tag",
      `${image}:${version}`,
      ...refs,
    ]);
    digest = await inspectVersion(registry, version, sha);
    assert.ok(digest, "Published version is unavailable");
  }
  if (existing) {
    assert.equal(existing.prerelease, prerelease, "Release channel differs");
    assert.ok(
      existing.body?.includes(`${image}@${digest}`),
      "Existing Release digest differs",
    );
    if (existing.draft)
      await command([
        "gh",
        "release",
        "edit",
        tag,
        "--draft=false",
        "--latest=false",
      ]);
  } else {
    const notes = await collectReleaseNotes(
      tag,
      version,
      sha,
      digest,
      releases,
      undefined,
      githubQuery,
    );
    await command([
      "gh",
      "release",
      "create",
      tag,
      "--verify-tag",
      "--title",
      tag,
      "--notes",
      notes,
      "--latest=false",
      ...(prerelease ? ["--prerelease"] : []),
    ]);
  }
  if (shouldUpdateLatest(version, releases)) {
    await command([
      "docker",
      "buildx",
      "imagetools",
      "create",
      "--tag",
      `${image}:latest`,
      `${image}@${digest}`,
    ]);
    await command(["gh", "release", "edit", tag, "--latest"]);
  }
  console.log(`Published ${image}:${version} at ${digest}`);
}

if (import.meta.main) {
  switch (process.argv[2]) {
    case "prepare": {
      const { version, prerelease, sha } = await metadata();
      const digest = await inspectVersion(registryClient(), version, sha);
      await output({ version, prerelease, sha, existing: digest !== null });
      break;
    }
    case "finalize":
      await finalize();
      break;
    default:
      throw new Error("Expected prepare or finalize");
  }
}

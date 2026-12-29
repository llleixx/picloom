import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { releaseCredits } from "../.github/ci/release-credits";
import {
  assertRegistryDependencies,
  collectReleaseNotes,
  extractTagAnnotation,
  formatReleaseNotes,
  inspectVersion,
  parseGitLog,
  previousReleaseTag,
  releaseVersion,
  repository,
  shouldUpdateLatest,
  type Registry,
} from "../.github/ci/release";

describe("release guards", () => {
  test("accepts only matching stable and RC tags", () => {
    expect(releaseVersion("v1.2.3", "1.2.3").prerelease).toBe(false);
    expect(releaseVersion("v1.2.3-rc.2", "1.2.3-rc.2").prerelease).toBe(true);
    for (const tag of [
      "1.2.3",
      "v01.2.3",
      "v1.2",
      "v1.2.3-beta.1",
      "v1.2.3-rc.01",
      "v1.2.3+build",
    ]) {
      expect(() => releaseVersion(tag, tag.slice(1))).toThrow();
    }
    expect(() => releaseVersion("v1.2.3", "1.2.4")).toThrow();
  });
  test("rejects local dependencies in package metadata and lockfiles", () => {
    for (const ref of [
      "file:../sdk",
      "link:../sdk",
      "workspace:*",
      "../sdk",
      "./sdk.tgz",
      "/tmp/sdk",
      "C:\\sdk",
      "pkg@file:../sdk",
    ]) {
      expect(() =>
        assertRegistryDependencies({ dependencies: { sdk: ref } }, "{}"),
      ).toThrow();
      expect(() =>
        assertRegistryDependencies(
          {},
          JSON.stringify({ packages: { sdk: [ref] } }),
        ),
      ).toThrow();
    }
    assertRegistryDependencies(
      {
        dependencies: { sdk: "0.1.0", remote: "https://example.com/sdk.tgz" },
        overrides: { sdk: { nested: "npm:@scope/sdk@1.0.0" } },
      },
      '{"packages":{"sdk":["sdk@1.0.0","https://registry.npmjs.org/sdk/-/sdk-1.0.0.tgz"]}}',
    );
    expect(() =>
      assertRegistryDependencies(
        { overrides: { sdk: { nested: "file:../sdk" } } },
        "{}",
      ),
    ).toThrow();
  });
  test("accepts registry lock metadata containing relative executable paths", async () => {
    assertRegistryDependencies(
      await Bun.file("package.json").json(),
      await Bun.file("bun.lock").text(),
    );
  });
  test("latest never moves to RC or an older stable release", () => {
    const releases = [
      { tag_name: "v1.9.0", draft: false, prerelease: false },
      { tag_name: "v2.0.0-rc.1", draft: false, prerelease: true },
      { tag_name: "v9.0.0", draft: true, prerelease: false },
    ];
    expect(shouldUpdateLatest("1.10.0", releases)).toBe(true);
    expect(shouldUpdateLatest("1.8.0", releases)).toBe(false);
    expect(shouldUpdateLatest("1.9.0", releases)).toBe(true); // Retry can finish the alias.
    expect(shouldUpdateLatest("2.0.0-rc.1", releases)).toBe(false);
  });
});

describe("release notes generation", () => {
  const reference = (number: number, login: string) => ({
    number,
    author: { login },
    repository: { nameWithOwner: repository },
  });
  const release = {
    tag: "v1.1.0",
    version: "1.1.0",
    sha: "abc1234",
    digest: `sha256:${"a".repeat(64)}`,
  };

  test("credits reporters and merged PR authors once across commits and GitHub links", async () => {
    const commits = [
      { sha: "bbbbbbb", subject: "fix: follow up (#16)", body: "Closes #14" },
      { sha: "aaaaaaa", subject: "fix(settings): warn on overrides (#14)" },
    ];
    const issue = reference(14, "reporter");
    const pr = {
      ...reference(16, "contributor"),
      merged: true,
      closingIssuesReferences: { nodes: [issue] },
    };
    const credits = await releaseCredits(repository, commits, async (query) => {
      expect(query.match(/issueOrPullRequest\(number: 14\)/g)).toHaveLength(1);
      expect(query).toContain("associatedPullRequests");
      expect(query).toContain("closingIssuesReferences");
      expect(query).not.toContain("warn on overrides");
      return {
        r14: issue,
        r16: pr,
        c1: { associatedPullRequests: { nodes: [pr] } },
      };
    });
    const notes = formatReleaseNotes({ ...release, commits, credits });
    expect(notes).toContain("Warn on overrides ([aaaaaaa]");
    expect(notes).toContain(
      "Thanks to @reporter for reporting [#14](https://github.com/llleixx/picloom/issues/14) and @contributor for contributing [PR #16](https://github.com/llleixx/picloom/pull/16).",
    );
    expect(notes.match(/@reporter|@contributor/g)).toHaveLength(2);
    expect(notes).not.toContain("### Acknowledgements");
  });

  test("keeps linked issues on maintainer PRs and excludes other repos, bots and unmerged PRs", async () => {
    const commits = [
      {
        sha: "abc1234",
        subject: "fix: restore defaults",
        body: "Refs llleixx/picloom#7, https://github.com/llleixx/picloom/pull/8, Other/Repo#9 and https://github.com/Other/Repo/issues/10",
      },
    ];
    const credits = await releaseCredits(repository, commits, async (query) => {
      expect(query).toContain("r7: issueOrPullRequest");
      expect(query).toContain("r8: issueOrPullRequest");
      expect(query).not.toMatch(/r(9|10):/);
      expect(query).toContain("... on User { login }");
      return {
        r7: { ...reference(7, "bot"), author: {} },
        r8: { ...reference(8, "unfinished"), merged: false },
        c0: {
          associatedPullRequests: {
            nodes: [
              {
                ...reference(6, "LLLEIXX"),
                merged: true,
                closingIssuesReferences: {
                  nodes: [
                    reference(4, "reporter"),
                    {
                      ...reference(5, "other"),
                      repository: { nameWithOwner: "another/project" },
                    },
                    { ...reference(11, "deleted"), author: null },
                  ],
                },
              },
            ],
          },
        },
      };
    });
    expect(credits.get("abc1234")).toEqual([
      { number: 4, kind: "issue", login: "reporter" },
    ]);
  });

  test("acknowledges contributors with no visible changelog item and groups both roles", async () => {
    const commits = [{ sha: "abcd123", subject: "docs: address #21" }];
    const credits = await releaseCredits(repository, commits, async () => ({
      r21: reference(21, "helper"),
      c0: {
        associatedPullRequests: {
          nodes: [{ ...reference(22, "helper"), merged: true }],
        },
      },
    }));
    const notes = formatReleaseNotes({ ...release, commits, credits });
    expect(notes).toContain(
      "### Acknowledgements\n\nThanks to @helper for reporting [#21]",
    );
    expect(notes).toContain("and contributing [PR #22]");
    expect(notes.match(/@helper/g)).toHaveLength(1);
    expect(notes).not.toContain("docs: address");
  });

  test("preserves the unmodified notes if GitHub is unavailable", async () => {
    const commits = [{ sha: "aaaaaaa", subject: "fix: recover (#14)" }];
    const credits = await releaseCredits(repository, commits, async () => {
      throw new Error("unavailable");
    });
    expect(formatReleaseNotes({ ...release, commits, credits })).toBe(
      formatReleaseNotes({ ...release, commits }),
    );
  });

  test("selects previous stable tag for stable releases and prior RC/stable for RCs", () => {
    const releases = [
      { tag_name: "v1.0.0", draft: false, prerelease: false },
      { tag_name: "v1.1.0", draft: false, prerelease: false },
      { tag_name: "v1.2.0-rc.1", draft: false, prerelease: true },
      { tag_name: "v1.2.0-rc.2", draft: true, prerelease: true },
      { tag_name: "v2.0.0", draft: false, prerelease: false },
    ];
    expect(previousReleaseTag("1.2.0", releases)).toBe("v1.1.0");
    expect(previousReleaseTag("1.1.1", releases)).toBe("v1.1.0");
    expect(previousReleaseTag("1.2.0-rc.1", releases)).toBe("v1.1.0");
    expect(previousReleaseTag("1.2.0-rc.2", releases)).toBe("v1.2.0-rc.1");
    expect(previousReleaseTag("1.0.0", releases)).toBeNull();
  });

  test("extracts custom annotated tag notes while ignoring lightweight or default messages", () => {
    expect(
      extractTagAnnotation("v1.1.0", "commit", "feat: something"),
    ).toBeNull();
    expect(extractTagAnnotation("v1.1.0", "tag", "v1.1.0\n")).toBeNull();
    expect(
      extractTagAnnotation(
        "v1.1.0",
        "tag",
        "Upgrade note: restart workers\n\n-----BEGIN SSH SIGNATURE-----\nabc\n",
      ),
    ).toBe("Upgrade note: restart workers");
  });

  test("maps conventional commits to Keep a Changelog sections with clickable commit links", () => {
    const raw = [
      "7777777777777777\x1ffix(ci): adjust release workflow\x1f",
      "6666666666666666\x1ffix(security): sanitize redirect target\x1f",
      "5555555555555555\x1fremove(api): drop legacy token header\x1f",
      "4444444444444444\x1fdeprecate(config): mark old field deprecated\x1f",
      "3333333333333333\x1fdocs: update guide\x1f",
      "2525252525252525\x1fstyle(themes): add placeholder cover\x1f",
      "2222222222222222\x1ffix(storage): retry multipart abort\x1f",
      "1515151515151515\x1ffeat(upload): support chunk resume\x1f",
      "1111111111111111\x1ffeat(themes)!: add home locale selector\x1fBREAKING CHANGE: theme API 1 required",
      "0000000000000000\x1fchore(release): prepare 1.1.0\x1f",
    ].join("\0");
    const notes = formatReleaseNotes({
      tag: "v1.1.0",
      version: "1.1.0",
      sha: "abcdef1234567890abcdef1234567890abcdef12",
      digest: `sha256:${"f".repeat(64)}`,
      date: "2026-12-06",
      previousTag: "v1.0.0",
      annotation: " Highlights for 1.1.0 ",
      commits: parseGitLog(raw),
    });
    expect(notes).toContain(
      "## [1.1.0](https://github.com/llleixx/picloom/compare/v1.0.0...v1.1.0) - 2026-12-06",
    );
    expect(notes).toContain("Highlights for 1.1.0");
    expect(notes).toContain(
      "### Added\n\n- **upload:** Support chunk resume ([1515151](https://github.com/llleixx/picloom/commit/1515151515151515))",
    );
    expect(notes).toContain(
      "### Changed\n\n- **Breaking:** **themes:** Add home locale selector — theme API 1 required ([1111111](https://github.com/llleixx/picloom/commit/1111111111111111))\n- **themes:** Add placeholder cover ([2525252](https://github.com/llleixx/picloom/commit/2525252525252525))",
    );
    expect(notes).toContain(
      "### Deprecated\n\n- **config:** Mark old field deprecated ([4444444](https://github.com/llleixx/picloom/commit/4444444444444444))",
    );
    expect(notes).toContain(
      "### Removed\n\n- **api:** Drop legacy token header ([5555555](https://github.com/llleixx/picloom/commit/5555555555555555))",
    );
    expect(notes).toContain(
      "### Fixed\n\n- **storage:** Retry multipart abort ([2222222](https://github.com/llleixx/picloom/commit/2222222222222222))",
    );
    expect(notes).toContain(
      "### Security\n\n- Sanitize redirect target ([6666666](https://github.com/llleixx/picloom/commit/6666666666666666))",
    );
    expect(notes).toContain(
      "- Image: [`llleixx/picloom:1.1.0`](https://hub.docker.com/r/llleixx/picloom/tags?name=1.1.0)",
    );
    expect(notes).toContain(
      "- Commit: [abcdef1](https://github.com/llleixx/picloom/commit/abcdef1234567890abcdef1234567890abcdef12)",
    );
    expect(notes).toContain(
      "**Full Changelog**: https://github.com/llleixx/picloom/compare/v1.0.0...v1.1.0",
    );
    expect(notes).not.toContain("adjust release workflow");
    expect(notes).not.toContain("update guide");
    expect(notes).not.toContain("prepare 1.1.0");
    expect(notes).toContain(`llleixx/picloom@sha256:${"f".repeat(64)}`);
  });

  test("executes git commands cleanly without null-byte spawn errors", async () => {
    const repo = await mkdtemp(join(tmpdir(), "picloom-release-notes-"));
    try {
      const git = (...args: string[]) =>
        Bun.spawnSync(
          [
            "git",
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            ...args,
          ],
          { cwd: repo },
        );
      expect(git("init", "-q").exitCode).toBe(0);
      expect(
        git("commit", "--allow-empty", "-m", "chore: initial").exitCode,
      ).toBe(0);
      expect(git("tag", "v1.0.0").exitCode).toBe(0);
      expect(
        git(
          "commit",
          "--allow-empty",
          "-m",
          "style(themes): add placeholder cover and align theme cards",
        ).exitCode,
      ).toBe(0);
      expect(git("tag", "-a", "v1.0.1", "-m", "Highlight note").exitCode).toBe(
        0,
      );
      const sha = new TextDecoder()
        .decode(git("rev-parse", "v1.0.1^{commit}").stdout)
        .trim();
      const notes = await collectReleaseNotes(
        "v1.0.1",
        "1.0.1",
        sha,
        `sha256:${"a".repeat(64)}`,
        [{ tag_name: "v1.0.0", draft: false, prerelease: false }],
        repo,
        async (query) => {
          expect(query).toContain(sha);
          return {
            c0: {
              associatedPullRequests: {
                nodes: [{ ...reference(16, "contributor"), merged: true }],
              },
            },
          };
        },
      );
      expect(notes).toContain("Highlight note");
      expect(notes).toContain(
        "Thanks to @contributor for contributing [PR #16]",
      );
      expect(notes).toContain("Add placeholder cover and align theme cards");
      expect(notes).toContain("https://github.com/llleixx/picloom/commit/");
      expect(notes).toContain("compare/v1.0.0...v1.0.1");
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });
});

const digest = (digit: string) => `sha256:${digit.repeat(64)}`;
function registryFixture() {
  const entries: Record<string, any> = {
    "manifests/1.2.3": {
      manifests: [
        {
          digest: digest("a"),
          platform: { os: "linux", architecture: "amd64" },
        },
        {
          digest: digest("b"),
          platform: { os: "linux", architecture: "arm64" },
        },
      ],
    },
  };
  for (const [arch, manifest, config] of [
    ["amd64", "a", "c"],
    ["arm64", "b", "d"],
  ]) {
    entries[`manifests/${digest(manifest!)}`] = {
      config: { digest: digest(config!) },
    };
    entries[`blobs/${digest(config!)}`] = {
      os: "linux",
      architecture: arch,
      config: {
        Labels: {
          "org.opencontainers.image.revision": "commit",
          "org.opencontainers.image.version": "1.2.3",
          "org.opencontainers.image.source":
            "https://github.com/llleixx/picloom",
        },
      },
    };
  }
  const registry: Registry = {
    async get(path) {
      return entries[path]
        ? { value: entries[path], digest: digest("e") }
        : null;
    },
  };
  return { entries, registry };
}

describe("immutable version reuse", () => {
  test("reuses a complete matching image and distinguishes an absent version", async () => {
    const { registry } = registryFixture();
    expect(await inspectVersion(registry, "1.2.3", "commit")).toBe(digest("e"));
    expect(await inspectVersion(registry, "1.2.4", "commit")).toBeNull();
  });
  test("refuses conflicts in either platform and incomplete manifests", async () => {
    for (const field of [
      "org.opencontainers.image.revision",
      "org.opencontainers.image.version",
      "org.opencontainers.image.source",
    ]) {
      const { entries, registry } = registryFixture();
      entries[`blobs/${digest("d")}`].config.Labels[field] = "different";
      await expect(
        inspectVersion(registry, "1.2.3", "commit"),
      ).rejects.toThrow();
    }
    const { entries, registry } = registryFixture();
    entries["manifests/1.2.3"].manifests.pop();
    await expect(inspectVersion(registry, "1.2.3", "commit")).rejects.toThrow();
  });
  test("registry failures do not become permission to overwrite", async () => {
    const registry: Registry = {
      async get() {
        throw new Error("registry unavailable");
      },
    };
    await expect(inspectVersion(registry, "1.2.3", "commit")).rejects.toThrow(
      "registry unavailable",
    );
  });
});

import type { CommitRecord } from "./release";

type Reference = {
  number: number;
  repository: { nameWithOwner: string };
  author: { login?: string } | null;
  merged?: boolean;
  closingIssuesReferences?: { nodes: Reference[] } | null;
};

type Lookup = {
  [key: `c${number}`]: {
    associatedPullRequests?: { nodes: Reference[] };
  } | null;
  [key: `r${number}`]: Reference | null;
};

export type Credit = { number: number; login: string; kind: "issue" | "pull" };

// Only send commit IDs and local reference numbers to GitHub, never commit prose.
function references(repo: string, commit: CommitRecord) {
  const text = `${commit.subject}\n${commit.body ?? ""}`;
  const numbers = new Set<number>();
  const pattern =
    /(?:^|[^\w./#-])(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/|(?:([\w.-]+\/[\w.-]+))?#)([1-9]\d{0,9})\b/gi;
  for (const [, urlRepo, shortRepo, number] of text.matchAll(pattern)) {
    const target = urlRepo ?? shortRepo ?? repo;
    if (
      target.toLowerCase() === repo.toLowerCase() &&
      Number(number) <= 2147483647
    )
      numbers.add(Number(number));
  }
  return numbers;
}

export async function githubQuery(query: string): Promise<Lookup> {
  const child = Bun.spawn(["gh", "api", "graphql", "-f", `query=${query}`], {
    stdout: "pipe",
    stderr: "ignore",
    timeout: 20_000,
  });
  // A missing issue can produce partial data and a nonzero exit code.
  const [out, code] = await Promise.all([
    new Response(child.stdout).json(),
    child.exited,
  ]);
  if (!out?.data?.repository) throw new Error("No GitHub repository data");
  if (code !== 0 || out.errors?.length)
    console.warn("Some GitHub contributor references could not be resolved.");
  return out.data.repository;
}

export async function releaseCredits(
  repo: string,
  commits: CommitRecord[],
  query: typeof githubQuery,
) {
  const [owner, name] = repo.split("/");
  const result = new Map<string, Credit[]>();
  // Batch commits so a release does not require one API call per commit.
  for (let start = 0; start < commits.length; start += 20) {
    const batch = commits.slice(start, start + 20);
    const refs = batch.map((c) => references(repo, c));
    const fields = batch.map(
      (c, i) => `c${i}: object(oid: ${JSON.stringify(c.sha)}) {
        ... on Commit { associatedPullRequests(first: 5) { nodes { ...Pull } } }
      }`,
    );
    for (const n of new Set(refs.flatMap((set) => [...set]))) {
      fields.push(
        `r${n}: issueOrPullRequest(number: ${n}) { ...IssueInfo ...Pull }`,
      );
    }
    const author =
      "number repository { nameWithOwner } author { ... on User { login } }";
    try {
      const data = await query(`
        query { repository(owner: "${owner}", name: "${name}") { ${fields.join("\n")} } }
        fragment IssueInfo on Issue { ${author} }
        fragment Pull on PullRequest {
          ${author} merged
          closingIssuesReferences(first: 50) { nodes { ...IssueInfo } }
        }
      `);
      for (const [i, commit] of batch.entries()) {
        const credits = new Map<number, Credit>();
        const add = (item: Reference | null | undefined) => {
          if (
            !item ||
            item.repository.nameWithOwner.toLowerCase() !==
              repo.toLowerCase() ||
            item.merged === false
          )
            return;
          const login = item.author?.login;
          if (
            login &&
            login.toLowerCase() !== owner!.toLowerCase() &&
            login !== "ghost"
          ) {
            credits.set(item.number, {
              number: item.number,
              login,
              kind: item.merged ? "pull" : "issue",
            });
          }
          // An owner-authored PR may still resolve an external contributor's issue.
          for (const issue of item.closingIssuesReferences?.nodes ?? [])
            add(issue);
        };
        for (const number of refs[i]!) add(data[`r${number}`]);
        for (const pull of data[`c${i}`]?.associatedPullRequests?.nodes ?? [])
          add(pull);
        if (credits.size) result.set(commit.sha, [...credits.values()]);
      }
    } catch {
      console.warn(
        "GitHub contributor lookup unavailable. Continuing with the release notes.",
      );
      break;
    }
  }
  return result;
}

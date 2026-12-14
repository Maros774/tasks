// Reads open PRs and issues through the gh CLI, with the user's own gh login.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { repoLabel, toIssueRow, toPrRow } from "./model.mjs";
import { readConfig, readGithub, writeGithub } from "./store.mjs";

const run = promisify(execFile);

/** Runs gh once more if it fails: GitHub answers a 502/504 now and then. */
async function gh(args) {
  let failure;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { stdout } = await run("gh", args, { timeout: 30_000, maxBuffer: 16 * 1024 * 1024 });
      return stdout;
    } catch (error) {
      failure = error;
    }
  }
  if (failure?.code === "ENOENT") throw new Error("gh is not installed (https://cli.github.com)");
  const reason = String(failure?.stderr ?? failure?.message ?? "gh failed").trim().split("\n")[0];
  throw new Error(reason);
}

let me;
/** The GitHub login gh is signed in as: "mine" is what waits on it. */
async function whoAmI() {
  me ??= (await gh(["api", "user", "--jq", ".login"])).trim();
  return me;
}

const PR_FIELDS = "number,title,url,isDraft,author,reviewDecision,latestReviews,reviewRequests,statusCheckRollup";
const ISSUE_FIELDS = "number,title,url,updatedAt,labels,assignees,milestone";

/**
 * One read of every configured repository, written to ~/.tasks/github.json. Never throws:
 * the panel shows what went wrong, and a failing repository keeps its last good rows.
 */
export async function syncGithub() {
  let previous = { prs: [], issues: [], me: null, syncedAt: 0, error: null };
  try {
    previous = await readGithub();
  } catch {
    // An unreadable cache is replaced by this read.
  }
  try {
    const config = await readConfig();
    if (config.repos.length === 0) {
      await writeGithub({ prs: [], issues: [], me: null, syncedAt: Date.now(), error: null });
      return;
    }
    const login = await whoAmI();
    const settled = await Promise.allSettled(
      config.repos.map(async (repo) => {
        const [prs, issues] = await Promise.all([
          gh(["pr", "list", "--repo", repo, "--state", "open", "--limit", "50", "--json", PR_FIELDS]),
          gh(["issue", "list", "--repo", repo, "--state", "open", "--limit", "100", "--json", ISSUE_FIELDS]),
        ]);
        return {
          prs: JSON.parse(prs).map((pr) => toPrRow(repo, pr, login, config.repoAliases)),
          issues: JSON.parse(issues).map((issue) => toIssueRow(repo, issue, login, config.repoAliases)),
        };
      }),
    );
    const errors = [];
    const perRepo = settled.map((result, index) => {
      if (result.status === "fulfilled") return result.value;
      const repo = config.repos[index];
      errors.push(`${repo}: ${result.reason instanceof Error ? result.reason.message : result.reason}`);
      const label = repoLabel(repo, config.repoAliases);
      return {
        prs: (previous.prs ?? []).filter((row) => row.repo === label),
        issues: (previous.issues ?? []).filter((row) => row.repo === label),
      };
    });
    const prs = perRepo.flatMap((r) => r.prs);
    // The owner's moves first, then the newest.
    prs.sort((a, b) => Number(b.mine) - Number(a.mine) || b.number - a.number);
    const issues = perRepo.flatMap((r) => r.issues).sort((a, b) => b.updatedAt - a.updatedAt);
    await writeGithub({ prs, issues, me: login, syncedAt: Date.now(), error: errors.length ? errors.join("; ") : null });
  } catch (error) {
    // The last good read stays on screen, with what went wrong.
    await writeGithub({ ...previous, error: error instanceof Error ? error.message : String(error) }).catch(() => undefined);
  }
}

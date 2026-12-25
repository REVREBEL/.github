// scripts/backfill-banners.mjs
import { execFileSync } from "node:child_process";
import { readFile, rm, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createGitHubClient, listInstallationRepos } from "./sync-labels.mjs";

const BANNER_FILES = [
  "revrebel-readme-banner_dark.png",
  "revrebel-readme-banner-light.png",
  "revrebel-social-banner_dark.png",
  "revrebel-social-banner_light.png",
];

async function main() {
  const dryRun = !process.argv.includes("--apply");
  const owner = (process.env.GITHUB_REPOSITORY_OWNER || "REVREBEL").toLowerCase();
  const only = process.env.TARGET_REPOSITORY?.trim();
  const request = createGitHubClient(process.env.GH_TOKEN);

  const repos = (await listInstallationRepos(request)).filter(
    (r) =>
      r.full_name.toLowerCase().startsWith(owner + "/") &&
      !r.archived &&
      !r.disabled &&
      r.name !== ".github" &&
      (!only || r.full_name.toLowerCase() === only.toLowerCase())
  );

  console.log(`Backfilling banners for ${repos.length} repo(s); dry-run=${dryRun}`);

  for (const repo of repos) {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), "banners-"));
    try {
      execFileSync("node", ["scripts/generate-readme-banner.mjs"], {
        env: {
          ...process.env,
          REPO_NAME: repo.name,
          ASSETS_DIR: path.resolve("assets"),
          OUT_DIR: tmpDir,
        },
        stdio: "inherit",
      });

      for (const file of BANNER_FILES) {
        const repoPath = `assets/${file}`;
        let sha;
        try {
          const existing = await request(`/repos/${repo.full_name}/contents/${repoPath}`);
          sha = existing?.sha;
        } catch {
          // File doesn't exist yet — we'll create it
        }

        if (dryRun) {
          console.log(`[DRY-RUN] ${repo.full_name}: ${repoPath} (${sha ? "update" : "create"})`);
          continue;
        }

        const content = (await readFile(path.join(tmpDir, file))).toString("base64");
        await request(`/repos/${repo.full_name}/contents/${repoPath}`, {
          method: "PUT",
          body: JSON.stringify({
            message: `chore: add repo banner ${file}`,
            content,
            ...(sha ? { sha } : {}),
            branch: repo.default_branch,
          }),
        });
        console.log(`[OK] ${repo.full_name}: ${repoPath}`);
      }
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

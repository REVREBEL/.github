// scripts/backfill-banners.mjs
import { execFileSync } from "node:child_process";
import { readFile, rm, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createGitHubClient, listInstallationRepos } from "./sync-labels.mjs";

const BANNER_BASES = [
  "readme-banner_dark",
  "readme-banner_light",
  "social-banner_dark",
  "social-banner_light",
];

// Generated banners uploaded to .github/assets/
const BANNER_FILES = BANNER_BASES.flatMap((base) => [`${base}.png`, `${base}.jpg`]);

// Both .png and .jpg cleaned up from stray root assets/
const LEGACY_FILES = BANNER_BASES.flatMap((base) => [`${base}.png`, `${base}.jpg`]);

// Static files mirrored from REVREBEL/.github into each target repo
const MIRRORED_ASSETS = [
  // Footer banners
  { src: "assets/get-in-touch_dark.png", dest: ".github/assets/get-in-touch_dark.png" },
  { src: "assets/get-in-touch_light.png", dest: ".github/assets/get-in-touch_light.png" },
  // Icons
  { src: "assets/icons/blog-outline.png", dest: ".github/assets/icons/blog-outline.png" },
  { src: "assets/icons/email-outline_dark.png", dest: ".github/assets/icons/email-outline_dark.png" },
  { src: "assets/icons/email-outline_light.png", dest: ".github/assets/icons/email-outline_light.png" },
  { src: "assets/icons/github-outline_dark.png", dest: ".github/assets/icons/github-outline_dark.png" },
  { src: "assets/icons/github-outline_light.png", dest: ".github/assets/icons/github-outline_light.png" },
  { src: "assets/icons/linkedin-outline.png", dest: ".github/assets/icons/linkedin-outline.png" },
  // Blank templates
  { src: "assets/templates/readme-banner_dark.jpg", dest: ".github/assets/templates/readme-banner_dark.jpg" },
  { src: "assets/templates/readme-banner_dark.png", dest: ".github/assets/templates/readme-banner_dark.png" },
  { src: "assets/templates/readme-banner_light.jpg", dest: ".github/assets/templates/readme-banner_light.jpg" },
  { src: "assets/templates/readme-banner-light.png", dest: ".github/assets/templates/readme-banner-light.png" },
  { src: "assets/templates/social-banner_dark.jpg", dest: ".github/assets/templates/social-banner_dark.jpg" },
  { src: "assets/templates/social-banner_dark.png", dest: ".github/assets/templates/social-banner_dark.png" },
  { src: "assets/templates/social-banner_light.jpg", dest: ".github/assets/templates/social-banner_light.jpg" },
  { src: "assets/templates/social-banner_light.png", dest: ".github/assets/templates/social-banner_light.png" },
  // Generator script (replaced if present)
  { src: "scripts/generate-readme-banner.mjs", dest: "scripts/generate-readme-banner.mjs" },
];

const TARGET_DIR = ".github/assets";
const LEGACY_DIR = "assets";
const PR_BRANCH = "chore/backfill-repo-banners";
const PR_TITLE = "chore: update REVREBEL repository banners and assets";

function isProtectedBranchError(err) {
  const msg = String(err?.message || "").toLowerCase();
  return (
    (msg.includes("http 409") || msg.includes("http 403") || msg.includes("http 422")) &&
    (msg.includes("pull request") ||
      msg.includes("protected branch") ||
      msg.includes("required status check") ||
      msg.includes("rules") ||
      msg.includes("gh006") ||
      msg.includes("gh013"))
  );
}

function isEmptyRepoError(err) {
  const msg = String(err?.message || "").toLowerCase();
  return msg.includes("http 409") && msg.includes("git repository is empty");
}

async function getExistingFile(request, fullName, repoPath, branch) {
  try {
    return await request(
      `/repos/${fullName}/contents/${repoPath}?ref=${encodeURIComponent(branch)}`
    );
  } catch (err) {
    if (String(err?.message || "").includes("HTTP 404")) {
      return undefined;
    }
    throw err;
  }
}

async function upsertFileIfChanged(request, fullName, branch, repoPath, contentBase64, commitMessage) {
  const existing = await getExistingFile(request, fullName, repoPath, branch);

  // Skip commit if the file already exists with identical content
  if (existing?.content && existing.content.replace(/\s+/g, "") === contentBase64) {
    console.log(`[UNCHANGED] ${fullName} (${branch}): ${repoPath}`);
    return false;
  }

  await request(`/repos/${fullName}/contents/${repoPath}`, {
    method: "PUT",
    body: JSON.stringify({
      message: commitMessage,
      content: contentBase64,
      ...(existing?.sha ? { sha: existing.sha } : {}),
      branch,
    }),
  });
  console.log(`[OK] ${fullName} (${branch}): ${repoPath}`);
  return true;
}

async function loadMirroredAssets() {
  const items = [];
  for (const entry of MIRRORED_ASSETS) {
    const absPath = path.resolve(entry.src);
    const contentBase64 = (await readFile(absPath)).toString("base64");
    items.push({ dest: entry.dest, contentBase64 });
  }
  return items;
}

async function uploadBannersAndAssets(request, fullName, branch, tmpDir, mirroredItems) {
  // 1. Write the 8 generated banners into .github/assets/
  for (const file of BANNER_FILES) {
    const repoPath = `${TARGET_DIR}/${file}`;
    const content = (await readFile(path.join(tmpDir, file))).toString("base64");
    await upsertFileIfChanged(
      request,
      fullName,
      branch,
      repoPath,
      content,
      `chore: update repo banner ${repoPath}`
    );
  }

  // 2. Mirror footer assets, icons, blank templates, and generate-readme-banner.mjs
  for (const item of mirroredItems) {
    await upsertFileIfChanged(
      request,
      fullName,
      branch,
      item.dest,
      item.contentBase64,
      `chore: sync ${item.dest} from REVREBEL/.github`
    );
  }

  // 3. Clean up stray top-level assets/*.png AND assets/*.jpg
  for (const file of LEGACY_FILES) {
    const legacyPath = `${LEGACY_DIR}/${file}`;
    const legacyExisting = await getExistingFile(request, fullName, legacyPath, branch);
    if (!legacyExisting?.sha) continue;

    await request(`/repos/${fullName}/contents/${legacyPath}`, {
      method: "DELETE",
      body: JSON.stringify({
        message: `chore: remove misplaced ${legacyPath} (moved to ${TARGET_DIR}/)`,
        sha: legacyExisting.sha,
        branch,
      }),
    });
    console.log(`[CLEANUP] ${fullName} (${branch}): deleted ${legacyPath}`);
  }
}

async function ensurePrBranch(request, fullName, defaultBranch) {
  const baseRef = await request(
    `/repos/${fullName}/git/ref/heads/${encodeURIComponent(defaultBranch)}`
  );
  const baseSha = baseRef.object.sha;

  try {
    await request(`/repos/${fullName}/git/refs`, {
      method: "POST",
      body: JSON.stringify({
        ref: `refs/heads/${PR_BRANCH}`,
        sha: baseSha,
      }),
    });
  } catch (err) {
    if (String(err?.message || "").includes("HTTP 422")) {
      await request(
        `/repos/${fullName}/git/refs/heads/${encodeURIComponent(PR_BRANCH)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            sha: baseSha,
            force: true,
          }),
        }
      );
    } else {
      throw err;
    }
  }
}

async function openOrReusePullRequest(request, ownerName, fullName, defaultBranch) {
  const existing = await request(
    `/repos/${fullName}/pulls?state=open&head=${encodeURIComponent(`${ownerName}:${PR_BRANCH}`)}&base=${encodeURIComponent(defaultBranch)}`
  );
  if (Array.isArray(existing) && existing.length > 0) {
    return existing[0].html_url;
  }

  const pr = await request(`/repos/${fullName}/pulls`, {
    method: "POST",
    body: JSON.stringify({
      title: PR_TITLE,
      head: PR_BRANCH,
      base: defaultBranch,
      body: "Automated backfill of REVREBEL banners, footer assets, icons, templates, and `scripts/generate-readme-banner.mjs`.",
    }),
  });
  return pr.html_url;
}

async function main() {
  const dryRun = !process.argv.includes("--apply");
  const ownerRaw = process.env.GITHUB_REPOSITORY_OWNER || "REVREBEL";
  const owner = ownerRaw.toLowerCase();
  const only = process.env.TARGET_REPOSITORY?.trim().toLowerCase();
  const request = createGitHubClient(process.env.GH_TOKEN);

  const mirroredItems = await loadMirroredAssets();
  console.log(`Loaded ${mirroredItems.length} mirrored asset(s) + script from REVREBEL/.github`);

  const repos = (await listInstallationRepos(request)).filter(
    (r) =>
      r.full_name.toLowerCase().startsWith(owner + "/") &&
      !r.archived &&
      !r.disabled &&
      r.name !== ".github" &&
      (!only ||
        r.full_name.toLowerCase() === only ||
        r.name.toLowerCase() === only)
  );

  console.log(`Backfilling banners & assets for ${repos.length} repo(s); dry-run=${dryRun}`);

  const summary = { direct: [], pr: [], skipped: [], failed: [], dryRun: [] };

  for (const repo of repos) {
    const defaultBranch = repo.default_branch || "main";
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

      if (dryRun) {
        for (const file of BANNER_FILES) {
          const repoPath = `${TARGET_DIR}/${file}`;
          const existing = await getExistingFile(request, repo.full_name, repoPath, defaultBranch);
          console.log(`[DRY-RUN] ${repo.full_name}: ${repoPath} (${existing ? "update" : "create"})`);
        }
        for (const item of mirroredItems) {
          const existing = await getExistingFile(request, repo.full_name, item.dest, defaultBranch);
          console.log(`[DRY-RUN] ${repo.full_name}: ${item.dest} (${existing ? "replace if changed" : "create"})`);
        }
        for (const file of LEGACY_FILES) {
          const legacyPath = `${LEGACY_DIR}/${file}`;
          const legacyExisting = await getExistingFile(request, repo.full_name, legacyPath, defaultBranch);
          if (legacyExisting?.sha) {
            console.log(`[DRY-RUN] ${repo.full_name}: ${legacyPath} (delete misplaced file)`);
          }
        }
        summary.dryRun.push(repo.full_name);
        continue;
      }

      try {
        await uploadBannersAndAssets(request, repo.full_name, defaultBranch, tmpDir, mirroredItems);
        summary.direct.push(repo.full_name);
      } catch (directErr) {
        if (isEmptyRepoError(directErr)) {
          console.log(`[SKIP] ${repo.full_name}: Git repository has 0 commits`);
          summary.skipped.push(`${repo.full_name} (empty)`);
          continue;
        }

        if (!isProtectedBranchError(directErr)) {
          throw directErr;
        }

        console.warn(
          `[PROTECTED] ${repo.full_name} (${defaultBranch}) requires a PR. Falling back to ${PR_BRANCH}...`
        );

        await ensurePrBranch(request, repo.full_name, defaultBranch);
        await uploadBannersAndAssets(request, repo.full_name, PR_BRANCH, tmpDir, mirroredItems);
        const prUrl = await openOrReusePullRequest(
          request,
          repo.owner?.login || ownerRaw,
          repo.full_name,
          defaultBranch
        );
        console.log(`[PR] ${repo.full_name}: ${prUrl}`);
        summary.pr.push(`${repo.full_name} -> ${prUrl}`);
      }
    } catch (repoErr) {
      if (isEmptyRepoError(repoErr)) {
        console.log(`[SKIP] ${repo.full_name}: Git repository has 0 commits`);
        summary.skipped.push(`${repo.full_name} (empty)`);
      } else {
        console.error(`[FAILED] ${repo.full_name}: ${repoErr.message || repoErr}`);
        summary.failed.push(`${repo.full_name}: ${repoErr.message || repoErr}`);
      }
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  }

  console.log("\n=== Backfill Summary ===");
  if (dryRun) console.log(`Dry-run repos:  ${summary.dryRun.length}`);
  console.log(`Direct commits: ${summary.direct.length}`);
  console.log(`Pull requests:  ${summary.pr.length}`);
  console.log(`Skipped:        ${summary.skipped.length}`);
  console.log(`Failed:         ${summary.failed.length}`);

  if (summary.pr.length > 0) {
    console.log("\nPRs opened/updated:");
    for (const item of summary.pr) console.log(`  - ${item}`);
  }

  if (summary.failed.length > 0) {
    console.log("\nFailures (logged and skipped):");
    for (const item of summary.failed) console.log(`  - ${item}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

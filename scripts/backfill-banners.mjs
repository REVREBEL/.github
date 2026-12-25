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

const PR_BRANCH = "chore/backfill-repo-banners";
const PR_TITLE = "chore: update REVREBEL repository banners";

function isProtectedBranchError(err) {
  const msg = String(err?.message || "").toLowerCase();
  return (
    (msg.includes("http 409") || msg.includes("http 403") || msg.includes("http 422")) &&
    (msg.includes("pull request") ||
      msg.includes("protected branch") ||
      msg.includes("rules") ||
      msg.includes("gh006") ||
      msg.includes("gh013"))
  );
}

async function getExistingSha(request, fullName, repoPath, branch) {
  try {
    const existing = await request(
      `/repos/${fullName}/contents/${repoPath}?ref=${encodeURIComponent(branch)}`
    );
    return existing?.sha;
  } catch (err) {
    if (String(err?.message || "").includes("HTTP 404")) {
      return undefined;
    }
    throw err;
  }
}

async function uploadBannersToBranch(request, fullName, branch, tmpDir) {
  for (const file of BANNER_FILES) {
    const repoPath = `assets/${file}`;
    const sha = await getExistingSha(request, fullName, repoPath, branch);
    const content = (await readFile(path.join(tmpDir, file))).toString("base64");

    await request(`/repos/${fullName}/contents/${repoPath}`, {
      method: "PUT",
      body: JSON.stringify({
        message: `chore: add repo banner ${file}`,
        content,
        ...(sha ? { sha } : {}),
        branch,
      }),
    });
    console.log(`[OK] ${fullName} (${branch}): ${repoPath}`);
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
      body: "Automated backfill of REVREBEL README and social banners (`assets/revrebel-*-banner*.png`).",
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

  const repos = (await listInstallationRepos(request)).filter(
    (r) =>
      r.full_name.toLowerCase().startsWith(owner + "/") &&
      !r.archived &&
      !r.disabled &&
      r.name !== ".github" &&
      (!only ||
        r.full_name.toLowerCase() === only

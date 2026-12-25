// scripts/sync-color-inspector.mjs
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createGitHubClient, listInstallationRepos } from "./sync-labels.mjs";

const INSPECTOR_FILENAME = "color-token-inspector.html";
const TEMPLATE_PATH = path.resolve("assets/tools/color-token-inspector.html");
const PR_BRANCH = "chore/sync-color-token-inspector";
const PR_TITLE = "chore: sync color-token-inspector.html alongside primary CSS";

const IGNORED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".vitepress",
  ".docusaurus",
  "coverage",
  "vendor",
  "public",
  "static",
]);

const PRIMARY_CSS_CANDIDATES = [
  "colors.css",
  "tokens.css",
  "theme.css",
  "index.css",
  "globals.css",
  "global.css",
  "app.css",
  "main.css",
  "styles.css",
];

function isIgnoredPath(filePath) {
  const parts = filePath.split("/");
  return parts.slice(0, -1).some((segment) => IGNORED_DIRS.has(segment));
}

function detectPrimaryCssFolder(treeEntries) {
  const cssFiles = treeEntries
    .filter(
      (item) =>
        item.type === "blob" &&
        item.path.endsWith(".css") &&
        !item.path.endsWith(".min.css") &&
        !item.path.endsWith(".module.css") &&
        !isIgnoredPath(item.path)
    )
    .map((item) => item.path);

  if (cssFiles.length === 0) return null;

  const byDir = new Map();
  for (const filePath of cssFiles) {
    const dir = path.posix.dirname(filePath);
    const base = path.posix.basename(filePath);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(base);
  }

  let bestDir = null;
  let bestScore = -1;

  for (const [dir, files] of byDir.entries()) {
    const lowerFiles = files.map((f) => f.toLowerCase());
    const hasPrimary = PRIMARY_CSS_CANDIDATES.some((cand) => lowerFiles.includes(cand));
    if (!hasPrimary) continue;

    let score = 0;
    for (let i = 0; i < PRIMARY_CSS_CANDIDATES.length; i++) {
      if (lowerFiles.includes(PRIMARY_CSS_CANDIDATES[i])) {
        score += (PRIMARY_CSS_CANDIDATES.length - i) * 10;
      }
    }
    if (/(^|\/)(styles|css|theme|tokens)(\/|$)/i.test(dir)) score += 20;
    if (dir.startsWith("src/") || dir.startsWith("app/")) score += 10;

    if (score > bestScore) {
      bestScore = score;
      bestDir = { dir, files };
    }
  }

  return bestDir;
}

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

async function getExistingFile(request, fullName, repoPath, branch) {
  try {
    const encoded = repoPath.split("/").map(encodeURIComponent).join("/");
    return await request(
      `/repos/${fullName}/contents/${encoded}?ref=${encodeURIComponent(branch)}`
    );
  } catch (err) {
    if (String(err?.message || "").includes("HTTP 404")) return null;
    throw err;
  }
}

async function upsertFile(request, fullName, branch, targetPath, templateB64) {
  const existing = await getExistingFile(request, fullName, targetPath, branch);

  if (existing?.content && existing.content.replace(/\s+/g, "") === templateB64) {
    console.log(`[UNCHANGED] ${fullName}: ${targetPath}`);
    return false;
  }

  const encoded = targetPath.split("/").map(encodeURIComponent).join("/");
  await request(`/repos/${fullName}/contents/${encoded}`, {
    method: "PUT",
    body: JSON.stringify({
      message: `chore: copy ${INSPECTOR_FILENAME} alongside primary CSS`,
      content: templateB64,
      ...(existing?.sha ? { sha: existing.sha } : {}),
      branch,
    }),
  });
  console.log(`[OK] ${fullName} (${branch}): ${targetPath}`);
  return true;
}

async function ensurePrBranch(request, fullName, defaultBranch) {
  const baseRef = await request(
    `/repos/${fullName}/git/ref/heads/${encodeURIComponent(defaultBranch)}`
  );
  const baseSha = baseRef.object.sha;

  try {
    await request(`/repos/${fullName}/git/refs`, {
      method: "POST",
      body: JSON.stringify({ ref: `refs/heads/${PR_BRANCH}`, sha: baseSha }),
    });
  } catch (err) {
    if (String(err?.message || "").includes("HTTP 422")) {
      await request(`/repos/${fullName}/git/refs/heads/${encodeURIComponent(PR_BRANCH)}`, {
        method: "PATCH",
        body: JSON.stringify({ sha: baseSha, force: true }),
      });
    } else {
      throw err;
    }
  }
}

async function openOrReusePr(request, ownerName, fullName, defaultBranch, targetPath) {
  const existing = await request(
    `/repos/${fullName}/pulls?state=open&head=${encodeURIComponent(`${ownerName}:${PR_BRANCH}`)}&base=${encodeURIComponent(defaultBranch)}`
  );
  if (Array.isArray(existing) && existing.length > 0) return existing[0].html_url;

  const pr = await request(`/repos/${fullName}/pulls`, {
    method: "POST",
    body: JSON.stringify({
      title: PR_TITLE,
      head: PR_BRANCH,
      base: defaultBranch,
      body: `Copies \`${INSPECTOR_FILENAME}\` into \`${path.posix.dirname(targetPath)}\` alongside the primary CSS.`,
    }),
  });
  return pr.html_url;
}

async function main() {
  const dryRun = !process.argv.includes("--apply");
  const ownerRaw = process.env.GITHUB_REPOSITORY_OWNER || "REVREBEL";
  const owner = ownerRaw.toLowerCase();
  const only = process.env.TARGET_REPOSITORY?.trim().toLowerCase();
  const templateB64 = (await readFile(TEMPLATE_PATH)).toString("base64");
  const request = createGitHubClient(process.env.GH_TOKEN);

  const repos = (await listInstallationRepos(request)).filter(
    (r) =>
      r.full_name.toLowerCase().startsWith(owner + "/") &&
      !r.archived &&
      !r.disabled &&
      r.name !== ".github" &&
      (!only || r.full_name.toLowerCase() === only || r.name.toLowerCase() === only)
  );

  console.log(`Scanning ${repos.length} repo(s) for primary CSS folders; dry-run=${dryRun}`);

  for (const repo of repos) {
    if (repo.size === 0) continue;
    const defaultBranch = repo.default_branch || "main";

    try {
      const treeRes = await request(
        `/repos/${repo.full_name}/git/trees/${encodeURIComponent(defaultBranch)}?recursive=1`
      );
      const match = detectPrimaryCssFolder(treeRes?.tree || []);

      if (!match) {
        console.log(`[SKIP] ${repo.full_name}: no primary CSS folder found`);
        continue;
      }

      const targetPath =
        match.dir === "." ? INSPECTOR_FILENAME : `${match.dir}/${INSPECTOR_FILENAME}`;

      if (dryRun) {
        console.log(`[DRY-RUN] ${repo.full_name} -> ${targetPath}`);
        continue;
      }

      try {
        await upsertFile(request, repo.full_name, defaultBranch, targetPath, templateB64);
      } catch (directErr) {
        if (!isProtectedBranchError(directErr)) throw directErr;

        await ensurePrBranch(request, repo.full_name, defaultBranch);
        const changed = await upsertFile(
          request,
          repo.full_name,
          PR_BRANCH,
          targetPath,
          templateB64
        );
        if (changed) {
          const prUrl = await openOrReusePr(
            request,
            repo.owner?.login || ownerRaw,
            repo.full_name,
            defaultBranch,
            targetPath
          );
          console.log(`[PR] ${repo.full_name}: ${prUrl}`);
        }
      }
    } catch (err) {
      console.error(`[FAILED] ${repo.full_name}: ${err.message || err}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

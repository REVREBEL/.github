// scripts/sync-readmes.mjs
import { createGitHubClient, listInstallationRepos } from "./sync-labels.mjs";

const PR_BRANCH = "chore/sync-readme-header-footer";
const PR_TITLE = "chore: add REVREBEL README header and footer";

const HEADER_BLOCK = `<p align="center">
  <picture>
    <source
      media="(prefers-color-scheme: dark)"
      srcset="./.github/assets/readme-banner_dark.png"
    />
    <img
      src="./.github/assets/readme-banner_light.png"
      alt="Repository banner"
    />
  </picture>
</p>`;

const FOOTER_BLOCK = `<table>
  <tbody>
    <tr>
      <td valign="middle" width="1200" height="200">
        <div>
          <img src="https://raw.githubusercontent.com/REVREBEL/.github/main/assets/get-in-touch_dark.png" alt="Get in Touch" width="150" valign="top" />
          &emsp;
          <a href="https://github.com/REVREBEL" target="_blank"><img src="https://raw.githubusercontent.com/REVREBEL/.github/main/assets/icons/github-outline_dark.png" alt="GitHub" width="36" /></a>
          <a href="mailto:hello@revrebel.io" target="_blank"><img src="https://raw.githubusercontent.com/REVREBEL/.github/main/assets/icons/email-outline_dark.png" alt="Email" width="36" /></a>
          <a href="https://www.linkedin.com/company/revrebel/" target="_blank"><img src="https://raw.githubusercontent.com/REVREBEL/.github/main/assets/icons/linkedin-outline.png" alt="LinkedIn" width="36" /></a>
          <a href="https://www.revrebel.io/blog" target="_blank"><img src="https://raw.githubusercontent.com/REVREBEL/.github/main/assets/icons/blog-outline.png" alt="Blog" width="36" /></a>
          <a href="https://revrebel.io" target="_blank" style="display: inline-block;"><img src="https://img.shields.io/badge/website-163666?style=for-the-badge" alt="Website" height="40" align="right" /></a>
        </div>
      </td>
    </tr>
  </tbody>
</table>`;

function hasHeader(markdown) {
  return /readme-banner[_-](dark|light)\.(png|jpg|gif)/i.test(markdown);
}

function hasFooter(markdown) {
  return /get-in-touch[_-](dark|light)\.(png|jpg)/i.test(markdown);
}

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

async function getReadme(request, fullName, branch) {
  try {
    return await request(
      `/repos/${fullName}/readme?ref=${encodeURIComponent(branch)}`
    );
  } catch (err) {
    if (String(err?.message || "").includes("HTTP 404")) {
      return undefined;
    }
    throw err;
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
          body: JSON.stringify({ sha: baseSha, force: true }),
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
      body: "Automated sync adding the missing REVREBEL README header banner and/or footer.",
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
        r.full_name.toLowerCase() === only ||
        r.name.toLowerCase() === only)
  );

  console.log(`Checking READMEs for ${repos.length} repo(s); dry-run=${dryRun}`);

  const summary = { direct: [], pr: [], unchanged: [], skipped: [], failed: [], dryRun: [] };

  for (const repo of repos) {
    const defaultBranch = repo.default_branch || "main";

    try {
      const readme = await getReadme(request, repo.full_name, defaultBranch);
      if (!readme?.path || !readme?.content) {
        console.log(`[SKIP] ${repo.full_name}: no README found`);
        summary.skipped.push(`${repo.full_name} (no README)`);
        continue;
      }

      const original = Buffer.from(readme.content, "base64").toString("utf8");
      const missingHeader = !hasHeader(original);
      const missingFooter = !hasFooter(original);

      if (!missingHeader && !missingFooter) {
        console.log(`[UNCHANGED] ${repo.full_name}: header and footer already present`);
        summary.unchanged.push(repo.full_name);
        continue;
      }

      let updated = original;
      const changes = [];

      if (missingHeader) {
        updated = `${HEADER_BLOCK}\n\n${updated.replace(/^\s+/, "")}`;
        changes.push("header");
      }

      if (missingFooter) {
        updated = `${updated.replace(/\s+$/, "")}\n\n${FOOTER_BLOCK}\n`;
        changes.push("footer");
      }

      if (dryRun) {
        console.log(
          `[DRY-RUN] ${repo.full_name}: ${readme.path} (add ${changes.join(" + ")})`
        );
        summary.dryRun.push(`${repo.full_name} (+${changes.join(", ")})`);
        continue;
      }

      const encodedPath = readme.path.split("/").map(encodeURIComponent).join("/");
      const commitPayload = {
        message: `chore: add REVREBEL README ${changes.join(" and ")}`,
        content: Buffer.from(updated, "utf8").toString("base64"),
        sha: readme.sha,
      };

      try {
        await request(`/repos/${repo.full_name}/contents/${encodedPath}`, {
          method: "PUT",
          body: JSON.stringify({ ...commitPayload, branch: defaultBranch }),
        });
        console.log(`[OK] ${repo.full_name} (${defaultBranch}): added ${changes.join(" + ")}`);
        summary.direct.push(repo.full_name);
      } catch (directErr) {
        if (!isProtectedBranchError(directErr)) {
          throw directErr;
        }

        console.warn(
          `[PROTECTED] ${repo.full_name} (${defaultBranch}) requires a PR. Falling back to ${PR_BRANCH}...`
        );

        await ensurePrBranch(request, repo.full_name, defaultBranch);
        const branchReadme = await getReadme(request, repo.full_name, PR_BRANCH);
        await request(`/repos/${repo.full_name}/contents/${encodedPath}`, {
          method: "PUT",
          body: JSON.stringify({
            ...commitPayload,
            sha: branchReadme?.sha || readme.sha,
            branch: PR_BRANCH,
          }),
        });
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
        console.log(`[SKIP] ${repo.full_name}: empty repository`);
        summary.skipped.push(`${repo.full_name} (empty)`);
      } else {
        console.error(`[FAILED] ${repo.full_name}: ${repoErr.message || repoErr}`);
        summary.failed.push(`${repo.full_name}: ${repoErr.message || repoErr}`);
      }
    }
  }

  console.log("\n=== README Sync Summary ===");
  if (dryRun) console.log(`Dry-run updates: ${summary.dryRun.length}`);
  console.log(`Direct commits:  ${summary.direct.length}`);
  console.log(`Pull requests:   ${summary.pr.length}`);
  console.log(`Unchanged:       ${summary.unchanged.length}`);
  console.log(`Skipped:         ${summary.skipped.length}`);
  console.log(`Failed:          ${summary.failed.length}`);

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

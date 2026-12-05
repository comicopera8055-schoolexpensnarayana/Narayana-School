import { execSync } from "node:child_process";

/* Deploy entry point for Cloudflare Workers Builds.
 *
 * Cloudflare's build system installs dependencies and then runs the project's
 * "Deploy command" — it does not run a separate build step unless one is
 * configured. Running the build here makes the deploy correct even when the
 * dashboard's Build command field is empty, which is what broke earlier
 * builds with `assets.directory dist does not exist`.
 *
 * Set the Deploy command to:  node scripts/deploy.mjs
 */
const run = (cmd) => {
  console.log(`\n$ ${cmd}`);
  execSync(cmd, { stdio: "inherit" });
};

run("npx tsc -b");
run("npx vp build");

// Fail loudly rather than deploying a stale or empty site.
const { existsSync } = await import("node:fs");
if (!existsSync(new URL("../dist/index.html", import.meta.url))) {
  throw new Error("Build finished but dist/index.html is missing — refusing to deploy.");
}

run("npx wrangler deploy");

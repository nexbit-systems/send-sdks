#!/usr/bin/env node
// Checks the package as it would be published (owner step, docs/runbooks/sdk-release.md):
// only dist, README and LICENSE; exports built; 0.x semver; MIT; no runtime dependencies.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
const errors = [];
if (!/^0\.\d+\.\d+$/.test(pkg.version)) errors.push(`version ${pkg.version} is not 0.x semver`);
if (pkg.license !== "MIT") errors.push("licence must be MIT");
if (Object.keys(pkg.dependencies ?? {}).length) errors.push("must have no runtime dependencies");
const walk = (v) => (typeof v === "string" ? [v] : Object.values(v).flatMap(walk));
for (const f of walk(pkg.exports)) if (f.startsWith("./dist") && !existsSync(join(dir, f))) errors.push(`export ${f} is not built`);
const files = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json"], { cwd: dir, encoding: "utf8" }))[0].files.map((f) => f.path);
const stray = files.filter((f) => !/^(dist\/|README\.md$|LICENSE$|package\.json$)/.test(f));
if (stray.length) errors.push(`the package would include ${stray.join(", ")}`);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`${pkg.name}@${pkg.version}: ${files.length} files, ok`);

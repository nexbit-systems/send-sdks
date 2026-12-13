#!/usr/bin/env node
/**
 * `npx @nexbit/send init`: sets a project up to send with Nexbit Send.
 *
 * 1. Asks for an API key (typed without echo; or NEXBIT_SEND_API_KEY when it is set).
 * 2. Checks the key with one cheap read.
 * 3. Finds the framework from package.json (Next.js, Express or plain Node) and TypeScript from tsconfig.json.
 * 4. Adds NEXBIT_SEND_API_KEY to .env.local (Next.js) or .env, makes sure git ignores that file, and writes one
 *    example sender that it never overwrites.
 *
 * The key is never printed, logged or put on the command line.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { stdin, stdout, stderr, argv, env, exit, cwd } from "node:process";
import { createInterface } from "node:readline";
import { DEFAULT_BASE_URL, VERSION } from "./http.js";

export type Framework = "next" | "express" | "node";

export interface Plan {
  framework: Framework;
  typescript: boolean;
  envFile: string;
  example: string;
  /** Next.js App Router folder ("app" or "src/app"), when there is one. */
  appDir?: string;
}

/** What init will write, from the project's files. Pure, for tests. */
export function plan(dir: string, read: (p: string) => string | null = (p) => (existsSync(p) ? readFileSync(p, "utf8") : null)): Plan {
  let deps: Record<string, string> = {};
  const pkg = read(join(dir, "package.json"));
  if (pkg) {
    try {
      const j = JSON.parse(pkg) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      deps = { ...j.devDependencies, ...j.dependencies };
    } catch {
      // An unreadable package.json is treated as plain Node.
    }
  }
  const typescript = read(join(dir, "tsconfig.json")) !== null || "typescript" in deps;
  const ext = typescript ? "ts" : "js";
  if ("next" in deps) {
    const appDir = read(join(dir, "src", "app", "layout.tsx")) !== null || read(join(dir, "src", "app", "layout.js")) !== null || read(join(dir, "src", "app", "layout.jsx")) !== null ? "src/app" : "app";
    return { framework: "next", typescript, envFile: ".env.local", appDir, example: `${appDir}/api/send-test/route.${ext}` };
  }
  if ("express" in deps) return { framework: "express", typescript, envFile: ".env", example: `nexbit-send-example.${typescript ? "ts" : "mjs"}` };
  return { framework: "node", typescript, envFile: ".env", example: `nexbit-send-example.${typescript ? "ts" : "mjs"}` };
}

/** The example sender for a plan. Uses the address from NEXBIT_SEND_FROM so nothing personal is written to disk. */
export function exampleFile(p: Plan): string {
  const from = 'process.env.NEXBIT_SEND_FROM ?? "Your app <hello@your-verified-domain.example>"';
  if (p.framework === "next") {
    return `import { NexbitSend } from "@nexbit/send";

const send = new NexbitSend(); // reads NEXBIT_SEND_API_KEY

// POST /api/send-test with {"to":"you@example.com"} sends one test email.
// Remove this route, or protect it, before you deploy.
export async function POST(request${p.typescript ? ": Request" : ""}) {
  const { to } = await request.json();
  const result = await send.messages.send({
    from: ${from},
    to,
    subject: "It works",
    html: "<p>Your app is sending with <strong>Nexbit Send</strong>.</p>",
    test_mode: true, // remove to deliver for real
  });
  return Response.json(result, { status: 202 });
}
`;
  }
  const head = p.framework === "express"
    ? `import express from "express";
import { NexbitSend } from "@nexbit/send";

const app = express();
app.use(express.json());
const send = new NexbitSend(); // reads NEXBIT_SEND_API_KEY

app.post("/send-test", async (req, res) => {
  const result = await send.messages.send({
    from: ${from},
    to: req.body.to,
    subject: "It works",
    html: "<p>Your app is sending with <strong>Nexbit Send</strong>.</p>",
    test_mode: true, // remove to deliver for real
  });
  res.status(202).json(result);
});

app.listen(3000, () => console.log("POST http://localhost:3000/send-test"));
`
    : `import { NexbitSend } from "@nexbit/send";

const send = new NexbitSend(); // reads NEXBIT_SEND_API_KEY
const to = process.argv[2] ?? "you@example.com";

const result = await send.messages.send({
  from: ${from},
  to,
  subject: "It works",
  html: "<p>Your app is sending with <strong>Nexbit Send</strong>.</p>",
  test_mode: true, // remove to deliver for real
});
console.log(result.id, result.recipients.map((r) => r.status).join(", "));
`;
  return head;
}

/** Adds the key line unless the file already sets it. Returns false when it was already there. */
export function envUpdate(existing: string | null, key: string): string | null {
  if (existing && /^\s*NEXBIT_SEND_API_KEY\s*=/m.test(existing)) return null;
  const sep = existing && !existing.endsWith("\n") ? "\n" : "";
  return `${sep}# Nexbit Send (secret: keep this file out of git)\nNEXBIT_SEND_API_KEY=${key}\n`;
}

/** True when .gitignore already covers the file. Only plain names and simple globs are checked. */
export function ignored(gitignore: string | null, file: string): boolean {
  if (!gitignore) return false;
  return gitignore.split(/\r?\n/).map((l) => l.trim()).some((l) => l === file || l === `/${file}` || l === ".env*" || l === ".env*.local" && file.endsWith(".local") || l === "*.local" && file.endsWith(".local"));
}

/** Reads a line without echoing what is typed. */
function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    const rlx = rl as unknown as { _writeToOutput?: (s: string) => void; output: NodeJS.WriteStream };
    stdout.write(question);
    rlx._writeToOutput = (s: string) => {
      if (s.includes("\n") || s.includes("\r")) stdout.write("\n");
    };
    rl.question("", (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

type Check = { ok: true; mode: string } | { ok: false; reason: string };

/** One read that every key may make: any answer except 401 proves the key. */
export async function checkKey(key: string, baseUrl: string, f: typeof fetch = fetch): Promise<Check> {
  let res: Response;
  try {
    res = await f(`${baseUrl.replace(/\/+$/, "")}/v1/domains?limit=1`, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "User-Agent": `nexbit-send-cli/${VERSION}` }, signal: AbortSignal.timeout(15_000) });
  } catch {
    return { ok: false, reason: `Could not reach ${baseUrl}. Check your connection and try again.` };
  }
  await res.body?.cancel().catch(() => {});
  if (res.status === 401) return { ok: false, reason: "That key was not accepted. Copy it again from API keys in the Send dashboard." };
  if (res.status >= 500) return { ok: false, reason: `Nexbit Send answered ${res.status}. Try again in a minute.` };
  return { ok: true, mode: key.startsWith("nbk_test_") ? "test" : "live" };
}

function help(): void {
  stdout.write(`nexbit-send ${VERSION}

Usage: npx @nexbit/send init [--dir <path>] [--base-url <url>]

Sets this project up to send with Nexbit Send: asks for your API key (hidden),
checks it, saves it to .env.local (Next.js) or .env, and writes an example sender.
Set NEXBIT_SEND_API_KEY first to skip the question (for CI).
`);
}

async function main(args: string[]): Promise<number> {
  const cmd = args[0];
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    help();
    return cmd ? 0 : 1;
  }
  if (cmd === "--version" || cmd === "-v") {
    stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (cmd !== "init") {
    stderr.write(`Unknown command "${cmd}". Try: npx @nexbit/send init\n`);
    return 1;
  }
  const opt = (name: string) => {
    const i = args.indexOf(name);
    return i > 0 ? args[i + 1] : undefined;
  };
  const dir = opt("--dir") ?? cwd();
  const baseUrl = opt("--base-url") ?? env.NEXBIT_SEND_API_URL ?? DEFAULT_BASE_URL;

  let key = env.NEXBIT_SEND_API_KEY ?? "";
  if (!key) {
    if (!stdin.isTTY) {
      stderr.write("Set NEXBIT_SEND_API_KEY, or run this in a terminal to type the key.\n");
      return 1;
    }
    stdout.write("Create a key in the Send dashboard under API keys (a test key is fine to start).\n");
    key = await askHidden("API key (hidden): ");
  }
  if (!/^nbk_(live|test)_[A-Za-z0-9]+$/.test(key)) {
    stderr.write("That doesn't look like a Nexbit Send key (they start with nbk_live_ or nbk_test_).\n");
    return 1;
  }
  const check = await checkKey(key, baseUrl);
  if (!check.ok) {
    stderr.write(`${check.reason}\n`);
    return 1;
  }
  stdout.write(`Key accepted (${check.mode} mode).\n`);

  const p = plan(dir);
  const envPath = join(dir, p.envFile);
  const add = envUpdate(existsSync(envPath) ? readFileSync(envPath, "utf8") : null, key);
  if (add) {
    appendFileSync(envPath, add, { mode: 0o600 });
    stdout.write(`Saved NEXBIT_SEND_API_KEY to ${p.envFile}.\n`);
  } else stdout.write(`${p.envFile} already sets NEXBIT_SEND_API_KEY; left it as it is.\n`);

  const giPath = join(dir, ".gitignore");
  const gi = existsSync(giPath) ? readFileSync(giPath, "utf8") : null;
  if (!ignored(gi, p.envFile)) {
    appendFileSync(giPath, `${gi && !gi.endsWith("\n") ? "\n" : ""}${p.envFile}\n`);
    stdout.write(`Added ${p.envFile} to .gitignore.\n`);
  }

  const examplePath = join(dir, p.example);
  if (existsSync(examplePath)) stdout.write(`${p.example} already exists; not changed.\n`);
  else {
    mkdirSync(dirname(examplePath), { recursive: true });
    writeFileSync(examplePath, exampleFile(p));
    stdout.write(`Wrote ${relative(dir, examplePath)} (${p.framework === "next" ? "Next.js route" : p.framework === "express" ? "Express route" : "script"}).\n`);
  }
  stdout.write(`
Next:
  1. npm install @nexbit/send
  2. Set NEXBIT_SEND_FROM to an address on a domain you verified in Send.
  3. ${p.framework === "next" ? "npm run dev, then POST /api/send-test with {\"to\":\"you@example.com\"}" : p.framework === "express" ? `run ${p.example}, then POST /send-test with {"to":"you@example.com"}` : `node --env-file=.env ${p.example} you@example.com`}
The example sends in test mode; remove test_mode to deliver for real.
`);
  return 0;
}

const isMain = (() => {
  try {
    return import.meta.url === new URL(`file://${argv[1] ?? ""}`).href || (argv[1] ?? "").endsWith("/nexbit-send") || (argv[1] ?? "").endsWith("cli.js");
  } catch {
    return false;
  }
})();
if (isMain) main(argv.slice(2)).then((code) => exit(code), (err: unknown) => {
  stderr.write(`nexbit-send: ${err instanceof Error ? err.message : String(err)}\n`);
  exit(1);
});

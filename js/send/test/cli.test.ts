import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkKey, envUpdate, exampleFile, ignored, plan } from "../src/cli.js";
import { FakeSend } from "./fake.js";

const files = (m: Record<string, string>) => (p: string) => {
  const hit = Object.entries(m).find(([k]) => p.endsWith(k));
  return hit ? hit[1] : null;
};

describe("plan", () => {
  it.each([
    [{ "/package.json": '{"dependencies":{"next":"16"}}', "/tsconfig.json": "{}" }, "next", ".env.local", "app/api/send-test/route.ts"],
    [{ "/package.json": '{"dependencies":{"next":"16"}}', "/src/app/layout.tsx": "x" }, "next", ".env.local", "src/app/api/send-test/route.js"],
    [{ "/package.json": '{"dependencies":{"express":"5"}}' }, "express", ".env", "nexbit-send-example.mjs"],
    [{ "/package.json": '{"devDependencies":{"typescript":"5"}}' }, "node", ".env", "nexbit-send-example.ts"],
    [{ "/package.json": "not json" }, "node", ".env", "nexbit-send-example.mjs"],
    [{}, "node", ".env", "nexbit-send-example.mjs"],
  ])("%o", (fs, framework, envFile, example) => {
    const p = plan("/proj", files(fs));
    expect([p.framework, p.envFile, p.example]).toEqual([framework, envFile, example]);
  });

  it("writes examples that never contain a key and send in test mode", () => {
    for (const framework of ["next", "express", "node"] as const) {
      const src = exampleFile({ framework, typescript: true, envFile: ".env", example: "x" });
      expect(src).toContain("test_mode: true");
      expect(src).not.toMatch(/nbk_/);
      expect(src).toContain('from "@nexbit/send"');
    }
  });
});

describe("env file", () => {
  it("adds the key once", () => {
    expect(envUpdate(null, "nbk_test_k")).toContain("NEXBIT_SEND_API_KEY=nbk_test_k\n");
    expect(envUpdate("A=1", "nbk_test_k")!.startsWith("\n#")).toBe(true);
    expect(envUpdate("A=1\nNEXBIT_SEND_API_KEY=old\n", "nbk_test_k")).toBeNull();
  });

  it.each([
    [null, ".env", false],
    [".env\n", ".env", true],
    ["/.env.local", ".env.local", true],
    [".env*", ".env.local", true],
    ["*.local", ".env.local", true],
    ["node_modules", ".env", false],
  ] as const)("gitignore %j covers %s: %s", (gi, f, want) => {
    expect(ignored(gi, f)).toBe(want);
  });
});

describe("checkKey", () => {
  let fake: FakeSend;
  beforeEach(async () => {
    fake = await new FakeSend().start();
  });
  afterEach(() => fake.stop());

  it.each([
    [200, true],
    [403, true],
    [401, false],
    [503, false],
  ])("status %i ok=%s", async (status, ok) => {
    fake.answer({ status, json: {} });
    const r = await checkKey("nbk_test_k", fake.url);
    expect(r.ok).toBe(ok);
    expect(fake.seen[0]!.url).toBe("/v1/domains?limit=1");
    expect(fake.seen[0]!.headers.authorization).toBe("Bearer nbk_test_k");
  });
});

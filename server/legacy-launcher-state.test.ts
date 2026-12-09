import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realLauncherStateDir } from "./legacy-env.ts";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe("realLauncherStateDir", () => {
  it("names the real folder when the legacy launcher's state dir is a symlink", () => {
    const root = mkdtempSync(join(tmpdir(), "legacy-launcher-state-"));
    roots.push(root);
    const next = join(root, "ovis");
    mkdirSync(next, { mode: 0o700 });
    symlinkSync(next, join(root, "herdr-web-ui"));
    expect(realLauncherStateDir(join(root, "herdr-web-ui"))).toBe(realpathSync(next));
    expect(realLauncherStateDir(next)).toBe(next);
  });

  it("keeps a missing folder and no legacy launcher as they are", () => {
    expect(realLauncherStateDir(null)).toBeNull();
    expect(realLauncherStateDir("/nonexistent/herdr-web-ui")).toBe("/nonexistent/herdr-web-ui");
  });
});

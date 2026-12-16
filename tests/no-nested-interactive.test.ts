import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

// ux-audit #68: a <button> inside a link is invalid HTML — two tab
// stops per action and screen readers announce it twice. Navigation
// that looks like a button must be ONE styled link (buttonClass).
// This scans the source so the pattern cannot creep back.
function tsxFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return tsxFiles(p);
    return e.name.endsWith(".tsx") ? [p] : [];
  });
}

describe("no button-inside-link (ux-audit #68)", () => {
  it("no <Link> or <a> directly wraps a <Button> or <button>", () => {
    const root = path.resolve(__dirname, "..");
    const offenders: string[] = [];
    for (const file of [...tsxFiles(path.join(root, "app")), ...tsxFiles(path.join(root, "components"))]) {
      const src = fs.readFileSync(file, "utf8");
      const re = /<(?:Link|a)\b[^>]*>\s*<(?:Button|button)\b/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        offenders.push(`${path.relative(root, file)}:${src.slice(0, m.index).split("\n").length}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

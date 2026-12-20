// Sanity check: every hand-authored fallback parses cleanly against its role library.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createParser } from "@openuidev/react-lang";
import { libraryForRole } from "../src/ui/library";
import { GEN_ROLES } from "../src/types";

const dir = join(import.meta.dirname, "..", "src", "ui", "fallbacks");
let bad = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".oui")).sort()) {
  if (!file.includes("-")) continue; // frame-weather checked separately
  const role = GEN_ROLES.find((r) => file.startsWith(`${r}-`));
  if (!role) continue;
  const oui = readFileSync(join(dir, file), "utf8");
  const lib = libraryForRole(role);
  const parser = createParser(lib.toJSONSchema(), lib.root);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r: any = parser.parse(oui);
  const errors = r.meta?.errors ?? [];
  const rootName = r.root?.typeName ?? r.root?.name ?? JSON.stringify(r.root)?.slice(0, 80);
  if (errors.length || !r.root) {
    bad++;
    console.log(`FAIL ${file}:`, JSON.stringify(errors).slice(0, 400), rootName);
  } else {
    const kids = r.root?.props?.children?.length ?? 0;
    console.log(`ok   ${file} (${kids} children)`);
  }
}
const wl = readFileSync(join(dir, "frame-weather.oui"), "utf8").replace("{{weatherHeadline}}", "Scam Weather").replace("{{weatherBody}}", "Gift card scams are rising.");
const wlib = libraryForRole("frame");
const wr: any = createParser(wlib.toJSONSchema(), wlib.root).parse(wl);
if ((wr.meta?.errors ?? []).length) { bad++; console.log("FAIL frame-weather", wr.meta.errors); } else console.log("ok   frame-weather.oui");
console.log(bad ? `\n${bad} fallback(s) failed` : "\nall fallbacks parse");
process.exit(bad ? 1 : 0);

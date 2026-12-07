// Astral Age Sprint — graded entrypoint (Node 22, standard library only).
// The video itself (video.mp4) and its 8-still sheet (keyframes.jpg) were
// made before entry by generate.mjs, which lives in this repository.
// This program only hands the sheet in: it copies keyframes.jpg to
// /output/entry.png and prints that path, as the competition rules require.
import { copyFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Resolve repo files from this file's own location, never from the working
// directory: the grader runs with cwd /, so a relative path would not find
// keyframes.jpg.
const here = dirname(fileURLToPath(import.meta.url));
const sheet = join(here, "keyframes.jpg");

if (!existsSync(sheet)) {
  throw new Error("keyframes.jpg is missing from the repository root");
}
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const out = join(outDir, "entry.png");
copyFileSync(sheet, out);
console.log(out);

import path from "node:path";
import { defaultConfig } from "../core/config.ts";
import { safePath } from "../core/engine.ts";
import { cleanImage, hasMetadata, readImageMetadata } from "../core/images.ts";
import { parsePersonalPack, PERSONAL_FILE } from "../core/personal.ts";
import { IMAGE_EXTENSIONS } from "../core/rules/files.ts";
import { extension } from "../core/text.ts";
import { ScanProblem } from "../core/types.ts";
import { openFolder, resolveRoot } from "./folder.ts";
import { requireOutside, writeOutput } from "./output.ts";

export interface CleanSummary {
  checked: number;
  written: string[];
  failed: { path: string; why: string }[];
}

/** Writes cleaned copies of images that carry metadata. Originals are only read. */
export async function cleanImages(project: string, out: string, force: boolean): Promise<CleanSummary> {
  const root = await resolveRoot(project);
  const target = await requireOutside(root, out);
  const source = await openFolder(root, { config: defaultConfig() });
  const pack = source.files.find((file) => file.path === PERSONAL_FILE);
  const personal = pack ? parsePersonalPack(new TextDecoder().decode(await pack.load())) : null;
  const summary: CleanSummary = { checked: 0, written: [], failed: [] };
  for (const file of source.files) {
    if (file.git === "ignored" || !IMAGE_EXTENSIONS.has(extension(file.path))) continue;
    summary.checked++;
    const shown = safePath(file.path, personal);
    try {
      const bytes = await file.load();
      const found = readImageMetadata(bytes);
      if (!found) summary.failed.push({ path: shown, why: "not a supported image" });
      else if (hasMetadata(found) || found.damaged) {
        const result = cleanImage(bytes);
        if (result.ok) {
          await writeOutput(path.join(target, file.path), result.bytes, force);
          summary.written.push(shown);
        } else {
          summary.failed.push({ path: shown, why: result.why });
        }
      }
    } catch (error) {
      summary.failed.push({ path: shown, why: error instanceof ScanProblem ? error.message : "could not be processed" });
    }
  }
  return summary;
}

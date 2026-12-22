import { randomBytes } from "node:crypto";
import { link, lstat, mkdir, realpath, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { ScanProblem } from "../core/types.ts";

/** Resolves the nearest existing parent, so a link cannot hide where a new file would end up. */
async function realTarget(target: string): Promise<string> {
  const missing: string[] = [];
  let current = path.resolve(target);
  for (;;) {
    try {
      return path.join(await realpath(current), ...missing);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) throw new ScanProblem("The output location does not exist.");
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

export function contains(folder: string, target: string): boolean {
  const relative = path.relative(folder, target);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** Refuses output locations inside the audited project, which RepoReady promises not to modify. */
export async function requireOutside(project: string, target: string): Promise<string> {
  const resolved = await realTarget(target);
  let root = path.resolve(project);
  try {
    root = await realpath(root);
  } catch {
    // The scan reports a missing project itself.
  }
  if (contains(root, resolved)) throw new ScanProblem("The output location is inside the audited project or is the project itself. RepoReady never writes there, so choose a location outside it.");
  return resolved;
}

/** Writes a file through a temporary name. An existing file is only replaced with `force`. */
export async function writeOutput(target: string, content: string | Uint8Array, force: boolean): Promise<void> {
  const temporary = path.join(path.dirname(target), `.repoready-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(temporary, content, { flag: "wx" });
  } catch {
    throw new ScanProblem("The output file could not be written.");
  }
  try {
    if (force) {
      const existing = await lstat(target).catch(() => null);
      if (existing?.isDirectory()) throw new ScanProblem("The output location is a folder. Name a file instead.");
      await rename(temporary, target);
      return;
    }
    // A hard link fails when the name is taken, which makes the check and the write one step.
    await link(temporary, target);
  } catch (error) {
    if (error instanceof ScanProblem) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST") throw new ScanProblem("The output file already exists. Use --force to replace it.");
    if (force) throw new ScanProblem("The output file could not be written.");
    try {
      // Some file systems, such as exFAT, have no hard links.
      await writeFile(target, content, { flag: "wx" });
    } catch (retry) {
      throw new ScanProblem((retry as NodeJS.ErrnoException).code === "EEXIST" ? "The output file already exists. Use --force to replace it." : "The output file could not be written.");
    }
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

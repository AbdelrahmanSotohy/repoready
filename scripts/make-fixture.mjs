// Writes the synthetic student project to a folder, so the real CLI can scan real files.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { demoFiles } from "../dist/demo/project.js";

const target = path.resolve(process.argv[2] ?? ".tmp/smart-plant-monitor");
if (existsSync(target)) {
  console.error("The target folder already exists. Choose a new one.");
  process.exit(1);
}
for (const file of demoFiles()) {
  const full = path.join(target, file.path);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, file.content);
}
console.log("Synthetic project written.");

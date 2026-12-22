// Writes the synthetic student project to a new folder, so the real CLI can scan real files.
// Usage: node scripts/make-fixture.mjs [folder] [--git]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { demoFiles } from "../dist/demo/project.js";

export function writeFixture(target, { git = false } = {}) {
  if (existsSync(target)) throw new Error("The target folder already exists. Choose a new one.");
  const write = (name, content) => {
    const full = path.join(target, name);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  const files = demoFiles();
  for (const file of files) write(file.path, file.content);
  write("web/node_modules/example/index.js", "module.exports = {};\n");
  write("server/__pycache__/app.cpython-313.pyc", Uint8Array.of(0, 1, 2, 3));
  if (!git) return;
  // Fixed identity and no user settings, so nothing personal enters the fixture.
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(target, "no-such-file"), GIT_CONFIG_NOSYSTEM: "1" };
  const run = (...args) => execFileSync("git", ["-c", "user.name=Demo", "-c", "user.email=demo@example.com", ...args], { cwd: target, env, stdio: "ignore" });
  const staged = files.filter((file) => file.staged).map((file) => file.path);
  run("init", "-b", "main");
  run("add", "--", ...files.filter((file) => file.git === "tracked" && !file.staged).map((file) => file.path), "server/__pycache__");
  run("commit", "-m", "Synthetic project");
  if (staged.length > 0) run("add", "--", ...staged);
}

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  try {
    writeFixture(path.resolve(args.find((arg) => !arg.startsWith("--")) ?? ".tmp/smart-plant-monitor"), { git: args.includes("--git") });
    console.log("Synthetic project written.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

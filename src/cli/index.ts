#!/usr/bin/env node
import { main } from "./main.ts";

process.exitCode = await main(process.argv.slice(2), {
  out: (text) => { process.stdout.write(text); },
  err: (text) => { process.stderr.write(text); },
  // REPOREADY_COLOR keeps the colors when the output is captured.
  color: (process.stdout.isTTY || process.env["REPOREADY_COLOR"] === "1") && !process.env["NO_COLOR"],
});

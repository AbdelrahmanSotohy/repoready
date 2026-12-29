import { spawn } from "node:child_process";
import path from "node:path";

/** Opens the dashboard in the default browser. The address is an argument, never part of a shell command. */
export function openLink(url: string): void {
  const [program, args] =
    process.platform === "win32" ? [path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "rundll32.exe"), ["url.dll,FileProtocolHandler", url]]
    : process.platform === "darwin" ? ["/usr/bin/open", [url]]
    : ["xdg-open", [url]];
  const child = spawn(program, args, { stdio: "ignore", detached: true, shell: false });
  // The link is printed as well, so a missing browser is not a problem.
  child.on("error", () => undefined);
  child.unref();
}

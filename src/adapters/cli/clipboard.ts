/**
 * Clipboard access through the OS's own tools.
 *
 * No dependency, no native addon: Windows ships `Get-Clipboard`, macOS ships
 * `pbpaste`, Linux has `wl-paste` or `xclip`. If none is available we simply
 * return undefined and the caller asks the user to paste manually.
 */
import { spawnSync } from "node:child_process";

interface Candidate {
  command: string;
  args: string[];
}

function candidates(): Candidate[] {
  if (process.platform === "win32") {
    return [
      {
        command: "powershell",
        args: ["-NoProfile", "-NonInteractive", "-Command", "Get-Clipboard -Raw"],
      },
    ];
  }
  if (process.platform === "darwin") {
    return [{ command: "pbpaste", args: [] }];
  }
  return [
    { command: "wl-paste", args: ["--no-newline"] },
    { command: "xclip", args: ["-selection", "clipboard", "-o"] },
  ];
}

/** Returns the current clipboard text, or undefined when unavailable/empty. */
export function readClipboard(): string | undefined {
  for (const candidate of candidates()) {
    const result = spawnSync(candidate.command, candidate.args, {
      encoding: "utf8",
      timeout: 5_000,
      windowsHide: true,
    });
    if (result.status === 0 && typeof result.stdout === "string") {
      const text = result.stdout.trim();
      if (text.length > 0) return text;
    }
  }
  return undefined;
}

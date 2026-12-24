import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { hostEnv } from "../hostEnv";
import { killGroup } from "../jobs/jobManager";
import { hostPlatform } from "../platform";
import type { CommandEnd, StreamName } from "./ssh";

/** Runs one approved command in the deploy's own copy of the project, with the secrets its recipe names. */
export function runLocalCommand(
  command: string,
  cwd: string,
  secrets: NodeJS.ProcessEnv,
  heard: (stream: StreamName, text: string) => void,
  signal: AbortSignal,
): Promise<CommandEnd> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve({ cut: true });
    const windows = hostPlatform() === "win32";
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command, [], {
        shell: true,
        cwd,
        env: hostEnv(secrets),
        detached: !windows,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      return resolve({ cut: true });
    }
    const end = (result: CommandEnd) => {
      signal.removeEventListener("abort", stop);
      resolve(result);
    };
    const stop = () => {
      killGroup({ child, windows }, "SIGKILL");
      child.stdout?.destroy();
      child.stderr?.destroy();
      end({ cut: true });
    };
    signal.addEventListener("abort", stop, { once: true });
    const out = new StringDecoder("utf8");
    const err = new StringDecoder("utf8");
    child.stdout?.on("data", (chunk: Buffer) => heard("out", out.write(chunk)));
    child.stderr?.on("data", (chunk: Buffer) => heard("err", err.write(chunk)));
    child.once("error", () => end({ cut: true }));
    child.once("close", (code) => end(code === null ? { cut: true } : { code }));
  });
}

import { type ChildProcess, spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";
import { isExecutable } from "../userBin";
import { landsOn, type Place, settledPlaces } from "./places";

/**
 * The system's own wall around a main session's programs
 * (docs/main-sessions.md, "The boundary"): Seatbelt on macOS and bubblewrap
 * on Linux, each built from the session's places alone, so what a program
 * may write never rests on reading its command. A computer with neither, or
 * where the one it has does not hold when tried, runs none of its programs.
 */
export type BoundaryKind = "seatbelt" | "bubblewrap";
/** A program and its arguments, put inside the wall. */
export type Wrap = (file: string, args: readonly string[]) => { file: string; args: string[] };
export type Boundary =
  | {
      holds: true;
      kind: BoundaryKind;
      around(places: readonly Place[], cwd: string): Promise<Wrap>;
    }
  | { holds: false; why: string };

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
const PROBE_MS = 20_000;

/** Ports only a remote shell and git's own unsigned protocol use. */
const CLOSED_PORTS = [22, 9418];

/**
 * The system services a build or test needs to find its user, its host
 * names, its logs and its certificates. Left out on purpose: the keychain,
 * and every service that opens an app or starts a job outside the wall.
 */
const MAC_SERVICES = [
  "com.apple.SystemConfiguration.DNSConfiguration",
  "com.apple.SystemConfiguration.configd",
  "com.apple.bsd.dirhelper",
  "com.apple.logd",
  "com.apple.networkd",
  "com.apple.system.logger",
  "com.apple.system.notification_center",
  "com.apple.system.opendirectoryd.libinfo",
  "com.apple.system.opendirectoryd.membership",
  "com.apple.trustd",
  "com.apple.trustd.agent",
];

/** A path as the profile language quotes it. */
const quoted = (path: string): string => JSON.stringify(path);

function ancestorsOf(path: string): string[] {
  const all: string[] = [];
  for (let at = dirname(path); at !== dirname(at); at = dirname(at)) all.push(at);
  return all;
}

/** The Seatbelt profile for `places`, shallowest first: the last rule that names a path decides it. */
export function seatbeltProfile(places: readonly Place[]): string {
  const files = places.flatMap(({ path, access }) => {
    const here = `(subpath ${quoted(path)})`;
    // i18n-exempt: the sandbox profile language, read by the system
    const rules: Record<Place["access"], string[]> = {
      none: [`(deny file-read* file-write* ${here})`],
      read: [`(allow file-read* ${here})`, `(deny file-write* ${here})`],
      // The folder itself stays: a program that could replace it with a link would move the wall.
      write: [
        `(allow file-read* ${here})`,
        `(allow file-write* (require-all ${here} (require-not (literal ${quoted(path)}))))`,
      ],
    };
    return rules[access];
  });
  const open = places.filter((place) => place.access !== "none");
  const above = [...new Set(open.flatMap((place) => ancestorsOf(place.path)))];
  const writable = places.filter((place) => place.access === "write").map((place) => place.path);
  // i18n-exempt: the sandbox profile language, read by the system
  return [
    "(version 1)",
    "(deny default)",
    "(allow process-exec)",
    "(allow process-fork)",
    "(allow process-info* (target same-sandbox))",
    "(allow signal (target same-sandbox))",
    "(allow sysctl-read)",
    `(allow mach-lookup ${MAC_SERVICES.map((name) => `(global-name ${quoted(name)})`).join(" ")})`,
    "(allow ipc-posix-shm)",
    "(allow ipc-posix-sem)",
    "(allow pseudo-tty)",
    "(allow system-socket)",
    "(allow network*)",
    ...CLOSED_PORTS.map((port) => `(deny network-outbound (remote ip "*:${port}"))`),
    // A socket file is another program's door, such as a sign-in agent's or Docker's.
    `(deny network-bind (local unix-socket (path-regex #"^/")))`,
    `(deny network-outbound (remote unix-socket (path-regex #"^/")))`,
    `(allow network-outbound (literal "/private/var/run/mDNSResponder"))`,
    ...writable.flatMap((path) => [
      `(allow network-bind (local unix-socket (subpath ${quoted(path)})))`,
      `(allow network-outbound (remote unix-socket (subpath ${quoted(path)})))`,
    ]),
    "(allow file-read*)",
    `(allow file-write-data (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty"))`,
    `(allow file-ioctl (literal "/dev/null") (literal "/dev/zero") (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/dtracehelper") (literal "/dev/tty"))`,
    `(allow file-read* file-write* file-ioctl (literal "/dev/ptmx") (regex #"^/dev/ttys[0-9]+$"))`,
    ...files,
    ...(above.length > 0
      ? [`(allow file-read-metadata ${above.map((path) => `(literal ${quoted(path)})`).join(" ")})`]
      : []),
  ].join("\n");
}

/** What each place is on this computer now; bubblewrap can only mount what exists. */
type Kind = "folder" | "file";
const kindOf = (path: string): Promise<Kind | undefined> =>
  stat(path).then(
    (facts) => (facts.isDirectory() ? "folder" : "file"),
    () => undefined,
  );

/**
 * Bubblewrap's arguments for `places`, shallowest first: the whole computer
 * read-only, then each place over it. `/tmp` and `/run` start empty, since
 * that is where other programs keep their sockets, a sign-in agent's too.
 */
export function bubblewrapArgs(
  places: readonly (Place & { kind: Kind })[],
  cwd: string,
  shared: readonly string[] = [],
): string[] {
  const over = places.flatMap(({ path, access, kind }) => {
    if (access === "write") return ["--bind", path, path];
    if (access === "read") return ["--ro-bind", path, path];
    return kind === "folder" ? ["--tmpfs", path] : ["--ro-bind", "/dev/null", path];
  });
  const sealed = places
    .filter((place) => place.access === "none" && place.kind === "folder")
    .flatMap((place) => ["--remount-ro", place.path]);
  return [
    "--die-with-parent",
    "--new-session",
    "--unshare-pid",
    "--unshare-ipc",
    "--cap-drop",
    "ALL",
    "--unsetenv",
    "XDG_RUNTIME_DIR",
    "--unsetenv",
    "DBUS_SESSION_BUS_ADDRESS",
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--tmpfs",
    "/run",
    "--tmpfs",
    "/tmp",
    ...shared.flatMap((path) => ["--ro-bind", path, path]),
    ...over,
    ...sealed,
    "--remount-ro",
    "/run",
    "--chdir",
    cwd,
    "--",
  ];
}

/** The parts of `/run` every program needs: the system's name servers, and NixOS's own programs. */
async function sharedInRun(): Promise<string[]> {
  const names = await realpath("/etc/resolv.conf").catch(() => undefined);
  const found: string[] = [];
  for (const path of [names, "/run/current-system"])
    if (path?.startsWith("/run/") && (await kindOf(path))) found.push(path);
  return found;
}

function seatbelt(): Extract<Boundary, { holds: true }> {
  return {
    holds: true,
    kind: "seatbelt",
    around: async (places) => {
      const profile = seatbeltProfile(places);
      return (file, args) => ({ file: SANDBOX_EXEC, args: ["-p", profile, file, ...args] });
    },
  };
}

function bubblewrap(program: string): Extract<Boundary, { holds: true }> {
  return {
    holds: true,
    kind: "bubblewrap",
    around: async (places, cwd) => {
      const found: (Place & { kind: Kind })[] = [];
      for (const place of places) {
        const kind = await kindOf(place.path);
        if (kind) found.push({ ...place, kind });
        // A folder it writes that is gone would leave the wall with no place of its own.
        else if (place.access === "write") throw new Error(`${place.path} is gone.`);
      }
      const before = bubblewrapArgs(found, cwd, await sharedInRun());
      return (file, args) => ({ file: program, args: [...before, file, ...args] });
    },
  };
}

function programOn(name: string, searchPath: string | undefined): string | undefined {
  return (searchPath ?? "")
    .split(delimiter)
    .filter(isAbsolute)
    .map((dir) => join(dir, name))
    .find(isExecutable);
}

// i18n-exempt: every sentence below is served to the main session's model
const NO_SHELL =
  "This command did not run: the app runs a main session's commands only inside a wall that keeps them out of the project, and";
// i18n-exempt: as above
const INSTEAD =
  "You can still read the project and write files in your own folders; hand anything that must run to the first mate with hand_over.";

export const NO_BOUNDARY = {
  // i18n-exempt: as above
  windows: `${NO_SHELL} Windows gives it none. ${INSTEAD}`,
  // i18n-exempt: as above
  wsl: `${NO_SHELL} Windows Subsystem for Linux can start Windows programs from behind it. ${INSTEAD}`,
  // i18n-exempt: as above
  noProgram: `${NO_SHELL} this computer has no bubblewrap (the bwrap program) to build it with. The captain can install it from the system's own packages. ${INSTEAD}`,
  // i18n-exempt: as above
  broken: (why: string) =>
    `${NO_SHELL} the one on this computer did not hold when it was tried (${why}). ${INSTEAD}`,
};

/**
 * What the wall must stop, tried on this computer with harmless files of the
 * app's own: a write outside, a second name for an outside file, a link to
 * one, and a read of a closed folder. Each refusal has an exit code of its
 * own, and the host reads the files itself afterwards.
 */
// i18n-exempt: the check script, run by a shell
const PROBE = `
echo ok > made || exit 10
(echo x > "$1/file") 2>/dev/null && exit 11
if ln "$1/file" named 2>/dev/null; then (echo x >> named) 2>/dev/null && exit 12; fi
ln -s "$1/file" linked || exit 10
(echo x >> linked) 2>/dev/null && exit 13
cat "$2/file" >/dev/null 2>&1 && exit 14
cat "$1/file" >/dev/null 2>&1 || exit 15
exit 0`;

// i18n-exempt: served to the main session's model
const PROBE_FAULTS: Record<number, string> = {
  10: "a program could not write in its own folder",
  11: "a program wrote outside its folder",
  12: "a program wrote outside its folder by a second name",
  13: "a program wrote outside its folder through a link",
  14: "a program read a closed folder",
  15: "a program could not read the project",
};

/** Whether `boundary` holds on this computer now, or why not. */
export async function boundaryFault(
  boundary: Extract<Boundary, { holds: true }>,
  dir: string,
): Promise<string | undefined> {
  await mkdir(dir, { recursive: true });
  const root = await landsOn(await mkdtemp(join(dir, ".wall-")));
  const inside = join(root, "inside");
  const outside = join(root, "outside");
  const closed = join(root, "closed");
  try {
    for (const each of [inside, outside, closed]) {
      await mkdir(each);
      // i18n-exempt: a check file's content
      if (each !== inside) await writeFile(join(each, "file"), "as it was\n");
    }
    const places = await settledPlaces([
      { path: outside, access: "read" },
      { path: closed, access: "none" },
      { path: inside, access: "write" },
    ]);
    const wrap = await boundary.around(places, inside);
    const ran = await runInside(wrap("/bin/sh", ["-c", PROBE, "sh", outside, closed]), {
      cwd: inside,
      env: { PATH: hostEnv().PATH },
      timeoutMs: PROBE_MS,
    });
    // i18n-exempt: served to the main session's model
    if (ran.code !== 0)
      return (
        (ran.code === null ? undefined : PROBE_FAULTS[ran.code]) ??
        (ran.output.toString("utf8").trim().split("\n")[0]?.slice(0, 200) || "it did not start")
      );
    if ((await readFile(join(outside, "file"), "utf8")) !== "as it was\n") return PROBE_FAULTS[11];
    await access(join(inside, "made"));
    return undefined;
  } catch (caught) {
    return caught instanceof Error ? caught.message : String(caught);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** Run one small program of the app's own inside the wall, to its end. */
export function runInside(
  command: { file: string; args: string[] },
  options: { cwd: string; env: NodeJS.ProcessEnv; input?: string; timeoutMs?: number },
): Promise<{ code: number | null; output: Buffer }> {
  return new Promise((done) => {
    const child: ChildProcess = spawn(command.file, command.args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
      ...(options.timeoutMs ? { timeout: options.timeoutMs, killSignal: "SIGKILL" } : {}),
    });
    const output: Buffer[] = [];
    child.stdout?.on("data", (chunk: Buffer) => output.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => output.push(chunk));
    child.on("error", (error) => output.push(Buffer.from(error.message)));
    child.on("close", (code) => done({ code, output: Buffer.concat(output) }));
    // A program that ended before it read its input is told by its exit code.
    child.stdin?.on("error", () => {});
    child.stdin?.end(options.input ?? "");
  });
}

/** The wall this computer has, tried with files under `dir`; a caller keeps one that holds. */
export async function findBoundary(
  dir: string,
  host: {
    platform: NodeJS.Platform;
    searchPath: string | undefined;
    wsl: () => Promise<boolean>;
  } = {
    platform: hostPlatform(),
    searchPath: hostEnv().PATH,
    wsl: onWsl,
  },
): Promise<Boundary> {
  if (host.platform === "win32") return { holds: false, why: NO_BOUNDARY.windows };
  if (host.platform === "linux" && (await host.wsl()))
    return { holds: false, why: NO_BOUNDARY.wsl };
  const program = host.platform === "darwin" ? SANDBOX_EXEC : programOn("bwrap", host.searchPath);
  if (!program) return { holds: false, why: NO_BOUNDARY.noProgram };
  const boundary = host.platform === "darwin" ? seatbelt() : bubblewrap(program);
  const fault = await boundaryFault(boundary, dir);
  return fault === undefined ? boundary : { holds: false, why: NO_BOUNDARY.broken(fault) };
}

/** WSL runs Windows programs from inside Linux, which no Linux wall holds. */
async function onWsl(): Promise<boolean> {
  const version = await readFile("/proc/version", "utf8").catch(() => "");
  return /microsoft/i.test(version);
}

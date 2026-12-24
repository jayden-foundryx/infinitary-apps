import { access, lstat, readlink, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { protectedPlaces } from "../files/fileReach";
import { hostPlatform } from "../platform";

/**
 * Where one main session may read and write (docs/main-sessions.md, "The
 * boundary"): one list of places that the app's own file tools, the
 * backends' reads and the system's sandbox (`boundary.ts`) all follow. The
 * deepest place holding a path decides it, and a path no place holds may be
 * read and never written.
 */
export type PlaceAccess = "none" | "read" | "write";
export type Place = { path: string; access: PlaceAccess };

/**
 * What a home folder keeps that signs a program in, or that says what a
 * person did: sign-ins, keys, shell setups, histories and browser profiles.
 * A main session's programs get a home folder of their own, so none of them
 * needs these.
 */
const PRIVATE_IN_HOME = [
  ".1password",
  ".Xauthority",
  ".ICEauthority",
  ".android/adbkey",
  ".aws",
  ".azure",
  ".bash_history",
  ".bash_login",
  ".bash_profile",
  ".bashrc",
  ".boto",
  ".bundle/config",
  ".cargo/credentials",
  ".cargo/credentials.toml",
  ".claude",
  ".claude.json",
  ".codex",
  ".composer/auth.json",
  ".config",
  ".cursor",
  ".docker",
  ".env",
  ".envrc",
  ".expo",
  ".fly",
  ".gem/credentials",
  ".gemini",
  ".git-credentials",
  ".gitconfig",
  ".gnupg",
  ".gradle/gradle.properties",
  ".kube",
  ".local/share/keyrings",
  ".local/share/kwalletd",
  ".m2/settings.xml",
  ".m2/settings-security.xml",
  ".mozilla",
  ".my.cnf",
  ".netlify",
  ".netrc",
  ".node_repl_history",
  ".npmrc",
  ".oci",
  ".password-store",
  ".pgpass",
  ".pi",
  ".profile",
  ".psql_history",
  ".pypirc",
  ".python_history",
  ".railway",
  ".s3cfg",
  ".ssh",
  ".subversion",
  ".terraform.d",
  ".terraformrc",
  ".thunderbird",
  ".vault-token",
  ".vercel",
  ".wrangler",
  ".yarnrc",
  ".yarnrc.yml",
  ".zlogin",
  ".zprofile",
  ".zsh_history",
  ".zshenv",
  ".zshrc",
  "AppData",
  // i18n-exempt: a folder's name on macOS
  "Library",
  "_netrc",
] as const;

/** A link followed this many times leads nowhere, as the system itself says. */
const LINKS_MAX = 40;

/** macOS reaches every folder of its data volume by a second name. */
const MAC_DATA_VOLUME = "/System/Volumes/Data";

function plainName(path: string): string {
  return hostPlatform() === "darwin" && path.startsWith(`${MAC_DATA_VOLUME}/`)
    ? path.slice(MAC_DATA_VOLUME.length)
    : path;
}

/**
 * The one real path a write or read of `path` would land on, links followed,
 * a link to nothing included: a file made through such a link is made where
 * it points. What does not exist yet keeps its name under its real folder.
 */
export async function landsOn(path: string, links = 0): Promise<string> {
  const real = await realpath(path).catch(() => undefined);
  if (real !== undefined) return plainName(real);
  const up = dirname(path);
  if (up === path) return path;
  const folder = await landsOn(up, links);
  const here = join(folder, basename(path));
  const to = links < LINKS_MAX ? await readlink(here).catch(() => undefined) : undefined;
  return to === undefined ? here : landsOn(resolve(folder, to), links + 1);
}

/** Whether `path` is `root` or inside it, compared as this computer's disk compares names. */
function within(path: string, root: string): boolean {
  const platform = hostPlatform();
  const loose = platform === "darwin" || platform === "win32";
  const [one, other] = loose ? [path.toLowerCase(), root.toLowerCase()] : [path, root];
  return one === other || one.startsWith(other.endsWith(sep) ? other : `${other}${sep}`);
}

const depthOf = (path: string): number => path.split(sep).filter(Boolean).length;

const stands = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/**
 * A session's places, each by its real path, shallowest first, so a list
 * read in order ends on the deepest one. Two at the same path keep the
 * narrower access.
 */
export async function settledPlaces(places: readonly Place[]): Promise<Place[]> {
  const order: Record<PlaceAccess, number> = { read: 0, write: 1, none: 2 };
  const byPath = new Map<string, Place>();
  for (const place of places) {
    const path = await landsOn(place.path);
    const known = byPath.get(path);
    if (!known || order[place.access] > order[known.access])
      byPath.set(path, { path, access: place.access });
  }
  return [...byPath.values()].sort((a, b) => depthOf(a.path) - depthOf(b.path));
}

export type SessionPlaces = {
  /** The session's own folder: the host writes it and the session only reads it. */
  own: string;
  /** Its scratch copies and its temporary folder: the only places it writes. */
  copies: string;
  temp: string;
  /** The project's repositories on this computer. */
  repositories: readonly string[];
  /** App data it may read: the captain's attachments in this conversation. */
  readable?: readonly string[];
  userData: string;
  home?: string;
  /** The search path its programs run with, whose folders stay readable wherever they are. */
  searchPath?: string;
};

/** Everything `SessionPlaces` allows and closes, as the list each reader follows. */
export async function placesOf(input: SessionPlaces): Promise<Place[]> {
  const home = input.home ?? homedir();
  const app = protectedPlaces({ userData: input.userData, home }).map((place) =>
    typeof place === "string" ? place : place.root,
  );
  const personal = PRIVATE_IN_HOME.map((name) => join(home, name));
  const closed = [...app, ...personal].map((path): Place => ({ path, access: "none" }));
  const programs = (input.searchPath ?? "").split(delimiter).flatMap((entry) => {
    if (!isAbsolute(entry) || app.some((root) => within(entry, root))) return [];
    const root = personal.find((each) => within(entry, each));
    if (root === undefined) return [];
    // A program's folder often reads its library beside it, but never the whole private folder.
    const beside = dirname(entry);
    const wide = basename(entry) === "bin" && beside !== root && within(beside, root);
    return [wide ? beside : entry];
  });
  return settledPlaces([
    ...closed,
    ...[...programs, ...input.repositories, ...(input.readable ?? []), input.own].map(
      (path): Place => ({ path, access: "read" }),
    ),
    { path: input.copies, access: "write" },
    { path: input.temp, access: "write" },
  ]);
}

/**
 * Whether a folder the session may write is a real folder of its own, not a
 * link that leads elsewhere: read at each open, before anything is granted.
 */
export async function isOwnFolder(path: string): Promise<boolean> {
  const facts = await lstat(path).catch(() => undefined);
  return facts?.isDirectory() === true;
}

/** The words every refusal ends on: what passes. */
// i18n-exempt: served to the main session's model
export const HAND_IT_OVER =
  "To change the project itself, hand the work to the first mate with hand_over.";

/** The app's own check of each path a main session names, in words that say what passes. */
export class Reach {
  constructor(
    private readonly places: readonly Place[],
    private readonly options: { cwd: string; home?: string; writable: readonly string[] },
  ) {}

  /** The refusal for reading `path`, or for searching everything under it. */
  async readRefusal(path: string, search = false): Promise<string | undefined> {
    const real = await this.real(path);
    if (this.accessOf(real) === "none")
      // i18n-exempt: served to the main session's model
      return `Refused: ${path} holds the app's own data or a person's sign-ins and settings, which a main session never reads. Read the project's folders or your own copies.`;
    if (!search) return undefined;
    for (const place of this.places) {
      if (place.access !== "none" || place.path === real || !within(place.path, real)) continue;
      if (await stands(place.path))
        // i18n-exempt: served to the main session's model
        return `Refused: a search of ${path} would read ${relative(real, place.path)}, which a main session never reads. Search the project's folders, your own copies or a narrower folder.`;
    }
    return undefined;
  }

  /** The refusal for writing `path`, or where the write lands. */
  async write(path: string): Promise<{ refused: string } | { real: string }> {
    if (!isAbsolute(this.expanded(path)))
      // i18n-exempt: served to the main session's model
      return { refused: `Refused: name ${path} by its full path.` };
    const real = await this.real(path);
    const root = this.places.some((place) => place.access === "write" && place.path === real);
    if (this.accessOf(real) === "write" && !root) return { real };
    return { refused: this.writeRefusal(path) };
  }

  writeRefusal(path: string): string {
    // i18n-exempt: served to the main session's model
    return `Refused: ${path} is outside your own folders, and the app lets a main session write only in ${this.options.writable.join(" and ")}. To try a change, call scratch_copy and change the copy. ${HAND_IT_OVER}`;
  }

  private accessOf(real: string): PlaceAccess {
    let access: PlaceAccess = "read";
    for (const place of this.places) if (within(real, place.path)) access = place.access;
    return access;
  }

  private expanded(path: string): string {
    const home = this.options.home ?? homedir();
    if (path === "~") return home;
    return /^~[\\/]/.test(path) ? join(home, path.slice(2)) : path;
  }

  private real(path: string): Promise<string> {
    return landsOn(resolve(this.options.cwd, this.expanded(path)));
  }
}

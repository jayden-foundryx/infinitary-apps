import { access, readdir, readFile, stat } from "node:fs/promises";
import {
  createGrepToolDefinition,
  createLsToolDefinition,
  createReadToolDefinition,
  detectSupportedImageMimeTypeFromFile,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { outsideWorkingCopy } from "../session/fencedReads";

/** The refusal for one read, or for a search of everything under a path (`search`). */
type ReadRule = (
  path: string,
  search?: boolean,
) => string | undefined | Promise<string | undefined>;

/**
 * A fenced session's whole file reach (`SessionSpec.fenced`): Pi's read and
 * ls, each checking every path it opens against the working copy, and grep,
 * which checks its search root and leaves the files beneath it to ripgrep,
 * which follows no links out of it.
 * Pi's find is left out: it runs its own search program on the path it is
 * given, with nothing of ours asked first.
 */
export function fencedPiReadTools(cwd: string): ToolDefinition[] {
  return checkedPiReadTools(cwd, (path) => outsideWorkingCopy(cwd, path));
}

/**
 * Those reads under any rule: a confined session's (`SessionSpec.confined`)
 * asks its own, which also refuses a search over a closed folder.
 */
export function checkedPiReadTools(cwd: string, rule: ReadRule): ToolDefinition[] {
  const fence = async (path: string, search?: boolean): Promise<void> => {
    const refused = await rule(path, search);
    if (refused) throw new Error(refused);
  };
  // Pi's operations replace its defaults whole, so without detectImageMimeType
  // every file, a picture included, is read as UTF-8 text.
  const read = createReadToolDefinition(cwd, {
    operations: {
      readFile: async (path) => {
        await fence(path);
        return readFile(path);
      },
      access: async (path) => {
        await fence(path);
        await access(path);
      },
      detectImageMimeType: async (path) => {
        await fence(path);
        return detectSupportedImageMimeTypeFromFile(path);
      },
    },
  });
  // A thrown isDirectory reads as "Path not found", so the refusal is
  // never shown; the search simply does not run.
  const grep = createGrepToolDefinition(cwd, {
    operations: {
      isDirectory: async (path) => {
        await fence(path, true);
        return (await stat(path)).isDirectory();
      },
      readFile: async (path) => {
        await fence(path);
        return readFile(path, "utf8");
      },
    },
  });
  const ls = createLsToolDefinition(cwd, {
    operations: {
      exists: async (path) => {
        await fence(path);
        return stat(path).then(
          () => true,
          () => false,
        );
      },
      stat: async (path) => {
        await fence(path);
        return stat(path);
      },
      readdir: async (path) => {
        await fence(path);
        return readdir(path);
      },
    },
  });
  return [read, grep, ls] as ToolDefinition[];
}

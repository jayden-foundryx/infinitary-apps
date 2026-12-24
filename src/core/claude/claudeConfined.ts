import { isAbsolute, join, resolve, sep } from "node:path";
import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import type { ConfinedReads } from "../session/session";
import { CLAUDE_SEAT_TOOL_PREFIX } from "../storage/sessionReader";
import { CLAUDE_FENCED_TOOLS } from "./claudeFence";
import { encodeClaudeProjectDir } from "./claudeTranscript";

/**
 * The client's own tools a confined session keeps (`SessionSpec.confined`):
 * its reads, each asked of the session's rule first, and the web.
 */
// i18n-exempt: the client's own tool names
export const CLAUDE_CONFINED_TOOLS = [...CLAUDE_FENCED_TOOLS, "WebFetch", "WebSearch"] as const;

const KEPT: ReadonlySet<string> = new Set([...CLAUDE_CONFINED_TOOLS, "ToolSearch"]);

function words(input: unknown, key: string): string | undefined {
  const value =
    typeof input === "object" && input !== null
      ? (input as Record<string, unknown>)[key]
      : undefined;
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** The folder a glob starts from: what stands before its first wildcard. */
function globRoot(pattern: string): string {
  const parts = pattern.split(/[\\/]/);
  const at = parts.findIndex((part) => /[*?[\]{}]/.test(part));
  return (at < 0 ? parts : parts.slice(0, at)).join(sep) || (isAbsolute(pattern) ? sep : ".");
}

/** The refusal for one call of a confined session's client, or undefined when it may run. */
export async function claudeConfinedRefusal(
  reads: ConfinedReads,
  client: { cwd: string; configDir?: string },
  tool: string,
  input: unknown,
): Promise<string | undefined> {
  if (tool.startsWith(CLAUDE_SEAT_TOOL_PREFIX)) return undefined;
  if (!KEPT.has(tool))
    // i18n-exempt: served to the session's model
    return `Refused: ${tool} is not a tool of this session. Use the app's own bash, write and edit tools, which work in your own folders.`;
  if (tool === "Read") {
    const path = words(input, "file_path");
    if (path === undefined) return undefined;
    // The client keeps a long tool answer beside this conversation and has the model read it there.
    const kept =
      client.configDir && join(client.configDir, "projects", encodeClaudeProjectDir(client.cwd));
    if (kept && resolve(client.cwd, path).startsWith(`${kept}${sep}`)) return undefined;
    return reads.readRefusal(path);
  }
  if (tool !== "Grep" && tool !== "Glob") return undefined;
  const root = words(input, "path") ?? client.cwd;
  const refused = await reads.readRefusal(root, true);
  if (refused) return refused;
  const pattern = words(input, tool === "Glob" ? "pattern" : "glob");
  if (pattern === undefined) return undefined;
  const from = globRoot(pattern);
  const start = isAbsolute(from) || from.startsWith("~") ? from : join(root, from);
  // A `..` after a wildcard climbs from a folder nobody can name beforehand.
  if (pattern.split(/[\\/]/).lastIndexOf("..") >= from.split(sep).length)
    // i18n-exempt: served to the session's model
    return `Refused: the pattern ${pattern} climbs out of what it matched. Name the folder in path instead.`;
  return reads.readRefusal(start, true);
}

/** That refusal as the client asks it, before every call in every mode. */
export function claudeConfinedHook(
  reads: ConfinedReads,
  client: { cwd: string; configDir?: string },
): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    const refused = await claudeConfinedRefusal(
      reads,
      client,
      input.tool_name,
      input.tool_input,
    ).catch(
      // The client runs a call whose hook failed, so a check that could not be made refuses.
      // i18n-exempt: served to the session's model
      (caught: unknown) => `Refused: the path could not be checked (${String(caught)}).`,
    );
    return refused
      ? {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: refused,
          },
        }
      : {};
  };
}

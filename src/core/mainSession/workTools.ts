import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { GateRuntime, GateVerdict } from "@shared/actionGate";
import type { CrewApproval } from "@shared/approvalMode";
import { Type } from "typebox";
import type { JobManager } from "../jobs/jobManager";
import { backgroundJobReceipt } from "../pi/bashWords";
import { gateAction } from "../policy/actionKinds";
import { type ActionGateAsk, gateCall } from "../policy/gateCall";
import { CONFINED_SHELL_TOOL } from "../session/session";
import { type BoundTool, boundTool } from "../session/tools";
import { type Boundary, runInside } from "./boundary";
import { HAND_IT_OVER, type Place, type Reach } from "./places";

/** What a main session's own hands run on: its places, the wall around them, and the captain's mode. */
export type WorkToolsHost = {
  owner: string;
  runtime: GateRuntime;
  /** Where its commands start: the folder of its scratch copies. */
  copies: string;
  places: readonly Place[];
  reach: Reach;
  boundary: Boundary;
  env: NodeJS.ProcessEnv;
  /** Where a long command's whole output is kept; the host writes it and the session reads it. */
  outputDir: string;
  jobs: Pick<JobManager, "run">;
  approval: () => CrewApproval;
  actionGate?: ActionGateAsk;
};

/** What the system says when the wall stopped something, in every program's own words for it. */
const STOPPED = /read-only file system|operation not permitted|permission denied/i;

// i18n-exempt: served to the main session's model
const WHY_STOPPED = `If that was a write outside your own folders, the app stopped it: a main session changes only its scratch copies and temporary folder. ${HAND_IT_OVER}`;

/**
 * A command the captain's approval mode stopped. A yes for one call is asked
 * on a crewmate's card, which this session has none of.
 */
function notApproved(verdict: Pick<GateVerdict, "key">): string {
  // i18n-exempt: served to the main session's model
  return `Refused: Crew actions is not Full access, so this command (${verdict.key}) needs an approval this conversation cannot ask for. Read files and use write and edit in your scratch copies without it, or hand the work to the first mate with hand_over. Do not try to get the same effect another way.`;
}

/** Writes standard input to the file named, making its folder; never through a link left in its place. */
const WRITE = 'mkdir -p -- "$(dirname -- "$1")" && cat > "$1"';

/**
 * The hands of a main session (docs/main-sessions.md, "The boundary"),
 * served the same to every backend in place of the backend's own shell and
 * file tools. Each refusal says what passes.
 */
// i18n-exempt: tool words served only to the main session's model
export function workTools(host: WorkToolsHost): BoundTool[] {
  const inside = async (script: string, path: string, input?: string): Promise<Buffer> => {
    if (!host.boundary.holds) throw new Error("no boundary");
    const wrap = await host.boundary.around(host.places, host.copies);
    const ran = await runInside(wrap("/bin/sh", ["-c", script, "sh", path]), {
      cwd: host.copies,
      env: host.env,
      ...(input === undefined ? {} : { input }),
    });
    if (ran.code === 0) return ran.output;
    const said = ran.output.toString("utf8").trim();
    throw new Error(
      STOPPED.test(said) ? host.reach.writeRefusal(path) : said || `${path} could not be used.`,
    );
  };
  // Without a wall no program of the session runs, so nothing can swap a link in after the check.
  const read = async (path: string): Promise<string> =>
    host.boundary.holds
      ? (await inside('cat -- "$1"', path)).toString("utf8")
      : readFile(path, "utf8");
  const write = async (path: string, content: string): Promise<void> => {
    if (host.boundary.holds) {
      await inside(WRITE, path, content);
      return;
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  };
  const writable = async (path: string): Promise<string> => {
    const answer = await host.reach.write(path);
    if ("refused" in answer) throw new Error(answer.refused);
    return answer.real;
  };
  return [
    boundTool({
      name: CONFINED_SHELL_TOOL,
      label: "Bash",
      description: [
        "Run a shell command in your scratch folder. It can read the project and write only in your scratch copies and temporary folder; it has no sign-in, so it cannot push, open pull requests or deploy. Keep temporary files in $TMPDIR, not /tmp.",
        "Finishes within 3 seconds: you get the output now. Longer: it continues as a background job and its result reaches you as a later message when it exits, so end your turn instead of waiting. Pass background true for known-long commands (builds, test suites, servers).",
      ].join(" "),
      parameters: Type.Object({
        command: Type.String({ description: "The command, run with bash -c" }),
        background: Type.Optional(
          Type.Boolean({ description: "Start as a background job immediately" }),
        ),
        description: Type.Optional(
          Type.String({ description: "What the command does, in one short line of plain words." }),
        ),
      }),
      run: async ({ command, background }, signal) => {
        // The boundary first: no mode and no yes puts a command past it.
        const { boundary } = host;
        if (!boundary.holds) throw new Error(boundary.why);
        const verdict = await gateCall(
          host.approval(),
          host.actionGate,
          gateAction(host.runtime, CONFINED_SHELL_TOOL, { command }, undefined),
          signal,
        );
        if (!verdict.run) throw new Error(notApproved(verdict));
        const wrap = await boundary.around(host.places, host.copies);
        const outcome = await host.jobs.run({
          ownerId: host.owner,
          command,
          cwd: host.copies,
          ...(background === undefined ? {} : { background }),
          confined: { env: host.env, wrap, outputDir: host.outputDir },
        });
        if (outcome.kind === "job")
          return { text: backgroundJobReceipt(outcome.jobId, outcome.tail) };
        const said = `exit ${outcome.exitCode ?? "by signal"}\n${outcome.output || "(no output)"}`;
        return {
          text:
            outcome.exitCode !== 0 && STOPPED.test(outcome.output)
              ? `${said}\n\n${WHY_STOPPED}`
              : said,
        };
      },
    }),
    boundTool({
      name: "write",
      label: "Write a file",
      description:
        "Write a whole file in one of your scratch copies or your temporary folder, making its folders as needed.",
      parameters: Type.Object({
        path: Type.String({ description: "The file's full path." }),
        content: Type.String(),
      }),
      run: async ({ path, content }) => {
        await write(await writable(path), content);
        return { text: `Wrote ${path}.` };
      },
    }),
    boundTool({
      name: "edit",
      label: "Edit a file",
      description:
        "Replace one exact piece of text in a file of your scratch copies or temporary folder. The old text must be there exactly once.",
      parameters: Type.Object({
        path: Type.String({ description: "The file's full path." }),
        old_text: Type.String({ minLength: 1 }),
        new_text: Type.String(),
      }),
      run: async ({ path, old_text, new_text }) => {
        const real = await writable(path);
        const before = await read(real);
        const at = before.indexOf(old_text);
        if (at < 0) throw new Error(`${path} does not hold that old text; read it and try again.`);
        if (before.indexOf(old_text, at + 1) >= 0)
          throw new Error(
            `${path} holds that old text more than once; give more of the text around it.`,
          );
        await write(real, before.slice(0, at) + new_text + before.slice(at + old_text.length));
        return { text: `Changed ${path}.` };
      },
    }),
  ];
}

import { createHash } from "node:crypto";
import type { CrewApproval } from "@shared/approvalMode";
import type { SummaryPoint } from "@shared/summaryPoint";
import { toolFingerprints, toolsFingerprint } from "../pi/piResources";
import type { ActionGateAsk } from "../policy/gateCall";
import {
  MAIN_SESSION_SUMMARY_INSTRUCTIONS,
  type MainSessionPlace,
  mainSessionPrompt,
} from "../prompts/mainSession";
import { summaryCompaction } from "../session/compaction";
import {
  type ConfinedReads,
  LOCAL_MACHINE_ID,
  type SessionBinding,
  type SessionResume,
  type SessionSpec,
} from "../session/session";
import type { BoundTool } from "../session/tools";

/** How a main session thinks: a discussion the captain waits on, deeper than the first mate's turns. */
export const MAIN_SESSION_THINKING = "high" as const;
/** One uninterrupted inference; twice the first mate's, for a deeper look. */
export const MAIN_SESSION_REQUEST_TIMEOUT_MS = 10 * 60_000;
/** One whole turn, which may read widely and build a sketch. */
export const MAIN_SESSION_TURN_TIMEOUT_MS = 60 * 60_000;
/** Model round trips in one turn: far past a long look through a project, short of a loop. */
export const MAIN_SESSION_MAX_MODEL_TURNS = 200;
export const MAIN_SESSION_RETRIES = 2;

/** The revision of the main session's contract its record is stamped with. */
export const MAIN_SESSION_CONTRACT_VERSION = "4";

/**
 * The main session's role on the one session contract
 * (docs/architecture.md section 2): beside the first mate's seat and the
 * crewmate's session, a rolling conversation confined to the backend's
 * reads (`reads`), whose shell and file tools are the app's own, in a folder
 * the host writes and the session does not. Its reply is its closing prose,
 * so it has no output cap of its own.
 */
export function mainSessionSpec(input: {
  owner: string;
  place: MainSessionPlace;
  binding: SessionBinding;
  model: { provider: string; id: string };
  tools: readonly BoundTool[];
  reads: ConfinedReads;
  recordDir: string;
  /** The session's own folder, where the backend's program starts: only the host writes it. */
  ownDir: string;
  /** That program's own temporary folder, which the session's commands cannot write. */
  clientDir: string;
  resume?: SessionResume;
  approval: () => CrewApproval;
  /** Asked for the backend's own calls; the app's shell asks it itself. */
  actionGate: ActionGateAsk;
  summaryPoint: () => SummaryPoint;
}): SessionSpec {
  const base = mainSessionPrompt(input.place);
  return {
    machine: LOCAL_MACHINE_ID,
    owner: input.owner,
    cwd: input.ownDir,
    scratch: input.clientDir,
    binding: input.binding,
    model: input.model,
    thinking: { level: MAIN_SESSION_THINKING },
    instructions: { base },
    builtins: "coding",
    confined: input.reads,
    approval: input.approval,
    actionGate: input.actionGate,
    tools: input.tools,
    shape: {
      turns: "rolling",
      record: {
        dir: input.recordDir,
        ...(input.resume ? { resume: input.resume } : {}),
        stamp: {
          version: MAIN_SESSION_CONTRACT_VERSION,
          promptSha: createHash("sha256").update(base).digest("hex"),
          toolsSha: toolsFingerprint(input.tools),
          tools: toolFingerprints(input.tools),
        },
      },
    },
    bounds: {
      watched: {
        requestTimeoutMs: MAIN_SESSION_REQUEST_TIMEOUT_MS,
        turnTimeoutMs: MAIN_SESSION_TURN_TIMEOUT_MS,
      },
      request: { maxModelTurns: MAIN_SESSION_MAX_MODEL_TURNS, retries: MAIN_SESSION_RETRIES },
    },
    compaction: () => summaryCompaction(input.summaryPoint()),
    summaryInstructions: MAIN_SESSION_SUMMARY_INSTRUCTIONS,
    needs: { steer: "native" },
  };
}

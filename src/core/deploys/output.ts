/**
 * A deploy's output as its crewmate reads it (docs/deploys.md, "What the
 * crewmate reads"): the secrets the deploy knows are taken out, control
 * sequences are dropped, and only the newest part is kept. It takes out known
 * values in the forms listed in `formsOf`; a program that changes a value in
 * any other way still prints it, so this lowers a leak and rules none out.
 */

/** What stands where a secret was. */
export const HIDDEN = "[hidden]";

/** How much of a deploy's output is kept, in characters. */
export const OUTPUT_KEPT_CHARS = 200_000;

/** A shorter value would match ordinary text, so its deploy shows no output at all. */
const SHORTEST_VALUE = 6;
/** A longer value is also taken out line by line, as a private key is printed. */
const SHORTEST_LINE = 16;

/** Terminal sequences, such as a colour or a window title (written with escapes, so no source line holds one). */
const SEQUENCE = String.raw`\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\^_])`;
/** What a value is often broken by: whitespace, such as base64's line ends, and terminal sequences. */
const BETWEEN = new RegExp(String.raw`${SEQUENCE}|[\s\u0000-\u001f\u007f]`, "y");
const SEQUENCES = new RegExp(SEQUENCE, "g");
/** Whether text opens with a finished terminal sequence. */
const FINISHED = new RegExp(`^${SEQUENCE}`);
/** Every control character but a tab and a line end, and every invisible one. */
const CONTROLS = /[^\P{Cc}\t\n]|\p{Cf}/gu;

const solid = (text: string) => text.replace(/\s+/g, "");

/** Base64 of `value` wherever it falls in a longer encoded text, less the characters its neighbours change. */
function base64Forms(value: Buffer): string[] {
  const forms: string[] = [];
  for (let before = 0; before < 3; before += 1) {
    const encoded = Buffer.concat([Buffer.alloc(before), value])
      .toString("base64")
      .replace(/=+$/, "");
    const from = Math.ceil((before * 8) / 6);
    const bits = (before + value.length) * 8;
    forms.push(encoded.slice(from, Math.floor(bits / 6)));
  }
  return forms;
}

/** Every form of one value taken out of output, without the whitespace inside it. */
function formsOf(value: Buffer): string[] {
  const text = value.toString("utf8").trim();
  const raw = [value, Buffer.from(text)];
  const encoded = raw.flatMap((bytes) => {
    const base64 = base64Forms(bytes);
    const hex = bytes.toString("hex");
    return [
      ...base64,
      ...base64.map((form) => form.replaceAll("+", "-").replaceAll("/", "_")),
      hex,
      hex.toUpperCase(),
    ];
  });
  const lines = text
    .split(/\r?\n/)
    .map(solid)
    .filter((one) => one.length >= SHORTEST_LINE);
  return [
    solid(text),
    solid(JSON.stringify(text).slice(1, -1)),
    solid(encodeURIComponent(text)),
    ...lines,
    ...encoded,
  ].filter((form) => form.length >= SHORTEST_VALUE);
}

/** Text without what may break a value, and where each kept character was. */
function squeezed(text: string): { text: string; at: number[] } {
  const at: number[] = [];
  let kept = "";
  let index = 0;
  while (index < text.length) {
    BETWEEN.lastIndex = index;
    const skipped = BETWEEN.exec(text);
    if (skipped) {
      index += skipped[0].length;
      continue;
    }
    kept += text[index];
    at.push(index);
    index += 1;
  }
  return { text: kept, at };
}

/** One deploy's output: raw text goes in, and only `read` answers it. */
export class DeployOutput {
  private readonly forms: string[];
  private readonly longest: number;
  /** A value too short to take out safely: nothing printed is shown. */
  private readonly withheld: boolean;
  /**
   * Raw text that may still be the start of a value, for each stream: a value
   * printed on one stream stays whole while the other prints between its parts.
   */
  private readonly pending = new Map<string, string>();
  private shown = "";
  private dropped = 0;

  /** `earlier`: the same deploy's output before its connection opened again, which reading goes on from. */
  constructor(values: readonly Buffer[], earlier?: DeployOutput) {
    if (earlier) {
      this.shown = earlier.shown;
      this.dropped = earlier.dropped;
    }
    const solids = values.map((value) => solid(value.toString("utf8")));
    this.withheld = solids.some((value) => value.length > 0 && value.length < SHORTEST_VALUE);
    this.forms = [...new Set(values.flatMap(formsOf))].sort((a, b) => b.length - a.length);
    this.longest = this.forms[0]?.length ?? 0;
  }

  /** The app's own line, such as which command starts. */
  say(line: string): void {
    this.flush();
    this.keep(`${line}\n`);
  }

  push(stream: "out" | "err", text: string): void {
    if (this.withheld) return;
    this.pending.set(stream, (this.pending.get(stream) ?? "") + text);
    this.release(stream, false);
  }

  /** A command ended: what was held back can no longer grow into a value. */
  flush(): void {
    for (const stream of [...this.pending.keys()]) this.release(stream, true);
  }

  /** The output from a position on, and the position after it. */
  read(from = 0): { text: string; next: number; missed: number } {
    const end = this.dropped + this.shown.length;
    const start = Math.min(Math.max(from, this.dropped), end);
    return {
      text: this.shown.slice(start - this.dropped),
      next: end,
      missed: Math.max(0, Math.min(this.dropped, end) - from),
    };
  }

  private release(stream: string, all: boolean): void {
    const pending = this.pending.get(stream);
    if (!pending) return;
    const { text, at } = squeezed(pending);
    // Every value that starts before this point is whole in what is held.
    let safe = all ? text.length : Math.max(0, text.length - this.longest + 1);
    const found: [number, number][] = [];
    for (const form of this.forms)
      for (let from = text.indexOf(form); from >= 0; from = text.indexOf(form, from + 1))
        found.push([from, from + form.length]);
    found.sort((a, b) => a[0] - b[0]);
    const spans: [number, number][] = [];
    for (const [from, to] of found) {
      if (from >= safe) break;
      const last = spans.at(-1);
      if (last && from < last[1]) last[1] = Math.max(last[1], to);
      else spans.push([from, to]);
      safe = Math.max(safe, to);
    }
    const cut = all || safe >= text.length ? pending.length : (at[safe] ?? pending.length);
    // An unfinished terminal sequence stays held, so its rest is dropped with it.
    const begun = all ? -1 : pending.lastIndexOf("\x1b", cut);
    const until =
      begun >= 0 && cut - begun < 64 && !FINISHED.test(pending.slice(begun, cut)) ? begun : cut;
    if (until <= 0) return;
    let out = "";
    let done = 0;
    for (const [from, to] of spans) {
      const begin = at[from] ?? 0;
      if (begin >= until) break;
      out += pending.slice(done, begin) + HIDDEN;
      done = (at[to - 1] ?? pending.length - 1) + 1;
    }
    const end = Math.max(until, done);
    out += pending.slice(done, end);
    this.pending.set(stream, pending.slice(end));
    this.keep(out.replace(SEQUENCES, "").replace(CONTROLS, ""));
  }

  private keep(text: string): void {
    this.shown += text;
    const over = this.shown.length - OUTPUT_KEPT_CHARS;
    if (over > 0) {
      this.shown = this.shown.slice(over);
      this.dropped += over;
    }
  }
}

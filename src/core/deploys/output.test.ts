import { describe, expect, it } from "vitest";
import { DeployOutput, HIDDEN, OUTPUT_KEPT_CHARS } from "./output";

const SECRET = "tide+Harbour/91!lantern";
const bytes = (text: string) => Buffer.from(text);

/** Printed in pieces of one size, so a value crosses every kind of edge between reads. */
function printed(text: string, size = text.length, secret = SECRET): string {
  const output = new DeployOutput([bytes(secret)]);
  for (let at = 0; at < text.length; at += size) output.push("out", text.slice(at, at + size));
  output.flush();
  return output.read().text;
}

describe("a deploy's output", () => {
  it("keeps ordinary text as it was printed", () => {
    expect(printed("step 1 done\n\tstep 2 done\n", 3)).toBe("step 1 done\n\tstep 2 done\n");
  });

  it.each([1, 2, 5, 17, 400])("hides a value however it is cut into pieces of %i", (size) => {
    expect(printed(`before ${SECRET} after`, size)).toBe(`before ${HIDDEN} after`);
  });

  it.each([
    ["base64", bytes(SECRET).toString("base64")],
    ["base64url", bytes(SECRET).toString("base64url")],
    ["hex", bytes(SECRET).toString("hex")],
    ["capital hex", bytes(SECRET).toString("hex").toUpperCase()],
    ["a web address", encodeURIComponent(SECRET)],
    [
      "base64 broken into lines",
      bytes(SECRET)
        .toString("base64")
        .replace(/(.{7})/g, "$1\n"),
    ],
    ["colours between its letters", SECRET.replace(/(.{4})/g, "$1\x1b[31m")],
    ["spaces between its letters", SECRET.split("").join(" ")],
  ])("hides a value printed as %s", (_, form) => {
    for (const size of [1, 6, form.length]) {
      const shown = printed(`x ${form} y`, size);
      expect(shown).toContain(HIDDEN);
      expect(shown.replace(HIDDEN, "").length).toBeLessThan(8);
    }
  });

  it.each([0, 1, 2, 3, 4])("hides a value inside a longer base64 text, %i bytes in", (before) => {
    const text = Buffer.from(`${"a".repeat(before)}${SECRET} tail`).toString("base64");
    const shown = printed(text, 5);
    expect(shown).toContain(HIDDEN);
    // Only characters that also carry a neighbour's bits may stay at each edge.
    const inner = bytes(SECRET).toString("base64").slice(4, 12);
    expect(shown).not.toContain(inner);
  });

  it("hides each line of a key printed alone", () => {
    const line = "b3BlbnNzaC1rZXktdjEAAAAABG5vbmU";
    const key = `-----BEGIN KEY-----\n${line}\n-----END KEY-----\n`;
    expect(printed(`grep: ${line}\n`, 4, key)).toBe(`grep: ${HIDDEN}\n`);
    expect(printed(key, 9, key)).not.toContain(line);
  });

  it("keeps a value whole on one stream while the other prints between its parts", () => {
    const output = new DeployOutput([bytes(SECRET)]);
    output.push("out", SECRET.slice(0, 9));
    output.push("err", "warning\n");
    output.push("out", SECRET.slice(9));
    output.flush();
    expect(output.read().text).not.toContain(SECRET.slice(0, 9));
    expect(output.read().text).toContain("warning");
  });

  it("never answers the start of a value while its rest may still come", () => {
    const output = new DeployOutput([bytes(SECRET)]);
    output.push("out", `ready ${SECRET.slice(0, 12)}`);
    expect(output.read().text).not.toContain(SECRET.slice(0, 4));
  });

  it("shows nothing printed when a value is too short to take out", () => {
    expect(printed("the pin is 1234\n", 3, "1234")).toBe("");
  });

  it("drops terminal sequences and characters that hide or reorder text", () => {
    expect(printed("\x1b]0;title\x07a\x1b[2Jb\u202ec\x07\n", 2)).toBe("abc\n");
  });

  it("keeps the newest part, and says how much a reader missed", () => {
    const output = new DeployOutput([]);
    output.push("out", "x".repeat(OUTPUT_KEPT_CHARS));
    output.push("out", "newest");
    const read = output.read();
    expect(read.text).toHaveLength(OUTPUT_KEPT_CHARS);
    expect(read.text.endsWith("newest")).toBe(true);
    expect(read.missed).toBe(6);
    expect(output.read(read.next)).toEqual({ text: "", next: read.next, missed: 0 });
  });

  it("goes on from the same deploy's earlier output", () => {
    const first = new DeployOutput([]);
    first.say("one");
    const second = new DeployOutput([], first);
    second.say("two");
    expect(second.read().text).toBe("one\ntwo\n");
  });
});

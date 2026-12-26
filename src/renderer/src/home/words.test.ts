import { describe, expect, it } from "vitest";
import { shortPath } from "./SessionDialog";
import { shortTokens } from "./SessionTokens";

describe("the home's short words", () => {
  it("say tokens in at most one decimal, and never as 1000 of a smaller unit", () => {
    expect(
      [0, 850, 1_499, 299_600, 999_499, 999_500, 1_240_000, 2_000_000].map(shortTokens),
    ).toEqual(["0", "850", "1k", "300k", "999k", "1M", "1.2M", "2M"]);
    expect(shortTokens(999_500_000)).toBe("1B");
  });

  it("say a home folder as ~ and leave every other path whole", () => {
    expect(shortPath("/Users/sam/Projects/shop")).toBe("~/Projects/shop");
    expect(shortPath("/home/sam/shop")).toBe("~/shop");
    expect(shortPath("C:\\Users\\sam\\shop")).toBe("~\\shop");
    expect(shortPath("/Users/sam")).toBe("/Users/sam");
    expect(shortPath("/srv/home/sam/shop")).toBe("/srv/home/sam/shop");
  });
});

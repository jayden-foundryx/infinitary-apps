import type { QuotaProviderView, QuotaSnapshotView } from "@shared/quota";
import { describe, expect, it } from "vitest";
import { providersLeft } from "./usageLeft";

/**
 * Intent: "a very compact one with a single line" of what is left. Failure:
 * a provider reads fuller than its best account's tightest window, or a
 * number stands where nothing was read.
 */
const row = (provider: string, accountId: string, left: (number | undefined)[]) =>
  ({
    provider,
    label: provider,
    accountId,
    status: "ok",
    stale: false,
    windows: left.map((percentRemaining, at) => ({
      id: `w${at}`,
      label: `w${at}`,
      ...(percentRemaining === undefined ? {} : { percentRemaining }),
    })),
  }) as QuotaProviderView;
const read = (...providers: QuotaProviderView[]) =>
  providersLeft({ generatedAt: "", fetchedAt: 0, providers } as QuotaSnapshotView);

describe("the usage line's providers", () => {
  it("are each said once, by the account with the most left and that account's tightest window", () => {
    const [claude, ...rest] = read(row("claude", "a", [81, 62]), row("claude", "b", [40, 90]));
    expect(rest).toEqual([]);
    expect(claude).toMatchObject({ provider: "claude", left: 62 });
    expect(claude?.accounts.map((account) => account.left)).toEqual([62, 40]);
  });

  it("stand lowest first, and one nothing was read of comes last with no number", () => {
    const left = read(row("a", "1", [undefined]), row("b", "2", [70]), row("c", "3", [18, 44]));
    expect(left.map((provider) => [provider.provider, provider.left])).toEqual([
      ["c", 18],
      ["b", 70],
      ["a", undefined],
    ]);
    expect(providersLeft(null)).toEqual([]);
  });
});

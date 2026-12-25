import type { QuotaProviderView, QuotaSnapshotView, QuotaWindowView } from "@shared/quota";

/**
 * What the sidebar's one line says of the captain's usage (docs/quota.md,
 * "The home's usage line"): each provider once, by the account of it with
 * the most left, an account by its tightest window. A number is only ever a
 * reading; what could not be read has none.
 */
export type AccountLeft = {
  key: string;
  name: string;
  /** Percent left of its tightest window; absent when none was read. */
  left?: number;
  stale: boolean;
  windows: readonly QuotaWindowView[];
  /** Why there is no window, in the reading's own words. */
  detail?: string;
};

export type ProviderLeft = {
  provider: string;
  label: string;
  left?: number;
  stale: boolean;
  accounts: readonly AccountLeft[];
};

function accountLeft(row: QuotaProviderView): AccountLeft {
  const read = row.windows.flatMap((window) =>
    typeof window.percentRemaining === "number" ? [window.percentRemaining] : [],
  );
  const name = row.accountLabel ?? row.account ?? row.label;
  return {
    key: `${row.provider}:${row.accountId ?? name}`,
    name,
    stale: row.stale,
    windows: row.windows,
    ...(read.length > 0 ? { left: Math.min(...read) } : {}),
    ...(row.detail ? { detail: row.detail } : {}),
  };
}

/** Every provider, the one with the least left first and those not read last. */
export function providersLeft(snapshot: QuotaSnapshotView | null): readonly ProviderLeft[] {
  const rows = new Map<string, QuotaProviderView[]>();
  for (const row of snapshot?.providers ?? [])
    rows.set(row.provider, [...(rows.get(row.provider) ?? []), row]);
  const least = (provider: ProviderLeft) => provider.left ?? Number.POSITIVE_INFINITY;
  return [...rows]
    .map(([provider, own]): ProviderLeft => {
      const accounts = own.map(accountLeft);
      const best = accounts.reduce<AccountLeft | undefined>(
        (most, account) =>
          account.left !== undefined && account.left > (most?.left ?? -1) ? account : most,
        undefined,
      );
      return {
        provider,
        label: own[0]?.label ?? provider,
        stale: best?.stale ?? false,
        accounts,
        ...(best?.left !== undefined ? { left: best.left } : {}),
      };
    })
    .sort((a, b) => (least(a) === least(b) ? 0 : least(a) - least(b)));
}

/** How many providers the line has room for. */
export const LINE_PROVIDERS = 2;

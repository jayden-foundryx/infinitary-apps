import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { QuotaSnapshotView } from "@shared/quota";
import { formatResetText } from "@shared/quota";
import { useEffect, useId, useState } from "react";
import { useShellStore } from "../app/store";
import { QuotaMicroMeter } from "../design/quota/QuotaMicroMeter";
import { type QuotaMicroMeterLook, quotaMicroMeterLook } from "../design/quota/quotaMeterLook";
import { settingsPlaceState } from "../plugins/point/settingsPlace";
import { LINE_PROVIDERS, type ProviderLeft, providersLeft } from "./usageLeft";

/** The bar takes the figure's own warning, so the two never disagree. */
const BAR: Record<QuotaMicroMeterLook["figure"], string> = {
  "fg-1": "accent",
  "fg-3": "idle",
  warn: "warn",
  danger: "danger",
};

function ProviderMeter({ provider }: { provider: ProviderLeft }) {
  const look = quotaMicroMeterLook({ percentRemaining: provider.left, stale: provider.stale });
  return (
    <span className="home-left" data-home-left={provider.provider} data-tone={look.figure}>
      <span className="home-left-name">{provider.label}</span>
      <span className="home-left-bar">
        <span style={{ width: `${look.fill}%`, background: `var(--${BAR[look.figure]})` }} />
      </span>
      <span
        className="home-left-figure"
        style={{ color: `var(--${look.figure === "fg-1" ? "fg-2" : look.figure})` }}
      >
        {look.text}
      </span>
    </span>
  );
}

/** One provider in words: what is left, and that it runs low where the line shows it by color. */
function spoken(provider: ProviderLeft): string {
  const { text, figure } = quotaMicroMeterLook({
    percentRemaining: provider.left,
    stale: provider.stale,
  });
  if (provider.left === undefined) return m.mainSessionLeftUnread({ provider: provider.label });
  const said = { provider: provider.label, percent: text };
  return figure === "warn" || figure === "danger"
    ? m.mainSessionLeftLow(said)
    : m.mainSessionLeftProvider(said);
}

function Details({ id, providers }: { id: string; providers: readonly ProviderLeft[] }) {
  const now = Date.now();
  return (
    <div id={id} role="tooltip" className="home-left-details" data-home-left-details="">
      {providers.map((provider) => (
        <section key={provider.provider}>
          <h3>{provider.label}</h3>
          {provider.accounts.map((account) => (
            <div key={account.key} className="home-left-account">
              <p>{account.name}</p>
              {account.windows.length === 0 ? (
                <p className="home-left-none">
                  {account.detail ?? m.mainSessionLeftUnread({ provider: provider.label })}
                </p>
              ) : (
                account.windows.map((window) => {
                  const reset =
                    window.resetText ??
                    (window.resetsAtMs === undefined
                      ? undefined
                      : formatResetText(window.resetsAtMs, now));
                  return (
                    <div key={window.id} className="home-left-window">
                      <QuotaMicroMeter
                        label={window.label}
                        stale={account.stale}
                        {...(window.percentRemaining === undefined
                          ? {}
                          : { percentRemaining: window.percentRemaining })}
                        {...(window.pace ? { pace: window.pace } : {})}
                      />
                      {reset && <span>{reset}</span>}
                    </div>
                  );
                })
              )}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/**
 * What is left of the captain's usage, on one line at the sidebar's foot
 * (docs/quota.md, "The home's usage line"). The pointer's rest or the
 * keyboard's focus shows every account and window; a press opens Settings on
 * Usage.
 */
export function UsageLine() {
  const [snapshot, setSnapshot] = useState<QuotaSnapshotView | null>(null);
  const [open, setOpen] = useState(false);
  const details = useId();
  useEffect(() => {
    let live = true;
    let pushed = false;
    const stop = window.infinitary.quota.onSnapshot((next) => {
      pushed = true;
      setSnapshot(next);
    });
    window.infinitary.quota.snapshot().then(
      (read) => {
        if (live && !pushed) setSnapshot(read);
      },
      () => undefined,
    );
    return () => {
      live = false;
      stop();
    };
  }, []);
  const providers = providersLeft(snapshot);
  if (providers.length === 0) return null;
  const more = providers.length - LINE_PROVIDERS;
  return (
    <div className="home-usage">
      <button
        type="button"
        data-home-usage=""
        aria-label={`${m.mainSessionLeft()}: ${providers.map(spoken).join(", ")}. ${m.mainSessionLeftOpen()}`}
        aria-describedby={open ? details : undefined}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") setOpen(true);
        }}
        onPointerLeave={() => setOpen(false)}
        onFocus={(event) => setOpen(event.currentTarget.matches(":focus-visible"))}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !open) return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }}
        onClick={() => useShellStore.setState(settingsPlaceState({ section: "usage" }))}
      >
        {providers.slice(0, LINE_PROVIDERS).map((provider) => (
          <ProviderMeter key={provider.provider} provider={provider} />
        ))}
        {more > 0 && (
          <span className="home-left-more">
            {m.mainSessionLeftMore({ count: formatNumber(more) })}
          </span>
        )}
      </button>
      {open && <Details id={details} providers={providers} />}
    </div>
  );
}

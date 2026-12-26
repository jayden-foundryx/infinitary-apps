import { formatDate, formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { MainSessionSummary, MainSessionUsageDay } from "@shared/mainSession";
import { useEffect, useId, useRef, useState } from "react";
import { usePopoverPresence } from "../design/motion";

/** Tokens in the few characters a header and a bar have room for: 1.2M, 300k, 850. */
export function shortTokens(tokens: number): string {
  const scaled = (by: number, digits: number) => String(Number((tokens / by).toFixed(digits)));
  if (tokens >= 999_500_000) return `${scaled(1e9, 1)}B`;
  if (tokens >= 999_500) return `${scaled(1e6, 1)}M`;
  if (tokens >= 1e3) return `${scaled(1e3, 0)}k`;
  return formatNumber(Math.round(tokens));
}

/** How often a session's tokens are read again while its conversation is shown. */
const AGAIN_MS = 60_000;
/** The tallest bar, px. */
const BAR_MOST = 96;

const totalOf = (day: MainSessionUsageDay) => day.chat + day.crew;

/** A `YYYY-MM-DD` local day as a date in the captain's own zone. */
function dateOf(day: string): Date {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date);
}

function Bars({ days }: { days: readonly MainSessionUsageDay[] }) {
  const most = Math.max(...days.map(totalOf), 1);
  return (
    <ul className="home-days">
      {days.map((day, index) => {
        const total = totalOf(day);
        const today = index === days.length - 1;
        const height = (tokens: number) =>
          tokens > 0 ? Math.max(2, Math.round((tokens / most) * BAR_MOST)) : 0;
        const name = today
          ? m.mainSessionUsageToday()
          : formatDate(dateOf(day.day), { weekday: "short" });
        return (
          <li key={day.day} data-home-day={day.day} data-today={today ? "" : undefined}>
            <span className="home-said">
              {m.mainSessionUsageDay({
                day: name,
                chat: shortTokens(day.chat),
                crew: shortTokens(day.crew),
              })}
              {day.incomplete ? ` ${m.mainSessionUsageIncomplete()}` : ""}
            </span>
            <span className="home-day-total" aria-hidden="true">
              {total > 0 ? `${shortTokens(total)}${day.incomplete ? "+" : ""}` : "-"}
            </span>
            <span className="home-day-crew" style={{ height: height(day.crew) }} />
            <span className="home-day-chat" style={{ height: height(day.chat) }} />
            <span className="home-day-name" aria-hidden="true">
              {name}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A session's tokens (docs/usage.md, "A session's tokens"): today's in its
 * header, and the last seven local days on a press, its own chat under the
 * crew its handovers made. What was read back from a cache is said apart,
 * and the first mate's own share is in neither.
 */
export function SessionTokens({ session }: { session: MainSessionSummary }) {
  const [days, setDays] = useState<readonly MainSessionUsageDay[] | null>(null);
  const [unread, setUnread] = useState(false);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const drawn = usePopoverPresence(open, panel, trigger);
  const title = useId();
  // A turn that ended or a task that closed is when its tokens are booked.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each change of these is a reason to read again
  useEffect(() => {
    let live = true;
    const read = () =>
      window.infinitary.mainSessions.usage(session.id).then(
        (usage) => {
          if (!live) return;
          setDays(usage.days);
          setUnread(false);
        },
        () => {
          if (live) setUnread(true);
        },
      );
    void read();
    const again = window.setInterval(() => void read(), AGAIN_MS);
    return () => {
      live = false;
      window.clearInterval(again);
    };
  }, [session.id, session.state, session.running, open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    // A press in the board's own page only takes the window's focus.
    const away = () => setOpen(false);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("blur", away);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("blur", away);
    };
  }, [open]);
  const today = days?.at(-1);
  if (!days || !today)
    return unread ? (
      <span className="home-tokens-today" data-home-tokens-unread="">
        <span aria-hidden="true">{m.mainSessionToday({ tokens: "–" })}</span>
        <span className="home-said">{m.mainSessionUsageUnread()}</span>
      </span>
    ) : null;
  const words = m.mainSessionToday({
    tokens: `${shortTokens(totalOf(today))}${today.incomplete ? "+" : ""}`,
  });
  return (
    <div ref={root} className="home-tokens">
      <button
        ref={trigger}
        type="button"
        className="home-tokens-today"
        data-home-tokens=""
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((was) => !was)}
      >
        {words}
      </button>
      {drawn && (
        <div
          ref={panel}
          role="dialog"
          aria-labelledby={title}
          className="home-tokens-panel"
          data-home-tokens-panel=""
        >
          <p className="home-tokens-head">
            <strong id={title}>{m.mainSessionUsageTitle()}</strong>
            <span>{m.mainSessionUsageDays()}</span>
          </p>
          <Bars days={days} />
          <dl className="home-tokens-legend">
            <div data-part="chat">
              <dt>{m.mainSessionUsageChat()}</dt>
              <dd>{shortTokens(today.chat)}</dd>
            </div>
            <div data-part="crew">
              <dt>{m.mainSessionUsageCrew()}</dt>
              <dd>{shortTokens(today.crew)}</dd>
            </div>
          </dl>
          <p className="home-tokens-note">
            {m.mainSessionUsageCached({ tokens: shortTokens(today.cached) })}
          </p>
          {days.some((day) => day.incomplete) && (
            <p className="home-tokens-note" data-home-incomplete="">
              {m.mainSessionUsageIncomplete()}
            </p>
          )}
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a fact shown on focus or hover */}
          <p className="home-tokens-note home-tokens-aside" tabIndex={0}>
            {m.mainSessionUsageLeftOut()}
          </p>
        </div>
      )}
    </div>
  );
}

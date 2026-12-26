import * as m from "@shared/i18n/messages.generated";
import { GENERAL_MAIN_SESSION } from "@shared/mainSession";
import { useEffect, useId, useState } from "react";
import { listedSessions, useMainSessions } from "../home/mainSessions";
import { FIELD_STYLE, LABEL_STYLE, messageOf, SELECT_STYLE } from "./automationParts";
import { SettingError } from "./settingRows";

/**
 * The session an automation's cards go to (docs/main-sessions.md, "Cards"):
 * General until the captain names another. It is the home's own choice, not
 * the rule's, so it saves as it is picked, for a rule from a file too.
 */
export function AutomationSession({ ruleId }: { ruleId: string }) {
  const id = useId();
  const own = useMainSessions((s) => s.own);
  const sessions = useMainSessions((s) => s.sessions);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!own) return;
    let live = true;
    window.infinitary.mainSessions.automations().then(
      (named) => {
        if (live) setChosen(named.find((each) => each.ruleId === ruleId)?.sessionId ?? null);
      },
      (caught) => live && setError(messageOf(caught)),
    );
    return () => {
      live = false;
    };
  }, [own, ruleId]);
  if (!own) return null;
  // A named session that was archived since still receives them, so it stays in the list.
  const listed = [
    ...listedSessions(sessions).filter((session) => session.id !== GENERAL_MAIN_SESSION),
    ...listedSessions(sessions, true).filter((session) => session.id === chosen),
  ];
  const pick = (sessionId: string | null) => {
    const before = chosen;
    setChosen(sessionId);
    setError(null);
    window.infinitary.mainSessions.setAutomation({ ruleId, sessionId }).catch((caught) => {
      setChosen(before);
      setError(messageOf(caught));
    });
  };
  return (
    <div style={FIELD_STYLE}>
      <label htmlFor={id} style={LABEL_STYLE}>
        {m.settingsAutomationSession()}
      </label>
      <select
        id={id}
        value={chosen ?? ""}
        data-automation-session=""
        onChange={(event) => pick(event.target.value || null)}
        style={SELECT_STYLE}
      >
        <option value="">{m.mainSessionGeneral()}</option>
        {listed.map((session) => (
          <option key={session.id} value={session.id}>
            {session.name}
          </option>
        ))}
      </select>
      <SettingError error={error} />
    </div>
  );
}

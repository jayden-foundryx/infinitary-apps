import type { SecretBroker } from "../secrets/brokers";
import type { SecretsSettings } from "../secrets/settings";
import type { IntegrationKeys } from "./secrets";

/**
 * The keys an integration and the reporting connection use, for a home that
 * builds Secrets after the crew it raises cards through. Until `open`, a key
 * reads as unavailable and a broker waits its turn to register.
 */
export function lateKeys(shown: () => boolean): {
  keys: IntegrationKeys;
  open: (secrets: SecretsSettings) => void;
} {
  let opened: SecretsSettings | undefined;
  const waiting: SecretBroker[] = [];
  return {
    keys: {
      shown,
      reference: async (label) => opened?.reference(label),
      keepHidden: async (input) => opened?.keepHidden(input),
      programKeys: async () => opened?.programKeys(),
      forgetHidden: async (ref) => (await opened?.forgetHidden(ref)) ?? false,
      registerBroker: (broker) => {
        if (opened) opened.registerBroker(broker);
        else waiting.push(broker);
      },
      use: async (input) => (await opened?.use(input)) ?? { state: "unavailable" as const },
    },
    open: (secrets) => {
      opened = secrets;
      for (const broker of waiting.splice(0)) secrets.registerBroker(broker);
    },
  };
}

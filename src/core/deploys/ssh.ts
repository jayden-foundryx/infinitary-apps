import { createHash } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { Client, type ConnectConfig } from "ssh2";

/** How long a server may take to answer a connection. */
const ANSWER_MS = 20_000;
/** A server that stops answering ends the connection after this many quiet checks. */
const QUIET_CHECKS = 4;

export type StreamName = "out" | "err";

/** How one command ended. `cut`: it was stopped or the connection dropped, so what it left is unknown. */
export type CommandEnd = { code: number } | { cut: true };

export type SshAddress = { host: string; port: number; user: string };

/** An open connection to one server; it sends commands and never answers its key. */
export type SshSession = {
  run(
    command: string,
    heard: (stream: StreamName, text: string) => void,
    signal: AbortSignal,
  ): Promise<CommandEnd>;
  closed(): boolean;
  close(): void;
};

/** A host key as the captain reads it, the same text OpenSSH prints. */
export function hostKeyFingerprint(key: Buffer): string {
  return `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
}

// i18n-exempt: served to the crew in English
const WHY = {
  timeout: "it did not answer in time",
  key: "it did not accept the key",
  address: "its address was not found",
  port: "nothing answered on its port",
  lost: "the connection to it was lost",
  other: "the SSH connection to it could not be made",
  closed: "it closed the connection",
  unreadable: "the key or its passphrase could not be read",
};

/**
 * Why a connection failed, in the app's own words. A server writes the text
 * of its own refusal, so that text never reaches a message the app sends.
 */
export class SshFailure extends Error {}

function failure(error: Error & { level?: string; code?: string | number }): SshFailure {
  const words = (() => {
    switch (error.level) {
      case "client-timeout":
        return WHY.timeout;
      case "client-authentication":
        return WHY.key;
      case "client-socket":
        return error.code === "ENOTFOUND"
          ? WHY.address
          : error.code === "ECONNREFUSED"
            ? WHY.port
            : WHY.lost;
      default:
        return WHY.other;
    }
  })();
  return new SshFailure(words, { cause: error });
}

/** What both connections share: no agent, no forwarding, no password and no key search on this computer. */
function connection(address: SshAddress): ConnectConfig {
  return {
    host: address.host,
    port: address.port,
    username: address.user,
    readyTimeout: ANSWER_MS,
    keepaliveInterval: 15_000,
    keepaliveCountMax: QUIET_CHECKS,
    agentForward: false,
    tryKeyboard: false,
  };
}

/**
 * Reads the server's host key and hangs up before signing in, so no user's
 * key is offered to a server the captain has not trusted.
 */
export function readHostKey(address: SshAddress): Promise<string> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let read: string | undefined;
    client.on("error", (error) => {
      if (read) resolve(read);
      else reject(failure(error));
    });
    client.on("close", () => {
      if (read) resolve(read);
      else reject(new SshFailure(WHY.closed));
    });
    client.connect({
      ...connection(address),
      hostVerifier: (key: Buffer) => {
        read = hostKeyFingerprint(key);
        return false;
      },
    });
  });
}

/** Signs in with the key only after the server proves the one host key the captain trusted. */
export function openSsh(
  address: SshAddress,
  trusted: string,
  key: Buffer,
  passphrase?: Buffer,
): Promise<SshSession> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let ended = false;
    client.on("error", (error) => {
      ended = true;
      reject(failure(error));
    });
    client.on("close", () => {
      ended = true;
      reject(new SshFailure(WHY.closed));
    });
    client.on("ready", () =>
      resolve({
        run: (command, heard, signal) => runOn(client, command, heard, signal),
        closed: () => ended,
        close: () => {
          ended = true;
          client.end();
        },
      }),
    );
    try {
      client.connect({
        ...connection(address),
        privateKey: key,
        ...(passphrase ? { passphrase } : {}),
        authHandler: ["publickey"],
        hostVerifier: (offered: Buffer) => hostKeyFingerprint(offered) === trusted,
      });
    } catch (error) {
      // Thrown before anything is sent, when the key or its passphrase cannot be read.
      reject(new SshFailure(WHY.unreadable, { cause: error }));
    }
  });
}

function runOn(
  client: Client,
  command: string,
  heard: (stream: StreamName, text: string) => void,
  signal: AbortSignal,
): Promise<CommandEnd> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve({ cut: true });
    const end = (result: CommandEnd) => {
      signal.removeEventListener("abort", stop);
      client.removeListener("close", dropped);
      resolve(result);
    };
    const dropped = () => end({ cut: true });
    // Hanging up is the only stop every server honours; what the command
    // started there may still run.
    const stop = () => {
      client.end();
      end({ cut: true });
    };
    signal.addEventListener("abort", stop, { once: true });
    client.once("close", dropped);
    try {
      client.exec(command, (error, channel) => {
        if (error) return end({ cut: true });
        let code: number | undefined;
        const out = new StringDecoder("utf8");
        const err = new StringDecoder("utf8");
        channel.on("data", (chunk: Buffer) => heard("out", out.write(chunk)));
        channel.stderr.on("data", (chunk: Buffer) => heard("err", err.write(chunk)));
        channel.on("exit", (exit: number | null) => {
          if (typeof exit === "number") code = exit;
        });
        channel.on("close", () => end(code === undefined ? { cut: true } : { code }));
        channel.end();
      });
    } catch {
      end({ cut: true });
    }
  });
}

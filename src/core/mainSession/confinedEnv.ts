import { access, chmod, mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { hostEnv } from "../hostEnv";

/**
 * What a main session's programs are told of this computer
 * (docs/main-sessions.md, "No sign-in reaches it"): a list of what passes,
 * so a sign-in in the app's or the captain's environment never does, and a
 * home folder of its own, so no program finds a saved one by looking.
 */
const PASSED = [
  "LANG",
  "LANGUAGE",
  "LOGNAME",
  "SHELL",
  "TERM",
  "TZ",
  "USER",
  // The way out to the network, and the certificates it is checked with.
  "ALL_PROXY",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "all_proxy",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "CURL_CA_BUNDLE",
  "GIT_SSL_CAINFO",
  "NIX_SSL_CERT_FILE",
  "NODE_EXTRA_CA_CERTS",
  "REQUESTS_CA_BUNDLE",
  "SSL_CERT_DIR",
  "SSL_CERT_FILE",
  // Where toolchains stand.
  "ANDROID_HOME",
  "ANDROID_SDK_ROOT",
  "DEVELOPER_DIR",
  "DOTNET_ROOT",
  "GOROOT",
  "JAVA_HOME",
  "NIX_PATH",
  "SDKROOT",
  // The app's own git finds its parts by it.
  "INFINITARY_GIT_DIR",
] as const;

/** Toolchains a home folder keeps, whose programs look for them there: read where they stand. */
const TOOLCHAINS: Record<string, string> = {
  ASDF_DATA_DIR: ".asdf",
  NVM_DIR: ".nvm",
  PYENV_ROOT: ".pyenv",
  RBENV_ROOT: ".rbenv",
  RUSTUP_HOME: ".rustup",
  SDKMAN_DIR: ".sdkman",
  VOLTA_HOME: ".volta",
};

/** The name git asks for a push, which only the shim below answers. */
const PUSH_HELPER = "infinitary-handover";
/** Every way an address names a code host; a folder on this computer is the wall's to refuse. */
const PUSH_ADDRESSES = [
  "https://",
  "http://",
  "ssh://",
  "git+ssh://",
  "ssh+git://",
  "git://",
  "git@",
  "ftp://",
  "ftps://",
];

// i18n-exempt: printed by a program the main session's model runs
export const NO_CODE_HOST =
  "Refused: a main session does not push, merge, open or change pull requests, start checks or deploy, and none of its programs is signed in anywhere. Hand the work to the first mate with hand_over.";

// i18n-exempt: a script the main session's model runs
const SHIM = `#!/bin/sh
echo '${NO_CODE_HOST}' >&2
exit 1
`;
/** Programs that answer with the refusal: the code hosts' own, git's helper for a push, and git's SSH. */
const SHIMS = ["gh", "glab", "hub", "tea", `git-remote-${PUSH_HELPER}`, "ssh"];

/** The folder of refusing programs, written by the host and only read by the session. */
export async function writeShims(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const name of SHIMS) {
    await writeFile(join(dir, name), SHIM);
    await chmod(join(dir, name), 0o755);
  }
}

/** Git settings as its environment carries them, over any file's. */
function gitSettings(shims: string): NodeJS.ProcessEnv {
  // i18n-exempt: git settings, the committer of a scratch copy
  const settings: [string, string][] = [
    // An empty helper clears every one named before it, a repository's own too.
    ["credential.helper", ""],
    ...PUSH_ADDRESSES.map((address): [string, string] => [
      `url.${PUSH_HELPER}::${address}.pushInsteadOf`,
      address,
    ]),
    ["user.name", "Scratch copy"],
    ["user.email", "scratch@localhost"],
    ["commit.gpgSign", "false"],
    ["tag.gpgSign", "false"],
  ];
  const env: NodeJS.ProcessEnv = {
    GIT_CONFIG_COUNT: String(settings.length),
    GIT_CONFIG_NOSYSTEM: "1",
    // A read of the project never tries to refresh its index.
    GIT_OPTIONAL_LOCKS: "0",
    GIT_SSH: join(shims, "ssh"),
    GIT_TERMINAL_PROMPT: "0",
  };
  for (const [at, [key, value]] of settings.entries()) {
    env[`GIT_CONFIG_KEY_${at}`] = key;
    env[`GIT_CONFIG_VALUE_${at}`] = value;
  }
  return env;
}

const stands = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

/** The whole environment of a main session's programs; `temp` holds their home folder too. */
export async function confinedEnv(input: {
  temp: string;
  shims: string;
  home?: string;
  /** The app's environment for its children (tests); absent reads it. */
  host?: NodeJS.ProcessEnv;
}): Promise<NodeJS.ProcessEnv> {
  const host = input.host ?? hostEnv();
  const env: NodeJS.ProcessEnv = {};
  for (const name of [...PASSED, ...Object.keys(TOOLCHAINS)])
    if (host[name] !== undefined) env[name] = host[name];
  for (const [name, value] of Object.entries(host))
    if (name.startsWith("LC_") && value !== undefined) env[name] = value;
  for (const [name, folder] of Object.entries(TOOLCHAINS)) {
    const here = join(input.home ?? homedir(), folder);
    if (env[name] === undefined && (await stands(here))) env[name] = here;
  }
  const home = join(input.temp, "home");
  return {
    ...env,
    ...gitSettings(input.shims),
    PATH: [input.shims, host.PATH].filter(Boolean).join(delimiter),
    HOME: home,
    TMPDIR: input.temp,
    TMP: input.temp,
    TEMP: input.temp,
  };
}

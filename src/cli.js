import fs from "node:fs";
import { parseArgs } from "node:util";
import {
  addKeys,
  ensureAgent,
  findAgent,
  forgetEnv,
  inheritedEnv,
  killAgent,
  listKeys,
  loadEnv,
  loadKeychain,
  probe,
} from "./agent.js";
import { diagnose, EXECUTION_POLICY_FIX, testHost } from "./doctor.js";
import { editFile, installBlock, profilesFor, removeBlock, snippet } from "./init.js";
import { publicBlob, selectKeys } from "./keys.js";
import { log, UserError } from "./log.js";
import { agentKind, expandHome } from "./platform.js";
import { defaultShell, evalCommand, formatEnv, loginShell, normalizeShell } from "./shell.js";

const HELP = `ssh-once - one ssh-agent for all your terminal tabs

Usage
  eval "$(ssh-once)"          Connect this shell (bash, zsh, Git Bash)
  ssh-once init [shell]       Do it automatically in every new tab

Commands
  ssh-once [keys...]          Start or reuse the agent and load your key
  ssh-once init [shell]       Enable in bash, zsh, fish or powershell
  ssh-once uninit [shell]     Undo init
  ssh-once status             Show the agent and its loaded keys
  ssh-once doctor             Find out what is wrong, and how to fix it
  ssh-once test [host]        Test the SSH login (default: git@github.com)
  ssh-once stop               Stop the agent and forget its keys

Options
  -a, --all                     Load every private key found in ~/.ssh
  -t, --lifetime <time>         Forget keys after a delay (e.g. 30m, 8h, 1d)
  -k, --keychain                Remember the passphrase in the macOS Keychain
  -s, --shell <shell>           Output syntax: bash, zsh, fish, powershell
      --print                   With init: show the lines, change nothing
  -v, --version
  -h, --help

A key named like a command? Use a path: ssh-once ./status
`;

const COMMANDS = ["init", "uninit", "status", "doctor", "test", "stop"];

const OPTIONS = {
  all: { type: "boolean", short: "a" },
  lifetime: { type: "string", short: "t" },
  keychain: { type: "boolean", short: "k" },
  shell: { type: "string", short: "s" },
  print: { type: "boolean" },
  version: { type: "boolean", short: "v" },
  help: { type: "boolean", short: "h" },
};

export function parseCommand(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (error) {
    throw new UserError(`${error.message}\nRun "ssh-once --help" for usage.`);
  }
  const { values, positionals } = parsed;
  if (values.lifetime && !/^(\d+[smhdw]?)+$/i.test(values.lifetime)) {
    throw new UserError(`Invalid lifetime "${values.lifetime}". Examples: 30m, 8h, 1d.`);
  }
  if (positionals[0] === "eval" && !fs.existsSync("eval")) {
    throw new UserError(
      `"eval" is a shell command, it goes first:  ${evalCommand(defaultShell())}`,
    );
  }
  const isCommand = COMMANDS.includes(positionals[0]);
  return {
    command: isCommand ? positionals[0] : "start",
    args: isCommand ? positionals.slice(1) : positionals,
    options: values,
  };
}

function start({ args, options, shell, kind }) {
  let { lifetime, keychain } = options;
  if (keychain && process.platform !== "darwin") {
    log("--keychain only exists on macOS, ignored.");
    keychain = false;
  }
  if (lifetime && kind === "windows") {
    log("--lifetime is not supported by the Windows ssh-agent service, ignored.");
    lifetime = undefined;
  }

  const explicit = args.length > 0 || options.all;
  // Une clé introuvable ne doit pas empêcher de relier le shell à l'agent
  let failure = null;
  let keys = [];
  try {
    keys = selectKeys({ paths: args, all: options.all });
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    failure = error.message;
  }

  let agent = ensureAgent(kind);
  if (keychain && agent.state === "empty") {
    loadKeychain(agent);
    agent = { ...agent, ...probe(agent.env, kind) };
  }

  // Sans demande précise, un agent qui a déjà une clé suffit
  let missing = [];
  if (explicit || agent.state === "empty") {
    missing = keys.filter((key) => !agent.blobs.includes(publicBlob(key)));
  }
  if (missing.length > 0) {
    // Ctrl+C pendant la passphrase : seul ssh-add s'arrête, le shell reste relié
    const ignore = () => {};
    process.on("SIGINT", ignore);
    if (!addKeys(agent, kind, missing, { lifetime, keychain })) {
      failure = "Could not load the SSH key.";
    }
    process.off("SIGINT", ignore);
  } else if (!failure && keys.length === 0 && agent.state === "empty") {
    log("No private key found in ~/.ssh. Create one with: ssh-keygen -t ed25519");
  }

  if (kind === "windows") {
    // Une variable héritée de Git Bash détournerait ssh du service Windows
    process.stdout.write(
      `${formatEnv({ SSH_AUTH_SOCK: null, SSH_AGENT_PID: null }, shell)}\n`,
    );
  } else {
    const vars = {
      SSH_AUTH_SOCK: agent.env.SSH_AUTH_SOCK,
      SSH_AGENT_PID: agent.env.SSH_AGENT_PID ?? null,
    };
    process.stdout.write(`${formatEnv(vars, shell)}\n`);
  }
  // La fonction installée par init évalue la sortie : le shell est donc relié
  if (process.env.SSH_ONCE_WRAPPER) log("This shell is connected to the agent.");
  else if (process.stdout.isTTY) explainConnection(agent, shell, kind);

  if (failure) throw new UserError(failure);
  return 0;
}

// Le shell parent utilise-t-il déjà cet agent ? Le PID départage deux écritures du
// même socket : MSYS convertit les chemins en passant de Git Bash à Node.
export function isConnected(current, agentEnv) {
  if (!current) return false;
  if (current.SSH_AUTH_SOCK === agentEnv.SSH_AUTH_SOCK) return true;
  return Boolean(current.SSH_AGENT_PID) && current.SSH_AGENT_PID === agentEnv.SSH_AGENT_PID;
}

// Commande tapée à la main, sans eval : dire s'il reste quelque chose à faire
function explainConnection(agent, shell, kind) {
  if (kind === "windows" || isConnected(inheritedEnv(), agent.env)) {
    log("This shell is connected to the agent.");
    return;
  }
  log("This shell is not connected yet: a command cannot change its parent shell.");
  log(`Run:  ${evalCommand(shell)}`);
  log("Or once and for all:  ssh-once init");
}

// Options de chargement à reporter dans le fichier de démarrage du shell
function startupArgs(options, keys) {
  const args = [];
  if (options.all) args.push("--all");
  if (options.keychain) args.push("--keychain");
  if (options.lifetime) args.push("--lifetime", options.lifetime);
  return [...args, ...keys.map(expandHome)];
}

function init({ args, options }) {
  // "ssh-once init zsh ~/.ssh/work" : le shell, puis les clés éventuelles
  const shell = args[0] ? normalizeShell(args[0]) : shellToConfigure(options);
  const keys = args.length > 1 ? selectKeys({ paths: args.slice(1) }) : [];
  const block = snippet(shell, startupArgs(options, keys));
  if (options.print) {
    process.stdout.write(`${block}\n`);
    return 0;
  }
  for (const { file, blocked } of profilesFor(shell)) {
    const changed = installBlock(file, block);
    log(`${changed ? "Enabled in" : "Already enabled in"} ${file}`);
    if (blocked) log(`PowerShell refuses to run your profile. ${EXECUTION_POLICY_FIX}`);
  }
  if (/[\\/]_npx[\\/]/.test(fs.realpathSync(process.argv[1]))) {
    log("One more step, npx does not keep the command:  npm install -g ssh-once");
  }
  log("New terminal tabs will use it automatically.");
  if (agentKind(shell) === "unix") {
    log(`To use it in this tab too, run:  ${evalCommand(shell)}`);
  }
  return 0;
}

function shellToConfigure(options) {
  return options.shell ? normalizeShell(options.shell) : loginShell();
}

function uninit({ args, options }) {
  const shell = args[0] ? normalizeShell(args[0]) : shellToConfigure(options);
  for (const { file } of profilesFor(shell)) {
    const changed = fs.existsSync(file) && editFile(file, removeBlock);
    log(changed ? `Removed from ${file}` : `Nothing to remove in ${file}`);
  }
  log("New tabs will no longer use it. Tabs already open are not affected.");
  if (loadEnv().SSH_AGENT_PID && findAgent("unix")?.env.SSH_AGENT_PID) {
    log("The agent is still running with your keys. To stop it:  ssh-once stop");
  }
  return 0;
}

function status({ shell, kind }) {
  const agent = findAgent(kind);
  if (!agent) {
    console.log("Agent:  not running");
    return 1;
  }
  const { SSH_AUTH_SOCK, SSH_AGENT_PID } = agent.env;
  console.log(`Agent:  running${SSH_AGENT_PID ? ` (pid ${SSH_AGENT_PID})` : ""}`);
  if (kind === "unix") {
    const current = inheritedEnv();
    const connected = current && probe(current, kind).state !== "dead";
    console.log(`Socket: ${SSH_AUTH_SOCK}`);
    console.log(`Shell:  ${connected ? "connected" : `not connected, run ${evalCommand(shell)}`}`);
  }
  const keys = listKeys(agent, kind);
  console.log(`Keys:   ${keys.length || "none"}`);
  for (const key of keys) console.log(`  ${key}`);
  return 0;
}

function doctor({ shell, kind }) {
  const checks = diagnose(shell, kind);
  console.log(`ssh-once ${version()}, Node.js ${process.versions.node}, ${process.platform}, ${shell}\n`);
  for (const { ok, label, fix } of checks) {
    console.log(`${ok ? "ok  " : ok === null ? "warn" : "FAIL"}  ${label}`);
    if (!ok) console.log(`      ${fix}`);
  }
  return checks.some(({ ok }) => ok === false) ? 1 : 0;
}

function test({ args, kind }) {
  const host = args[0] ?? "git@github.com";
  const { ok, output, unknownHost } = testHost(host, kind);
  if (output) console.log(output);
  console.log(ok ? `ok    ${host} accepted your key` : `FAIL  ${host}`);
  if (unknownHost) console.log(`      First connection? Run once: ssh -T ${host}`);
  return ok ? 0 : 1;
}

function stop({ shell, kind }) {
  // L'agent est sondé d'abord : après un redémarrage, le PID mémorisé
  // peut appartenir à un tout autre programme
  const agent = findAgent(kind);
  if (!agent) {
    forgetEnv();
    log("No agent running.");
    return 0;
  }
  if (!agent.env.SSH_AGENT_PID || agent.source === "forwarded") {
    throw new UserError(
      "This agent belongs to your system, ssh-once will not stop it. " +
        "To forget its keys, run: ssh-add -D",
    );
  }
  if (!killAgent(agent, kind)) throw new UserError("Could not stop the agent.");
  forgetEnv();
  process.stdout.write(
    `${formatEnv({ SSH_AUTH_SOCK: null, SSH_AGENT_PID: null }, shell)}\n`,
  );
  log("Agent stopped.");
  return 0;
}

function version() {
  const file = new URL("../package.json", import.meta.url);
  return JSON.parse(fs.readFileSync(file, "utf8")).version;
}

// Le code à évaluer reste en syntaxe POSIX par défaut ; pour les conseils affichés,
// mieux vaut nommer le shell réellement utilisé
function guessShell(command) {
  if (command === "start" || command === "stop") return defaultShell();
  try {
    return loginShell();
  } catch {
    return defaultShell();
  }
}

const HANDLERS = { start, init, uninit, status, doctor, test, stop };

export function run(argv) {
  try {
    const { command, args, options } = parseCommand(argv);
    if (options.help) {
      process.stdout.write(HELP);
      return 0;
    }
    if (options.version) {
      console.log(version());
      return 0;
    }
    const shell = options.shell ? normalizeShell(options.shell) : guessShell(command);
    return HANDLERS[command]({ args, options, shell, kind: agentKind(shell) });
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    log(error.message);
    return 1;
  }
}

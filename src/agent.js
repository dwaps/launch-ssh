import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { UserError } from "./log.js";
import { sshDir } from "./keys.js";
import { resolveSshBinary, toMsysPath } from "./platform.js";

const PROBE_TIMEOUT_MS = 10_000;
const LOCK_WAIT_MS = 5_000;
const LOCK_STALE_MS = 15_000;

export function envFile() {
  return path.join(sshDir(), "agent.env");
}

// Parse le contenu de agent.env (compatible LF, CRLF et valeurs entre guillemets)
export function parseEnvContent(content) {
  const env = {};
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^([A-Z_]+)=(?:"([^"]*)"|'([^']*)'|([^;]+));/);
    if (match) env[match[1]] = match[2] ?? match[3] ?? match[4];
  }
  return env;
}

export function loadEnv() {
  try {
    return parseEnvContent(fs.readFileSync(envFile(), "utf8"));
  } catch {
    return {};
  }
}

function saveEnv(agentEnv) {
  const content = ["SSH_AUTH_SOCK", "SSH_AGENT_PID"]
    .filter((name) => agentEnv[name])
    .map((name) => {
      const value = agentEnv[name];
      const mark = value.includes("'") ? '"' : "'";
      const safe = /^[\w@%+=:,./-]+$/.test(value) ? value : mark + value + mark;
      return `${name}=${safe}; export ${name};\n`;
    })
    .join("");
  fs.mkdirSync(sshDir(), { recursive: true, mode: 0o700 });
  // Écriture atomique : un autre onglet ne lit jamais un fichier incomplet
  const temporary = `${envFile()}.${process.pid}`;
  fs.writeFileSync(temporary, content, { mode: 0o600 });
  fs.renameSync(temporary, envFile());
}

export function forgetEnv() {
  fs.rmSync(envFile(), { force: true });
}

function requireBinary(name, kind) {
  const binary = resolveSshBinary(name, kind);
  if (binary) return binary;
  const hint =
    process.platform !== "win32"
      ? "Install the OpenSSH client with your package manager."
      : kind === "windows"
        ? 'Install it from Windows Settings > Optional features > "OpenSSH Client".'
        : "Install Git for Windows: https://git-scm.com/download/win";
  throw new UserError(`${name} was not found. ${hint}`);
}

// Environnement des commandes ssh : uniquement l'agent visé, jamais un reste du parent
export function childEnv(agentEnv) {
  const env = { ...process.env };
  delete env.SSH_AUTH_SOCK;
  delete env.SSH_AGENT_PID;
  return { ...env, ...agentEnv };
}

// state : "ready" (au moins une clé), "empty" (aucune clé), "dead" (injoignable)
export function probe(agentEnv, kind) {
  const result = spawnSync(requireBinary("ssh-add", kind), ["-L"], {
    env: childEnv(agentEnv),
    encoding: "utf8",
    timeout: PROBE_TIMEOUT_MS,
    windowsHide: true,
  });
  if (result.status === 0) {
    const blobs = result.stdout
      .split(/\r?\n/)
      .map((line) => line.split(" ")[1])
      .filter(Boolean);
    return { state: "ready", blobs };
  }
  return { state: result.status === 1 ? "empty" : "dead", blobs: [] };
}

function startAgent(kind) {
  const result = spawnSync(requireBinary("ssh-agent", kind), ["-s"], {
    env: childEnv({}),
    encoding: "utf8",
    timeout: PROBE_TIMEOUT_MS,
    windowsHide: true,
  });
  const agentEnv = parseEnvContent(result.stdout ?? "");
  if (!agentEnv.SSH_AUTH_SOCK) {
    const reason = result.error?.message ?? (result.stderr || "").trim();
    throw new UserError(`Could not start ssh-agent. ${reason}`.trim());
  }
  saveEnv(agentEnv);
  return agentEnv;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Plusieurs onglets restaurés en même temps ne doivent démarrer qu'un seul agent
function withLock(action) {
  const lock = `${envFile()}.lock`;
  fs.mkdirSync(sshDir(), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + LOCK_WAIT_MS;
  let owned = false;
  while (!owned && Date.now() < deadline) {
    try {
      fs.closeSync(fs.openSync(lock, "wx"));
      owned = true;
    } catch (error) {
      // EPERM : sous Windows, fichier en cours de suppression par un autre onglet
      if (error.code !== "EEXIST" && error.code !== "EPERM") throw error;
      const age = Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > LOCK_STALE_MS) fs.rmSync(lock, { force: true });
      else sleep(50);
    }
  }
  try {
    return action();
  } finally {
    if (owned) fs.rmSync(lock, { force: true });
  }
}

export function inheritedEnv() {
  const { SSH_AUTH_SOCK, SSH_AGENT_PID } = process.env;
  if (!SSH_AUTH_SOCK) return null;
  const env = {
    SSH_AUTH_SOCK:
      process.platform === "win32" ? toMsysPath(SSH_AUTH_SOCK) : SSH_AUTH_SOCK,
  };
  if (SSH_AGENT_PID) env.SSH_AGENT_PID = SSH_AGENT_PID;
  return env;
}

// Cherche un agent joignable sans en démarrer
export function findAgent(kind) {
  if (kind === "windows") {
    const status = probe({}, kind);
    return status.state === "dead" ? null : { env: {}, source: "service", ...status };
  }

  const inherited = inheritedEnv();
  const savedEnv = loadEnv();
  const saved = savedEnv.SSH_AUTH_SOCK ? savedEnv : null;
  // Session SSH distante : l'agent transféré (ssh -A) est celui que l'on veut
  const forwarded = Boolean(inherited && process.env.SSH_CONNECTION);
  const candidates = forwarded
    ? [[inherited, "forwarded"], [saved, "saved"]]
    : [[saved, "saved"], [inherited, "inherited"]];

  for (const [env, source] of candidates) {
    if (!env) continue;
    const status = probe(env, kind);
    if (status.state !== "dead") return { env, source, ...status };
  }
  return null;
}

// Réutilise l'agent existant (le nôtre, celui de macOS, de GNOME...) ou en démarre un
export function ensureAgent(kind) {
  let agent = findAgent(kind);
  if (!agent && kind === "windows") {
    throw new UserError(
      "The Windows ssh-agent service is not running. " +
        "Run this once in PowerShell as administrator:\n" +
        "  Get-Service ssh-agent | Set-Service -StartupType Automatic -PassThru | Start-Service",
    );
  }
  agent ??= withLock(
    () =>
      findAgent(kind) ?? {
        env: startAgent(kind),
        source: "started",
        state: "empty",
        blobs: [],
      },
  );
  // Un agent transféré disparaît avec la session : ne pas le mémoriser
  if (agent.source === "inherited") saveEnv(agent.env);
  return agent;
}

export function addKeys(agent, kind, keys, { lifetime, keychain }) {
  let binary = requireBinary("ssh-add", kind);
  const args = [];
  if (keychain) {
    // Seul le ssh-add d'Apple connaît le trousseau, pas celui de Homebrew
    binary = "/usr/bin/ssh-add";
    args.push("--apple-use-keychain");
  }
  if (lifetime) args.push("-t", lifetime);
  const result = spawnSync(binary, [...args, ...keys], {
    env: childEnv(agent.env),
    // stdout redirigé vers stderr : rien ne doit polluer le code évalué
    stdio: ["inherit", 2, "inherit"],
  });
  return result.status === 0;
}

// Recharge les clés dont la passphrase est déjà dans le trousseau macOS
export function loadKeychain(agent) {
  spawnSync("/usr/bin/ssh-add", ["--apple-load-keychain", "-q"], {
    env: childEnv(agent.env),
    stdio: "ignore",
    timeout: PROBE_TIMEOUT_MS,
  });
}

export function listKeys(agent, kind) {
  const result = spawnSync(requireBinary("ssh-add", kind), ["-l"], {
    env: childEnv(agent.env),
    encoding: "utf8",
    timeout: PROBE_TIMEOUT_MS,
    windowsHide: true,
  });
  return result.status === 0 ? result.stdout.trim().split(/\r?\n/) : [];
}

export function killAgent(agent, kind) {
  const result = spawnSync(requireBinary("ssh-agent", kind), ["-k"], {
    env: childEnv(agent.env),
    encoding: "utf8",
    timeout: PROBE_TIMEOUT_MS,
    windowsHide: true,
  });
  return result.status === 0;
}

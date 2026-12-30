#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SSH_DIR = path.join(os.homedir(), ".ssh");
const ENV_FILE = path.join(SSH_DIR, "agent.env");

// Noms de clés standards recherchés par ordre de priorité
const DEFAULT_KEY_NAMES = [
  "id_ed25519",
  "id_ecdsa",
  "id_rsa",
  "id_dsa",
  "id_ed25519_sk",
  "id_ecdsa_sk",
];

// Résout le bon binaire ssh-agent / ssh-add (évite les conflits OpenSSH sur Windows)
function resolveSshBinary(name) {
  if (process.platform === "win32") {
    const gitBashCandidates = [
      path.join("C:", "Program Files", "Git", "usr", "bin", `${name}.exe`),
      path.join(
        "C:",
        "Program Files (x86)",
        "Git",
        "usr",
        "bin",
        `${name}.exe`,
      ),
    ];
    for (const candidate of gitBashCandidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return name;
}

const SSH_AGENT_BIN = resolveSshBinary("ssh-agent");
const SSH_ADD_BIN = resolveSshBinary("ssh-add");

// Convertit "~/" en chemin absolu
export function expandHome(filePath) {
  if (!filePath) return filePath;
  if (filePath === "~") return os.homedir();
  if (filePath.startsWith("~/") || filePath.startsWith("~\\")) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  return path.resolve(filePath);
}

// Détermine la clé à charger (argument CLI -> recherche des noms standards)
export function findSshKey(cliArg) {
  if (cliArg) {
    const customPath = expandHome(cliArg);
    if (!fs.existsSync(customPath)) {
      console.error(`[launch-ssh] Clé introuvable : ${customPath}`);
      process.exit(1);
    }
    return customPath;
  }

  for (const name of DEFAULT_KEY_NAMES) {
    const candidate = path.join(SSH_DIR, name);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

// Parse le contenu de agent.env (compatible LF et CRLF)
export function parseEnvContent(content) {
  const env = {};
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^([A-Z_]+)=([^;]+);/);
    if (match) env[match[1]] = match[2];
  }
  return env;
}

export function loadEnv() {
  if (!fs.existsSync(ENV_FILE)) return {};
  return parseEnvContent(fs.readFileSync(ENV_FILE, "utf8"));
}

function getAgentState(agentEnv) {
  try {
    execFileSync(SSH_ADD_BIN, ["-l"], {
      env: { ...process.env, ...agentEnv },
      stdio: "ignore",
    });
    return 0; // Agent actif avec au moins une clé
  } catch (err) {
    // 1 = agent actif sans clé, 2 = agent inactif/inaccessible
    return err.status ?? 2;
  }
}

function startAgent() {
  const output = execFileSync(SSH_AGENT_BIN, ["-s"], { encoding: "utf8" });
  fs.mkdirSync(SSH_DIR, { recursive: true });
  fs.writeFileSync(ENV_FILE, output, { mode: 0o600 });
  return loadEnv();
}

function main() {
  const cliArg = process.argv[2];
  let agentEnv = loadEnv();
  let state = agentEnv.SSH_AUTH_SOCK ? getAgentState(agentEnv) : 2;

  if (state === 2) {
    agentEnv = startAgent();
    state = 1;
  }

  if (state === 1) {
    const keyPath = findSshKey(cliArg);
    const args = keyPath ? [keyPath] : [];
    const result = spawnSync(SSH_ADD_BIN, args, {
      env: { ...process.env, ...agentEnv },
      stdio: "inherit",
    });

    if (result.status !== 0) {
      console.error("[launch-ssh] Échec du chargement de la clé SSH.");
      process.exit(result.status ?? 1);
    }
  }

  // Sortie stricte sur stdout pour pouvoir être évaluée par eval "$(launch-ssh)"
  if (agentEnv.SSH_AUTH_SOCK && agentEnv.SSH_AGENT_PID) {
    console.log(
      `export SSH_AUTH_SOCK="${agentEnv.SSH_AUTH_SOCK}"; export SSH_AGENT_PID="${agentEnv.SSH_AGENT_PID}";`,
    );
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main();
}

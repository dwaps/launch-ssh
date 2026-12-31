import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { childEnv, findAgent, inheritedEnv, listKeys, probe } from "./agent.js";
import { hasBlock, profilesFor } from "./init.js";
import { listPrivateKeys } from "./keys.js";
import { resolveSshBinary } from "./platform.js";
import { evalCommand } from "./shell.js";

function gitSshCommand() {
  if (process.env.GIT_SSH_COMMAND) return process.env.GIT_SSH_COMMAND;
  const result = spawnSync("git", ["config", "--global", "core.sshCommand"], {
    encoding: "utf8",
    windowsHide: true,
  });
  return (result.stdout ?? "").trim();
}

// Chaque contrôle : { ok: true | false | null (avertissement), label, fix }
export function diagnose(shell, kind) {
  const checks = [];
  const add = (ok, label, fix) => checks.push({ ok, label, fix });

  const binaries = kind === "windows" ? ["ssh", "ssh-add"] : ["ssh", "ssh-add", "ssh-agent"];
  for (const name of binaries) {
    const binary = resolveSshBinary(name, kind);
    add(Boolean(binary), binary ? `${name}: ${binary}` : `${name} not found`, "Install OpenSSH.");
  }
  if (!resolveSshBinary("ssh-add", kind)) return checks;

  const agent = findAgent(kind);
  add(
    Boolean(agent),
    agent ? `Agent reachable (${agent.source})` : "No agent running",
    `Run: ${evalCommand(shell)}`,
  );
  if (agent) {
    const count = listKeys(agent, kind).length;
    add(count > 0 || null, `${count} key(s) loaded`, "Run: launch-ssh");
  }

  if (kind === "unix") {
    const current = inheritedEnv();
    const connected = Boolean(current && probe(current, kind).state !== "dead");
    add(
      connected,
      connected ? "This shell is connected to an agent" : "This shell is not connected to an agent",
      `Run: ${evalCommand(shell)}`,
    );
  } else if (!/OpenSSH/i.test(gitSshCommand())) {
    add(
      null,
      "Git for Windows uses its own ssh, which cannot see the Windows agent",
      'Run: git config --global core.sshCommand "C:/Windows/System32/OpenSSH/ssh.exe"',
    );
  }

  const keys = listPrivateKeys();
  add(keys.length > 0 || null, `${keys.length} private key(s) in ~/.ssh`, "Run: ssh-keygen -t ed25519");
  if (process.platform !== "win32") {
    for (const key of keys) {
      if (fs.statSync(key).mode & 0o077) {
        add(false, `${key} is readable by other users, ssh will refuse it`, `Run: chmod 600 "${key}"`);
      }
    }
  }

  const profiles = profilesFor(shell);
  for (const { file, blocked } of profiles) {
    const installed = hasBlock(file);
    add(installed || null, `${installed ? "Enabled" : "Not enabled"} in ${file}`, `Run: launch-ssh init ${shell}`);
    if (blocked) add(false, "PowerShell refuses to run your profile", EXECUTION_POLICY_FIX);
  }
  return checks;
}

export const EXECUTION_POLICY_FIX =
  "Run: Set-ExecutionPolicy -Scope CurrentUser RemoteSigned";

// ssh -T : GitHub et GitLab répondent un message puis ferment, avec un code variable.
// Seul 255 signale un échec de ssh lui-même.
export function testHost(host, kind) {
  const agent = findAgent(kind);
  const result = spawnSync(
    resolveSshBinary("ssh", kind) ?? "ssh",
    ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "--", host],
    {
      env: childEnv(agent?.env ?? {}),
      encoding: "utf8",
      input: "",
      timeout: 30_000,
      windowsHide: true,
    },
  );
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  return {
    ok: result.status !== null && result.status !== 255,
    output: output || result.error?.message || "",
    unknownHost: /host key verification failed/i.test(output),
  };
}

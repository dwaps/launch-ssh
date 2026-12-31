// Exécute la vraie commande dans un dossier utilisateur isolé, avec l'OpenSSH de la
// machine. S'il est absent, des substituts minimaux le remplacent (hors Windows).
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnvContent } from "../src/agent.js";
import { publicBlob } from "../src/keys.js";
import { resolveSshBinary } from "../src/platform.js";

const isWindows = process.platform === "win32";
const BIN = fileURLToPath(new URL("../bin/ssh-once.js", import.meta.url));
const hasOpenSsh = Boolean(resolveSshBinary("ssh-agent", "unix"));
if (!hasOpenSsh && process.env.CI) throw new Error("OpenSSH is required on CI");

const FAKE_AGENT = `#!${process.execPath}
const fs = require("fs"), os = require("os"), path = require("path");
if (process.argv[2] === "-k") { fs.unlinkSync(process.env.SSH_AUTH_SOCK); process.exit(0); }
const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fake-agent-")), "agent.1");
fs.writeFileSync(sock, "");
console.log("SSH_AUTH_SOCK=" + sock + "; export SSH_AUTH_SOCK;\\nSSH_AGENT_PID=" + process.pid + "; export SSH_AGENT_PID;");
`;
const FAKE_ADD = `#!${process.execPath}
const fs = require("fs"), sock = process.env.SSH_AUTH_SOCK;
if (!sock || !fs.existsSync(sock)) process.exit(2);
const args = process.argv.slice(2);
if (args[0] === "-L" || args[0] === "-l") {
  const keys = fs.readFileSync(sock, "utf8");
  process.stdout.write(keys);
  process.exit(keys ? 0 : 1);
}
if (args[0] === "-t") args.splice(0, 2);
for (const key of args) {
  if (!fs.existsSync(key + ".pub")) process.exit(1);
  fs.appendFileSync(sock, fs.readFileSync(key + ".pub", "utf8"));
  console.log("Identity added: " + key);
}
`;

// Dossier court : un chemin de socket est limité à une centaine de caractères
const root = fs.mkdtempSync(path.join(isWindows ? os.tmpdir() : "/tmp", "lssh-"));
let home;
let env;
let counter = 0;

// Clé ed25519 sans passphrase, au format OpenSSH
function createKey(name) {
  const { privateKey } = crypto.generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" });
  const pub = Buffer.from(jwk.x, "base64url");
  const seed = Buffer.from(jwk.d, "base64url");
  const uint32 = (value) => {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32BE(value);
    return buffer;
  };
  const string = (value) => Buffer.concat([uint32(Buffer.byteLength(value)), Buffer.from(value)]);
  const blob = Buffer.concat([string("ssh-ed25519"), string(pub)]);
  let secret = Buffer.concat([
    uint32(7), uint32(7), blob, string(Buffer.concat([seed, pub])), string(name),
  ]);
  for (let pad = 1; secret.length % 8; pad++) secret = Buffer.concat([secret, Buffer.from([pad])]);
  const data = Buffer.concat([
    Buffer.from("openssh-key-v1\0"),
    string("none"), string("none"), string(""), uint32(1), string(blob), string(secret),
  ]);
  const body = data.toString("base64").match(/.{1,70}/g).join("\n");
  const file = path.join(home, ".ssh", name);
  fs.writeFileSync(
    file,
    `-----BEGIN OPENSSH PRIVATE KEY-----\n${body}\n-----END OPENSSH PRIVATE KEY-----\n`,
    { mode: 0o600 },
  );
  fs.writeFileSync(`${file}.pub`, `ssh-ed25519 ${blob.toString("base64")} ${name}\n`);
  return file;
}

function launch(args = [], extra = {}, bin = [process.execPath, BIN]) {
  const [command, ...prefix] = bin;
  return spawnSync(command, [...prefix, ...args], {
    env: { ...env, ...extra },
    encoding: "utf8",
    timeout: 60_000,
  });
}

function agentOf(result) {
  const vars = parseEnvContent(result.stdout.replace(/export (\w+=)/g, "\n$1"));
  assert.ok(vars.SSH_AUTH_SOCK, `pas d'agent : ${result.stdout}${result.stderr}`);
  return vars;
}

const loadedKeys = () => Number(launch(["status"]).stdout.match(/Keys:\s+(\d+|none)/)?.[1]) || 0;

describe(`commande ssh-once (${hasOpenSsh ? "OpenSSH" : "substituts"})`, () => {
  before(() => {
    if (hasOpenSsh || isWindows) return;
    fs.mkdirSync(path.join(root, "bin"));
    fs.writeFileSync(path.join(root, "bin", "ssh-agent"), FAKE_AGENT, { mode: 0o755 });
    fs.writeFileSync(path.join(root, "bin", "ssh-add"), FAKE_ADD, { mode: 0o755 });
  });

  beforeEach(() => {
    if (home) launch(["stop"]);
    home = path.join(root, `h ${counter++}`); // espace volontaire
    fs.mkdirSync(path.join(home, ".ssh"), { recursive: true, mode: 0o700 });
    env = { ...process.env, HOME: home, USERPROFILE: home, SHELL: "/bin/bash" };
    for (const name of ["SSH_AUTH_SOCK", "SSH_AGENT_PID", "SSH_CONNECTION", "ZDOTDIR", "XDG_CONFIG_HOME"]) {
      delete env[name];
    }
    if (!hasOpenSsh) env.PATH = `${path.join(root, "bin")}${path.delimiter}${env.PATH}`;
  });

  after(() => {
    launch(["stop"]);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });

  it("démarre un agent, charge la clé, puis réutilise le tout", () => {
    createKey("id_ed25519");
    const first = launch();
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stdout.trim().split("\n").length, 1, "stdout ne contient que le code à évaluer");
    assert.equal(loadedKeys(), 1);
    const second = launch();
    assert.deepEqual(agentOf(second), agentOf(first));
    assert.equal(second.stderr, "");
  });

  // Régression 1.0.0 : la commande installée par npm ne faisait rien du tout
  it("fonctionne via un lien symbolique, comme installée par npm", { skip: isWindows }, () => {
    createKey("id_ed25519");
    const link = path.join(home, "ssh-once");
    fs.symlinkSync(BIN, link);
    agentOf(launch([], {}, [link]));
  });

  it("ne démarre qu'un agent quand plusieurs onglets s'ouvrent ensemble", async () => {
    const outputs = await Promise.all(
      Array.from({ length: 6 }, () => new Promise((resolve, reject) => {
        execFile(process.execPath, [BIN], { env }, (error, stdout, stderr) =>
          error ? reject(error) : resolve({ stdout, stderr }));
      })),
    );
    assert.equal(new Set(outputs.map((output) => agentOf(output).SSH_AUTH_SOCK)).size, 1);
  });

  it("charge une clé demandée même si l'agent en a déjà une", () => {
    createKey("id_ed25519");
    const work = createKey("work");
    launch();
    assert.equal(launch([work]).status, 0);
    assert.equal(loadedKeys(), 2);
    assert.equal(launch([work]).stderr, "", "déjà chargée : rien à faire");
    createKey("perso");
    launch(["--all", "--lifetime", "1h"]);
    assert.equal(loadedKeys(), 3);
  });

  it("lit la partie publique sans fichier .pub", () => {
    const key = createKey("solo");
    const expected = fs.readFileSync(`${key}.pub`, "utf8").split(" ")[1];
    fs.rmSync(`${key}.pub`);
    assert.equal(publicBlob(key), expected);
  });

  it("remplace un agent disparu", () => {
    fs.writeFileSync(
      path.join(home, ".ssh", "agent.env"),
      `SSH_AUTH_SOCK=/tmp/gone/agent.1; export SSH_AUTH_SOCK;\nSSH_AGENT_PID=${process.pid}; export SSH_AGENT_PID;\n`,
    );
    assert.match(launch(["stop"]).stderr, /No agent running/, "ne tue pas un PID recyclé");
    assert.notEqual(agentOf(launch()).SSH_AUTH_SOCK, "/tmp/gone/agent.1");
  });

  it("adopte l'agent déjà présent dans l'environnement", { skip: isWindows }, () => {
    const existing = agentOf(launch());
    fs.rmSync(path.join(home, ".ssh", "agent.env"));
    assert.equal(
      agentOf(launch([], { SSH_AUTH_SOCK: existing.SSH_AUTH_SOCK })).SSH_AUTH_SOCK,
      existing.SSH_AUTH_SOCK,
    );
    spawnSync(resolveSshBinary("ssh-agent", "unix") ?? "true", ["-k"], { env: { ...env, ...existing } });
  });

  it("relie le shell même si la clé est introuvable ou illisible", () => {
    const missing = launch([path.join(home, "nope")]);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /Key not found/);
    assert.match(launch(["statsu"]).stderr, /Unknown command or key/);
    agentOf(missing);
    fs.writeFileSync(path.join(home, ".ssh", "id_rsa"), "cassée", { mode: 0o600 });
    const broken = launch();
    assert.equal(broken.status, 1);
    agentOf(broken);
  });

  it("explique quoi faire quand OpenSSH est absent", { skip: isWindows }, () => {
    const result = launch([], { PATH: home });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /was not found\. Install/);
    assert.doesNotMatch(result.stderr, /\n\s+at /, "aucune trace d'exécution");
  });

  it("arrête l'agent", () => {
    launch();
    const result = launch(["stop"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /unset SSH_AUTH_SOCK;/);
    assert.equal(launch(["status"]).status, 1);
  });

  it("diagnostique sans planter", () => {
    createKey("id_ed25519");
    const vars = agentOf(launch());
    const result = launch(["doctor", "--shell", "bash"], vars);
    assert.match(result.stdout, /ok {4}Agent reachable/);
    assert.match(result.stdout, /ok {4}1 key\(s\) loaded/);
  });

  it("s'active dans bash avec init", () => {
    createKey("id_ed25519");
    const first = launch(["init", "bash", "--lifetime", "8h"]);
    assert.equal(first.status, 0);
    assert.match(first.stderr, /this tab too, run: {2}eval "\$\(ssh-once\)"/);
    assert.match(launch(["init", "bash", "--lifetime", "8h"]).stderr, /Already enabled/);
    const name = process.platform === "darwin" ? ".bash_profile" : ".bashrc";
    const file = path.join(home, name);
    if (!isWindows) {
      const bin = path.join(home, "bin");
      fs.mkdirSync(bin);
      fs.symlinkSync(BIN, path.join(bin, "ssh-once"));
      const nodeDir = path.dirname(process.execPath);
      const options = {
        env: { ...env, PATH: [bin, nodeDir, env.PATH].join(path.delimiter) },
        encoding: "utf8",
      };
      const show = '. "$0"; echo "[$SSH_AUTH_SOCK]"';
      assert.match(spawnSync("bash", ["--norc", "-ic", show, file], options).stdout, /\[\/.+\]/);
      // La fonction installée s'efface quand sa sortie est capturée
      const again = '. "$0"; unset SSH_AUTH_SOCK; eval "$(ssh-once)"; echo "[$SSH_AUTH_SOCK]"';
      assert.match(spawnSync("bash", ["--norc", "-ic", again, file], options).stdout, /\[\/.+\]/);
      assert.match(spawnSync("bash", ["-c", show, file], options).stdout, /\[\]/, "inactif hors interactif");
    }
    launch();
    assert.match(launch(["uninit", "bash"]).stderr, /still running/);
    assert.equal(fs.readFileSync(file, "utf8"), "");
  });
});

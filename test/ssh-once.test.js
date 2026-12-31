import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseEnvContent } from "../src/agent.js";
import { isConnected, parseCommand } from "../src/cli.js";
import { bashProfile, editFile, insertBlock, installBlock, removeBlock, snippet } from "../src/init.js";
import { selectKeys } from "../src/keys.js";
import { agentKind, expandHome, toMsysPath, windowsSshDirs } from "../src/platform.js";
import { defaultShell, formatEnv, loginShell } from "../src/shell.js";

function withTempDir(action) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ssh-once-"));
  try {
    return action(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("expandHome", () => {
  it('convertit "~/" et "~" vers le dossier utilisateur', () => {
    assert.equal(expandHome("~/.ssh/id_ed25519"), path.join(os.homedir(), ".ssh", "id_ed25519"));
    assert.equal(expandHome("~"), os.homedir());
  });

  it("résout un chemin relatif en chemin absolu", () => {
    assert.equal(expandHome("./ma_cle"), path.resolve("./ma_cle"));
  });
});

describe("parseEnvContent", () => {
  const expected = { SSH_AUTH_SOCK: "/tmp/ssh-XXXX/agent.1234", SSH_AGENT_PID: "1234" };
  const lines = [
    "SSH_AUTH_SOCK=/tmp/ssh-XXXX/agent.1234; export SSH_AUTH_SOCK;",
    "SSH_AGENT_PID=1234; export SSH_AGENT_PID;",
    "echo Agent pid 1234;",
  ];

  it("lit les formats LF et CRLF", () => {
    assert.deepEqual(parseEnvContent(lines.join("\n")), expected);
    assert.deepEqual(parseEnvContent(lines.join("\r\n")), expected);
  });

  it("lit une valeur entre guillemets", () => {
    assert.deepEqual(
      parseEnvContent(`SSH_AUTH_SOCK='/c/Users/Jean Paul/a.1'; export SSH_AUTH_SOCK;`),
      { SSH_AUTH_SOCK: "/c/Users/Jean Paul/a.1" },
    );
  });

  it("retourne un objet vide si le contenu est invalide", () => {
    assert.deepEqual(parseEnvContent("echo nothing here;"), {});
  });
});

describe("Windows", () => {
  it("choisit l'agent selon le shell", () => {
    assert.equal(agentKind("powershell", "win32"), "windows");
    assert.equal(agentKind("bash", "win32"), "unix");
    assert.equal(agentKind("powershell", "linux"), "unix");
  });

  it("reconnaît PowerShell et Git Bash", () => {
    assert.equal(defaultShell({}, "win32"), "powershell");
    assert.equal(defaultShell({ MSYSTEM: "MINGW64" }, "win32"), "bash");
    assert.equal(loginShell({ SHELL: "/usr/bin/bash.exe", MSYSTEM: "MINGW64" }, "win32"), "bash");
  });

  it("ne confond jamais l'OpenSSH de Windows et celui de Git", () => {
    const env = {
      PATH: "C:\\Windows\\System32\\OpenSSH\\;D:\\Outils\\Git\\cmd",
      ProgramFiles: "C:\\Program Files",
    };
    const git = windowsSshDirs("unix", env);
    assert.ok(git.includes("D:\\Outils\\Git\\usr\\bin"));
    assert.ok(!git.some((dir) => /System32/.test(dir)));
    assert.equal(windowsSshDirs("windows", env)[0], "C:\\Windows\\System32\\OpenSSH");
  });

  it("rétablit les chemins convertis par MSYS", () => {
    assert.equal(toMsysPath("C:/Users/x/agent.1"), "/c/Users/x/agent.1");
    assert.equal(toMsysPath("/tmp/agent.1"), "/tmp/agent.1");
  });
});

describe("formatEnv", () => {
  it("produit la syntaxe de chaque shell", () => {
    const vars = { SSH_AUTH_SOCK: "/tmp/a", SSH_AGENT_PID: null };
    assert.equal(formatEnv(vars, "bash"), "export SSH_AUTH_SOCK='/tmp/a'; unset SSH_AGENT_PID;");
    assert.equal(formatEnv(vars, "fish"), "set -gx SSH_AUTH_SOCK '/tmp/a'; set -e SSH_AGENT_PID;");
    assert.match(formatEnv(vars, "powershell"), /^\$env:SSH_AUTH_SOCK = '\/tmp\/a';/);
  });

  it("neutralise les caractères spéciaux", () => {
    assert.equal(formatEnv({ A: "$(id)'x" }, "bash"), "export A='$(id)'\\''x';");
    assert.equal(formatEnv({ A: "it's" }, "powershell"), "$env:A = 'it''s';");
  });
});

describe("selectKeys", () => {
  const pem = "-----BEGIN OPENSSH PRIVATE KEY-----\n";

  it("préfère le nom standard, puis toute autre clé privée", () =>
    withTempDir((dir) => {
      fs.writeFileSync(path.join(dir, "config"), "Host *\n");
      fs.writeFileSync(path.join(dir, "github"), pem);
      fs.writeFileSync(path.join(dir, "github.pub"), "ssh-ed25519 AAAA");
      assert.deepEqual(selectKeys({}, dir), [path.join(dir, "github")]);
      fs.writeFileSync(path.join(dir, "id_ed25519"), pem);
      assert.deepEqual(selectKeys({}, dir), [path.join(dir, "id_ed25519")]);
      assert.equal(selectKeys({ all: true }, dir).length, 2);
    }));

  it("refuse une clé absente ou publique", () =>
    withTempDir((dir) => {
      const pub = path.join(dir, "k.pub");
      fs.writeFileSync(pub, "ssh-ed25519 AAAA");
      assert.throws(() => selectKeys({ paths: [path.join(dir, "nope")] }), /Key not found/);
      assert.throws(() => selectKeys({ paths: [pub] }), /public key/);
    }));
});

describe("parseCommand", () => {
  it("distingue commandes, clés et options", () => {
    assert.equal(parseCommand(["status"]).command, "status");
    const { command, args, options } = parseCommand(["~/.ssh/work", "-t", "8h"]);
    assert.equal(command, "start");
    assert.deepEqual(args, ["~/.ssh/work"]);
    assert.equal(options.lifetime, "8h");
  });

  it("explique où placer eval", () => {
    assert.throws(() => parseCommand(["eval"]), /it goes first/);
  });

  it("reconnaît un shell déjà relié, même si MSYS a converti le chemin", () => {
    const agent = { SSH_AUTH_SOCK: "/tmp/ssh-x/agent.1", SSH_AGENT_PID: "42" };
    assert.equal(isConnected(null, agent), false);
    assert.equal(isConnected({ SSH_AUTH_SOCK: "/tmp/ssh-x/agent.1" }, agent), true);
    assert.equal(isConnected({ SSH_AUTH_SOCK: "/c/Temp/agent.1", SSH_AGENT_PID: "42" }, agent), true);
    assert.equal(isConnected({ SSH_AUTH_SOCK: "/tmp/autre", SSH_AGENT_PID: "7" }, agent), false);
  });

  it("refuse une option ou une durée inconnue", () => {
    assert.throws(() => parseCommand(["--nope"]), /--help/);
    assert.throws(() => parseCommand(["-t", "bientôt"]), /Invalid lifetime/);
  });
});

describe("init", () => {
  const block = snippet("bash");

  it("est réversible et ne s'ajoute qu'une fois", () => {
    for (const before of ["", "alias a=b\n", "alias a=b\r\nx=1\r\n"]) {
      const once = insertBlock(before, block);
      assert.equal(insertBlock(once, block), once);
      assert.equal(removeBlock(once), before);
    }
  });

  it("remplace le bloc de l'ancien nom launch-ssh", () => {
    const old = "# >>> launch-ssh >>>\nancien\n# <<< launch-ssh <<<\n";
    assert.equal(insertBlock(`alias a=b\n\n${old}`, block), insertBlock("alias a=b\n", block));
    assert.equal(removeBlock(`alias a=b\n\n${old}`), "alias a=b\n");
  });

  it("ne colle pas deux lignes voisines en retirant le bloc", () => {
    assert.equal(removeBlock(`a\n${block}\nb\n`), "a\nb\n");
  });

  it("préserve l'encodage du fichier", () =>
    withTempDir((dir) => {
      const utf8 = path.join(dir, "utf8");
      fs.writeFileSync(utf8, "# é ☕\n");
      installBlock(utf8, snippet("bash", ["/home/zoé/clé"]));
      const content = fs.readFileSync(utf8, "utf8");
      assert.ok(content.startsWith("# é ☕\n"));
      assert.ok(content.includes("'/home/zoé/clé'"));

      const utf16 = path.join(dir, "utf16");
      const original = Buffer.from("\uFEFF# é\r\n", "utf16le");
      fs.writeFileSync(utf16, original);
      installBlock(utf16, snippet("powershell"));
      assert.ok(fs.readFileSync(utf16, "utf16le").includes("Get-Command"));
      editFile(utf16, removeBlock);
      assert.deepEqual(fs.readFileSync(utf16), original);
    }));

  it("choisit le fichier réellement lu par bash", () =>
    withTempDir((dir) => {
      const file = (name) => path.join(dir, name);
      assert.equal(bashProfile(dir, "linux"), file(".bashrc"));
      assert.equal(bashProfile(dir, "win32"), file(".bashrc"));
      assert.equal(bashProfile(dir, "darwin"), file(".bash_profile"));
      // Créer .bash_profile ferait ignorer un .profile existant
      fs.writeFileSync(file(".profile"), "");
      assert.equal(bashProfile(dir, "darwin"), file(".profile"));
    }));
});

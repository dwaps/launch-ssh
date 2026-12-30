import { describe, it } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { expandHome, parseEnvContent, findSshKey } from "../index.js";

describe("expandHome", () => {
  it('convertit "~/" vers le dossier utilisateur', () => {
    const expected = path.join(os.homedir(), ".ssh", "id_ed25519");
    assert.equal(expandHome("~/.ssh/id_ed25519"), expected);
  });

  it('convertit "~" seul vers le dossier utilisateur', () => {
    assert.equal(expandHome("~"), os.homedir());
  });

  it("résout un chemin relatif en chemin absolu", () => {
    assert.equal(expandHome("./ma_cle"), path.resolve("./ma_cle"));
  });
});

describe("parseEnvContent", () => {
  it("extrait SSH_AUTH_SOCK et SSH_AGENT_PID (format LF)", () => {
    const sample = [
      "SSH_AUTH_SOCK=/tmp/ssh-XXXX/agent.1234; export SSH_AUTH_SOCK;",
      "SSH_AGENT_PID=1234; export SSH_AGENT_PID;",
      "echo Agent pid 1234;",
    ].join("\n");

    assert.deepEqual(parseEnvContent(sample), {
      SSH_AUTH_SOCK: "/tmp/ssh-XXXX/agent.1234",
      SSH_AGENT_PID: "1234",
    });
  });

  it("gère les retours à la ligne Windows (CRLF)", () => {
    const sample =
      "SSH_AUTH_SOCK=/tmp/ssh-win/agent.5678; export SSH_AUTH_SOCK;\r\n" +
      "SSH_AGENT_PID=5678; export SSH_AGENT_PID;\r\n";

    assert.deepEqual(parseEnvContent(sample), {
      SSH_AUTH_SOCK: "/tmp/ssh-win/agent.5678",
      SSH_AGENT_PID: "5678",
    });
  });

  it("retourne un objet vide si le contenu est invalide", () => {
    assert.deepEqual(parseEnvContent("echo nothing here;"), {});
  });
});

describe("findSshKey", () => {
  it("trouve une clé explicite passée en argument si elle existe", () => {
    const tmpFile = path.join(os.tmpdir(), `fake_key_${Date.now()}`);
    fs.writeFileSync(tmpFile, "fake-key");
    try {
      assert.equal(findSshKey(tmpFile), tmpFile);
    } finally {
      fs.unlinkSync(tmpFile);
    }
  });

  it("retourne une chaîne ou null lors de la recherche automatique", () => {
    const detected = findSshKey(undefined);
    assert.ok(detected === null || typeof detected === "string");
  });
});

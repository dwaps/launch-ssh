import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { UserError } from "./log.js";
import { expandHome } from "./platform.js";

// Noms de clés standards recherchés par ordre de priorité
const DEFAULT_KEY_NAMES = [
  "id_ed25519",
  "id_ecdsa",
  "id_rsa",
  "id_dsa",
  "id_ed25519_sk",
  "id_ecdsa_sk",
];

export function sshDir() {
  return path.join(os.homedir(), ".ssh");
}

function isPrivateKey(filePath) {
  try {
    if (!fs.statSync(filePath).isFile()) return false;
    const fd = fs.openSync(filePath, "r");
    try {
      const head = Buffer.alloc(64);
      const length = fs.readSync(fd, head, 0, head.length, 0);
      return /^-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(
        head.toString("latin1", 0, length),
      );
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

// Toutes les clés privées de ~/.ssh, quel que soit leur nom
export function listPrivateKeys(dir = sshDir()) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .sort()
    .map((name) => path.join(dir, name))
    .filter(isPrivateKey);
}

// Clés à charger : arguments -> --all -> premier nom standard -> toute autre clé
export function selectKeys({ paths = [], all = false } = {}, dir = sshDir()) {
  if (paths.length > 0) {
    return paths.map((item) => {
      const keyPath = expandHome(item);
      if (!fs.existsSync(keyPath)) {
        // Un simple mot est plus souvent une commande mal tapée qu'un fichier
        throw new UserError(
          /^[\w-]+$/.test(item)
            ? `Unknown command or key: "${item}". Run "ssh-once --help" for usage.`
            : `Key not found: ${keyPath}`,
        );
      }
      if (/\.pub$/i.test(keyPath)) {
        throw new UserError(
          `${keyPath} is a public key. Pass the private key (same name without .pub).`,
        );
      }
      return keyPath;
    });
  }
  if (!all) {
    for (const name of DEFAULT_KEY_NAMES) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return [candidate];
    }
  }
  return listPrivateKeys(dir);
}

// Partie publique (base64) d'une clé, lue sans jamais demander la passphrase.
// Retourne null si elle n'est pas lisible (ancien format PEM sans fichier .pub).
export function publicBlob(keyPath) {
  try {
    const content = fs.readFileSync(keyPath, "utf8");
    const match = content.match(
      /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]+?)-----END/,
    );
    if (match) {
      const data = Buffer.from(match[1], "base64");
      let offset = "openssh-key-v1\0".length;
      const readString = () => {
        const length = data.readUInt32BE(offset);
        const start = offset + 4;
        offset = start + length;
        return data.subarray(start, offset);
      };
      readString(); // chiffrement
      readString(); // dérivation de clé
      readString(); // options de dérivation
      offset += 4; // nombre de clés
      return readString().toString("base64");
    }
    return fs.readFileSync(`${keyPath}.pub`, "utf8").trim().split(/\s+/)[1] ?? null;
  } catch {
    return null;
  }
}

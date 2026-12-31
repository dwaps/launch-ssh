import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Convertit "~/" en chemin absolu
export function expandHome(filePath) {
  if (!filePath) return filePath;
  if (filePath === "~") return os.homedir();
  if (filePath.startsWith("~/") || filePath.startsWith("~\\")) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  return path.resolve(filePath);
}

// Deux agents incompatibles coexistent sous Windows :
// - "windows" : le service OpenSSH de Windows, joint par un canal nommé
// - "unix"    : l'agent de Git Bash, joint par un socket, comme sur macOS et Linux
export function agentKind(shell, platform = process.platform) {
  return platform === "win32" && shell === "powershell" ? "windows" : "unix";
}

// Dossiers où chercher les binaires OpenSSH sous Windows, par ordre de priorité
export function windowsSshDirs(kind, env = process.env) {
  const join = path.win32.join;
  const pathDirs = (env.PATH ?? env.Path ?? "")
    .split(";")
    .map((dir) => dir.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
  // "System32\OpenSSH" ou "Program Files\OpenSSH" : version Windows
  const isNative = (dir) => /[\\/]openssh[\\/]?$/i.test(dir);
  const root = env.SystemRoot ?? "C:\\Windows";

  if (kind === "windows") {
    return [
      join(root, "System32", "OpenSSH"),
      join(root, "Sysnative", "OpenSSH"), // Node 32 bits
      join(env.ProgramFiles ?? "C:\\Program Files", "OpenSSH"),
      ...pathDirs.filter(isNative),
    ];
  }

  const gitRoots = [
    env.ProgramFiles && join(env.ProgramFiles, "Git"),
    env["ProgramFiles(x86)"] && join(env["ProgramFiles(x86)"], "Git"),
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, "Programs", "Git"),
    env.USERPROFILE && join(env.USERPROFILE, "scoop", "apps", "git", "current"),
    "C:\\Program Files\\Git",
  ].filter(Boolean);

  return [
    ...pathDirs.filter((dir) => !isNative(dir)),
    // git.exe vit dans Git\cmd ou Git\bin, OpenSSH dans Git\usr\bin
    ...pathDirs
      .filter((dir) => /[\\/](cmd|bin)[\\/]?$/i.test(dir))
      .map((dir) => join(dir, "..", "usr", "bin")),
    ...gitRoots.map((dir) => join(dir, "usr", "bin")),
  ];
}

// Résout ssh, ssh-add, ssh-agent. Retourne null si introuvable.
export function resolveSshBinary(name, kind) {
  const isWindows = process.platform === "win32";
  const dirs = isWindows
    ? windowsSshDirs(kind)
    : (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, isWindows ? `${name}.exe` : name);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

// MSYS convertit les variables d'environnement en chemins Windows avant de lancer
// Node : "C:/Users/x" redevient "/c/Users/x", lisible par tous les outils de Git Bash.
export function toMsysPath(filePath) {
  const match = filePath.match(/^([A-Za-z]):[\\/](.*)$/);
  if (!match) return filePath;
  return `/${match[1].toLowerCase()}/${match[2].replace(/\\/g, "/")}`;
}

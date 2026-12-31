import path from "node:path";
import { UserError } from "./log.js";

export const SHELLS = ["bash", "zsh", "fish", "powershell"];

export function normalizeShell(name) {
  const shell = name === "pwsh" ? "powershell" : name === "sh" ? "bash" : name;
  if (!SHELLS.includes(shell)) {
    throw new UserError(
      `Unsupported shell "${name}". Use one of: ${SHELLS.join(", ")}.`,
    );
  }
  return shell;
}

// Syntaxe à produire quand --shell est absent
export function defaultShell(env = process.env, platform = process.platform) {
  const isMsys = Boolean(env.MSYSTEM || env.SHELL);
  return platform === "win32" && !isMsys ? "powershell" : "bash";
}

// Shell à configurer avec "launch-ssh init" quand rien n'est précisé
export function loginShell(env = process.env, platform = process.platform) {
  if (defaultShell(env, platform) === "powershell") return "powershell";
  const name = path.posix.basename(
    (env.SHELL ?? "bash").replace(/\\/g, "/"),
    ".exe",
  );
  return normalizeShell(name);
}

export function quote(value, shell) {
  if (shell === "powershell") return `'${value.replace(/'/g, "''")}'`;
  if (shell === "fish") {
    return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  }
  return `'${value.replace(/'/g, "'\\''")}'`;
}

// Code à évaluer : une valeur null supprime la variable
export function formatEnv(vars, shell) {
  return Object.entries(vars)
    .map(([name, value]) => {
      if (value === null) {
        if (shell === "powershell") {
          return `Remove-Item Env:${name} -ErrorAction SilentlyContinue;`;
        }
        return shell === "fish" ? `set -e ${name};` : `unset ${name};`;
      }
      if (shell === "powershell") return `$env:${name} = ${quote(value, shell)};`;
      if (shell === "fish") return `set -gx ${name} ${quote(value, shell)};`;
      return `export ${name}=${quote(value, shell)};`;
    })
    .join(" ");
}

// Commande à taper pour relier le shell courant à l'agent
export function evalCommand(shell, command = "launch-ssh") {
  if (shell === "fish") return `${command} --shell fish | source`;
  if (shell === "powershell") {
    return `${command} --shell powershell | Out-String | Invoke-Expression`;
  }
  return `eval "$(${command})"`;
}

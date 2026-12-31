import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { UserError } from "./log.js";
import { quote } from "./shell.js";

const START = "# >>> ssh-once >>>";
const END = "# <<< ssh-once <<<";

// Arguments dont la sortie est destinée à l'humain : ne jamais l'évaluer
const PLAIN_ARGS = [
  "init", "uninit", "status", "doctor", "test",
  "-h", "--help", "-v", "--version", "-s", "--shell",
];

// Bloc ajouté au fichier de démarrage du shell. Sans effet si le shell n'est pas
// interactif (scp, rsync, scripts) ou si ssh-once a été désinstallé.
//
// Il définit aussi une fonction ssh-once : exécutée par le shell lui-même, elle peut
// le relier à l'agent sans eval. Si la sortie est capturée, elle s'efface devant la
// commande, pour que eval "$(ssh-once)" continue de fonctionner.
export function snippet(shell, args = [], platform = process.platform) {
  const options = args.map((arg) => ` ${quote(arg, shell)}`).join("");
  return [START, ...BODIES[shell](options, platform), END].join("\n");
}

const posixBody = (shell) => (options) => [
  "case $- in *i*)",
  "  if command -v ssh-once >/dev/null 2>&1; then",
  "    ssh-once() {",
  "      local arg code output",
  '      [ -t 1 ] || { command ssh-once "$@"; return; }',
  '      for arg in "$@"; do',
  '        case "$arg" in',
  `          ${PLAIN_ARGS.join("|")}) command ssh-once "$@"; return ;;`,
  "        esac",
  "      done",
  `      output="$(SSH_ONCE_WRAPPER=1 command ssh-once --shell ${shell} "$@")"`,
  "      code=$?",
  '      eval "$output"',
  "      return $code",
  "    }",
  `    eval "$(command ssh-once --shell ${shell}${options})"`,
  "  fi ;;",
  "esac",
];

const BODIES = {
  bash: posixBody("bash"),
  zsh: posixBody("zsh"),
  fish: (options) => [
    "if status is-interactive; and command -q ssh-once",
    "  function ssh-once",
    `    if not isatty stdout; or string match -qr -- '^(${PLAIN_ARGS.join("|")})$' $argv`,
    "      command ssh-once $argv",
    "    else",
    "      env SSH_ONCE_WRAPPER=1 ssh-once --shell fish $argv | source",
    "    end",
    "  end",
    `  command ssh-once --shell fish${options} | source`,
    "end",
  ],
  powershell: (options, platform) => {
    // .cmd (npm) ou .exe (Volta, Bun...) évitent le script .ps1, bloqué par certaines
    // stratégies d'exécution
    const names = platform === "win32" ? "ssh-once.cmd, ssh-once.exe" : "ssh-once";
    const find = `Get-Command ${names} -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1`;
    return [
      `if (${find}) {`,
      "  function ssh-once {",
      `    $command = ${find}`,
      `    $plain = ${PLAIN_ARGS.map((arg) => `'${arg}'`).join(", ")}`,
      "    if ($args | Where-Object { $plain -contains $_ }) { & $command @args; return }",
      "    $env:SSH_ONCE_WRAPPER = '1'",
      "    try { $code = & $command --shell powershell @args | Out-String }",
      "    finally { Remove-Item Env:SSH_ONCE_WRAPPER }",
      "    if ($code.Trim()) { Invoke-Expression $code }",
      "  }",
      `  $sshOnce = & (${find}) --shell powershell${options} | Out-String`,
      "  if ($sshOnce.Trim()) { Invoke-Expression $sshOnce }",
      "}",
    ];
  },
};

// Le bloc de l'ancien nom, launch-ssh, est reconnu pour être remplacé ou retiré
const BLOCK =
  /(?:(?<=\n)\r?\n)?# >>> (ssh-once|launch-ssh) >>>[\s\S]*?# <<< \1 <<<(?:\r?\n)?/g;

export function removeBlock(content) {
  return content.replace(BLOCK, "");
}

export function insertBlock(content, block) {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  let base = removeBlock(content);
  if (base && !base.endsWith("\n")) base += eol;
  const separator = base ? eol : "";
  return base + separator + block.replace(/\n/g, eol) + eol;
}

function firstExisting(dir, names) {
  return names
    .map((name) => path.join(dir, name))
    .find((file) => fs.existsSync(file));
}

export function bashProfile(home = os.homedir(), platform = process.platform) {
  const bashrc = path.join(home, ".bashrc");
  if (platform === "linux") return bashrc;
  const login = firstExisting(home, [".bash_profile", ".bash_login", ".profile"]);
  // Les terminaux macOS et Git Bash ouvrent un shell de connexion, qui ne lit
  // .bashrc que si le profil le demande
  if (login) {
    const loadsBashrc =
      fs.existsSync(bashrc) && fs.readFileSync(login, "latin1").includes(".bashrc");
    return loadsBashrc ? bashrc : login;
  }
  // Git Bash crée lui-même un .bash_profile qui charge .bashrc
  return platform === "win32" ? bashrc : path.join(home, ".bash_profile");
}

// Windows PowerShell 5 et PowerShell 7 ont chacun leur profil, parfois dans
// OneDrive : on leur demande le chemin plutôt que de le deviner
function powershellProfiles() {
  const script =
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8; " +
    "$PROFILE.CurrentUserAllHosts; " +
    "if ($env:OS -eq 'Windows_NT') { Get-ExecutionPolicy } else { 'RemoteSigned' }";
  // Lancé depuis PowerShell 7, Windows PowerShell 5 hériterait de ses modules,
  // qu'il ne sait pas charger : il doit reconstruire lui-même cette variable
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath"),
  );
  const profiles = [];
  for (const command of ["pwsh", "powershell"]) {
    const result = spawnSync(
      command,
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { env, encoding: "utf8", windowsHide: true, timeout: 60_000 },
    );
    if (result.status !== 0) continue;
    const [file, policy] = result.stdout.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    if (file) {
      profiles.push({ file, blocked: /^(Restricted|AllSigned)$/.test(policy?.trim()) });
    }
  }
  if (profiles.length === 0) throw new UserError("PowerShell was not found.");
  return profiles;
}

export function profilesFor(shell) {
  const home = os.homedir();
  switch (shell) {
    case "zsh":
      return [{ file: path.join(process.env.ZDOTDIR || home, ".zshrc") }];
    case "fish": {
      const config = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
      return [{ file: path.join(config, "fish", "config.fish") }];
    }
    case "powershell":
      return powershellProfiles();
    default:
      return [{ file: bashProfile() }];
  }
}

// Modifie un fichier sans toucher à son encodage : latin1 restitue chaque octet
// à l'identique (UTF-8 compris), seul l'UTF-16 de PowerShell 5 est à part
export function editFile(file, transform) {
  const raw = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.alloc(0);
  const encoding = raw[0] === 0xff && raw[1] === 0xfe ? "utf16le" : "latin1";
  const before = raw.toString(encoding);
  const after = transform(before);
  if (after === before) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, after, encoding);
  return true;
}

export function hasBlock(file) {
  if (!fs.existsSync(file)) return false;
  let found = false;
  editFile(file, (content) => {
    found = content.includes(START);
    return content;
  });
  return found;
}

// Le contenu passe par latin1 : les accents du bloc (chemin de clé) doivent déjà
// être des octets UTF-8, sauf dans un fichier UTF-16
export function installBlock(file, block) {
  return editFile(file, (content) => {
    const isUtf16 = content.charCodeAt(0) === 0xfeff;
    const encoded = isUtf16 ? block : Buffer.from(block, "utf8").toString("latin1");
    return insertBlock(content, encoded);
  });
}

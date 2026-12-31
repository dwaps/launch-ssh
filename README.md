# ssh-once

**Type your SSH passphrase once. Not once per terminal tab.**

`ssh-once` keeps a single `ssh-agent` for all your terminal tabs and loads your key into it, on **Windows**, **macOS** and **Linux**. One command to set up, zero dependencies.

It does not open SSH connections: it looks after the agent that `ssh` and `git` use to find your key.

## Quick start

```bash
npm install -g ssh-once
ssh-once init
```

To use it in the tab you are in, also run `eval "$(ssh-once)"`, this one time only.

Open a new tab: you are asked for your passphrase the first time, and never again while the agent is running.

`init` detects your shell and adds a small block to its startup file. The block also lets you type `ssh-once` or `ssh-once stop` to connect or disconnect the current tab, without `eval`. You can also name the shell: `ssh-once init zsh`. Preview the block with `--print`, remove it with `ssh-once uninit`.

## Why?

`eval "$(ssh-agent -s)"` ties the agent to one shell session. Every new tab starts another agent and asks for your passphrase again.

`ssh-once` finds an agent that is already running (its own, or the one from macOS, your Linux desktop or a forwarded SSH session) and only starts one if there is none.

## Supported shells

| System | Shells | Agent used |
| --- | --- | --- |
| macOS, Linux, WSL | bash, zsh, fish, PowerShell | `ssh-agent` |
| Windows, Git Bash | bash | `ssh-agent` from Git for Windows |
| Windows, PowerShell | Windows PowerShell 5, PowerShell 7 | Windows `ssh-agent` service |

<details>
<summary>Windows PowerShell: one-time setup</summary>

The Windows agent is a service, disabled by default. Enable it once, in PowerShell **as administrator**:

```powershell
Get-Service ssh-agent | Set-Service -StartupType Automatic -PassThru | Start-Service
```

Git for Windows ships its own `ssh`, which cannot see that service. If you use Git from PowerShell:

```powershell
git config --global core.sshCommand "C:/Windows/System32/OpenSSH/ssh.exe"
```

This setting also applies to Git inside Git Bash, so choose the shell you use Git from.

</details>

## Commands

| Command | What it does |
| --- | --- |
| `ssh-once init [shell] [keys...]` | Enable it in every new tab |
| `ssh-once uninit [shell]` | Undo `init` |
| `ssh-once [keys...]` | Start or reuse the agent, and load your keys |
| `ssh-once status` | Show the agent and its loaded keys |
| `ssh-once doctor` | Find out what is wrong, and how to fix it |
| `ssh-once test [host]` | Check that GitHub, or another host, accepts your key |
| `ssh-once stop` | Stop the agent and forget its keys |

| Option | What it does |
| --- | --- |
| `-a`, `--all` | Load every private key found in `~/.ssh` |
| `-t`, `--lifetime 8h` | Forget the keys after a delay (not supported by the Windows service) |
| `-k`, `--keychain` | Remember the passphrase in the macOS Keychain, even after a reboot |
| `-s`, `--shell fish` | Choose the output syntax |

Options given to `init` are kept for every new tab:

```bash
ssh-once init --all --lifetime 8h
ssh-once init zsh ~/.ssh/work ~/.ssh/github
```

## Without `init`

A program cannot change the environment of the shell that runs it, so its output must be evaluated:

```bash
eval "$(ssh-once)"                                             # bash, zsh, Git Bash
ssh-once --shell fish | source                                 # fish
ssh-once --shell powershell | Out-String | Invoke-Expression   # PowerShell
```

## Which key is loaded?

1. The keys you name, or every key with `--all`
2. Otherwise nothing more, if the agent already holds a key
3. Otherwise the first standard key in `~/.ssh` (`id_ed25519`, `id_ecdsa`, `id_rsa`...)
4. Otherwise any other private key in `~/.ssh`

## Security

- Your passphrase is read by OpenSSH's own `ssh-add`. `ssh-once` never sees it.
- Only the agent's socket path and process ID are saved, in `~/.ssh/agent.env`, readable by you alone on macOS and Linux.
- No dependencies, no install script, no telemetry. The only network access is `ssh-once test`, when you run it.

## Requirements

- **Node.js** `>= 18.3`
- **OpenSSH**, already included in macOS, most Linux distributions, Windows and Git for Windows

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a Pull Request or an Issue.

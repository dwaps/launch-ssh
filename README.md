# launch-ssh

Start or reuse a single `ssh-agent` process across multiple terminal tabs (**Windows Git Bash**, **macOS**, and **Linux**).  
Stop re-entering your SSH passphrase every time you open a new terminal tab.

## Why?

By default, running `eval "$(ssh-agent -s)"` in a terminal binds the agent strictly to that shell session. Every new tab spawns an isolated agent and asks for your passphrase again.

`launch-ssh` stores the active agent metadata (`SSH_AUTH_SOCK` and `SSH_AGENT_PID`) in `~/.ssh/agent.env` so subsequent terminal tabs automatically reuse the same running agent.

## Requirements

- **Node.js** `>= 18.0.0`
- **OpenSSH** (`ssh-agent` and `ssh-add` available in your `PATH`, or bundled with Git Bash on Windows)

## Installation

### Run directly with `npx`

```bash
npx launch-ssh
```

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a Pull Request or an Issue.

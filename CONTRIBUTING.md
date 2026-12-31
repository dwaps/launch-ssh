# Contributing to launch-ssh

Thank you for your interest in contributing to **launch-ssh**!

Whether you want to report a bug, suggest a feature, improve the documentation, or submit code, your help is welcome.

## Reporting Bugs & Suggesting Features

Before opening a new issue, please check existing issues to avoid duplicates.

- **Bug reports:** include your OS, Node.js version, the command you ran, the expected behavior, and the actual output or error message.
- **Feature requests:** describe the problem you are trying to solve and how the feature would help.

## Development Setup

1. **Fork** the repository on GitHub.
2. **Clone** your fork locally:
   ```bash
   git clone https://github.com/<your-username>/launch-ssh.git
   cd launch-ssh
   ```
3. **Create a branch** from `main` following the naming convention below.

## Branch Naming

Create your branch from `main` using lowercase `kebab-case` with one of these prefixes:

- `feat/<short-description>` — new feature
- `fix/<short-description>` — bug fix
- `docs/<short-description>` — documentation only
- `refactor/<short-description>` — code restructuring without behavior change
- `chore/<short-description>` — maintenance, CI, tooling

If your PR addresses an existing issue, you can include its number (e.g., `fix/12-windows-path`).

## Running Tests

`launch-ssh` has **zero external dependencies** and uses Node.js's built-in test runner (`node:test`). You do not need to run `npm install`.

Make sure you have **Node.js >= 18.3** installed, then run:

```bash
npm test
```

## Coding Standards

- Stick to **native Node.js modules** (`node:child_process`, `node:fs`, `node:os`, `node:path`, `node:url`, `node:util`). Do **not** add external dependencies.
- Keep **cross-platform compatibility** in mind (**Ubuntu**, **macOS**, **Windows**). Avoid shell-specific commands or hardcoded path separators.
- Follow [Conventional Commits](https://www.conventionalcommits.org/) for your commit messages (e.g., `fix: ...`, `feat: ...`, `chore: ...`, `docs: ...`).
- Keep changes focused: **one fix or feature per Pull Request**.

## Versioning

Do **not** bump the version in `package.json` or create Git tags in your Pull Request. Versioning follows [Semantic Versioning](https://semver.org/) and is managed exclusively by the maintainer during releases.

## Submitting a Pull Request

1. Ensure all tests pass locally with `npm test`.
2. Add or update tests if you are fixing a bug or changing behavior.
3. Commit and push your branch to your fork.
4. Open a Pull Request against the `main` branch with a clear description of what changed and why.
5. Wait for the CI checks (**Ubuntu**, **macOS**, **Windows** on Node.js **18**, **20**, **22**, and **24**) to pass.

## License

By contributing to **launch-ssh**, you agree that your contributions will be licensed under the same license as the project.

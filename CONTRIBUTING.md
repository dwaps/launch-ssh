Contributing to launch-ssh

Thank you for your interest in contributing to launch-ssh!

Whether you want to report a bug, suggest a feature, improve the documentation, or submit code, your help is welcome.

Reporting Bugs & Suggesting Features

Before opening a new issue, please check existing issues to avoid duplicates.

Bug reports: include your OS, Node.js version, the command you ran, the expected behavior, and the actual output or error message.
Feature requests: describe the problem you are trying to solve and how the feature would help.
Development Setup
Fork the repository on GitHub.
Clone your fork locally:
git clone [https://github.com/](https://github.com/)<your-username>/launch-ssh.git
cd launch-ssh
Create a branch from main following the naming convention below.
Branch Naming

Create your branch from main using lowercase kebab-case with one of these prefixes:

feat/<short-description> — new feature
fix/<short-description> — bug fix
docs/<short-description> — documentation only
refactor/<short-description> — code restructuring without behavior change
chore/<short-description> — maintenance, CI, tooling

If your PR addresses an existing issue, you can include its number (e.g., fix/12-windows-path).

Running Tests

launch-ssh has zero external dependencies and uses Node.js's built-in test runner (node:test). You do not need to run npm install.

Make sure you have Node.js >= 18 installed, then run:

npm test

Coding Standards
Stick to native Node.js modules (node:child_process, node:fs, node:os, node:path, node:url). Do not add external dependencies.
Keep cross-platform compatibility in mind (Ubuntu, macOS, Windows). Avoid shell-specific commands or hardcoded path separators.
Follow Conventional Commits for your commit messages (e.g., fix: ..., feat: ..., chore: ..., docs: ...).
Keep changes focused: one fix or feature per Pull Request.
Versioning

Do not bump the version in package.json or create Git tags in your Pull Request. Versioning follows Semantic Versioning and is managed exclusively by the maintainer during releases.

Submitting a Pull Request
Ensure all tests pass locally with npm test.
Add or update tests if you are fixing a bug or changing behavior.
Commit and push your branch to your fork.
Open a Pull Request against the main branch with a clear description of what changed and why.
Wait for the CI checks (Ubuntu, macOS, Windows on Node.js 18, 20, and 22) to pass.
License

By contributing to launch-ssh, you agree that your contributions will be licensed under the same license as the project.

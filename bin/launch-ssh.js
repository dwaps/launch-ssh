#!/usr/bin/env node
// Point d'entrée dédié : npm l'installe via un lien symbolique sur macOS et Linux,
// il ne faut donc jamais conditionner l'exécution à une comparaison de chemins.
import { run } from "../src/cli.js";

process.exitCode = run(process.argv.slice(2));

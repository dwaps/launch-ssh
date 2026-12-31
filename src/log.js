// Tout message destiné à l'humain part sur stderr : stdout est réservé au code
// évalué par le shell (eval "$(launch-ssh)").
export function log(message) {
  process.stderr.write(`[launch-ssh] ${message}\n`);
}

// Erreur attendue : affichée sans trace d'exécution
export class UserError extends Error {}

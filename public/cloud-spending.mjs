/**
 * (0.6.650) The amount at the right of « Cloud » in the settings (parametres-prompt-claude-code.md, étape 1): what
 * was spent this month, in dollars, always shown, « 0,00 $ » while nothing was, even without any account. Léo:
 * beside the word Cloud, it says that paid models are there before anything was bought.
 *
 * One function gives it. Nothing reads a spending yet: the accounts (étape 7) will give `spentThisMonth` its answer.
 */
export async function spentThisMonth() {
  return 0;
}
/** « 0,00 $ », « 6,60 $ », « 1 204,10 $ »: the French way, in dollars (the services bill in dollars). */
export function dollars(amount) {
  const value = Number.isFinite(amount) && amount > 0 ? amount : 0;
  return value.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $';
}
/** The amount of the month as the tab shows it. */
export async function cloudAmount() {
  try {
    return dollars(await spentThisMonth());
  } catch {
    return dollars(0);
  }
}

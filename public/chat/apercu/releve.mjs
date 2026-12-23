/**
 * Le relevé d'une maquette, tel que le modèle l'a lu (`moodix_outils::apercu::releve`), dit en français : une ligne par
 * défaut, avec celle du fichier. Une ligne qui n'a pas une de ces formes reste telle quelle.
 */
const DEFAUTS = [
  [/^script error: (.*)$/, quoi => `erreur de script : ${quoi}`],
  [/^not loaded: (.*) \(no network and no other file here: put it inline\)$/, quoi => `pas chargé : ${quoi}`],
  [/^the page is (\d+) px taller than the screen and cannot scroll$/, px => `dépasse l’écran de ${px} px en bas, sans défiler`],
  [/^goes (\d+) px past the right edge of the screen$/, px => `dépasse l’écran de ${px} px à droite`],
  [/^text goes (\d+) px out of its box$/, px => `le texte sort de sa boîte de ${px} px`],
  [/^text cut off by (\d+) px$/, px => `texte coupé de ${px} px`],
  [/^low contrast: ([\d.]+):1 instead of ([\d.]+):1, (#\w+) on (#\w+)$/, (eu, voulu, encre, fond) => `contraste trop faible : ${eu.replace('.', ',')} au lieu de ${voulu.replace('.', ',')} (${encre} sur ${fond})`],
  [/^text too small: (\d+) px$/, px => `texte trop petit : ${px} px`],
];
const TETES = [
  [/ is shown to the user, but not checked: no Moodix page is open to draw it\.$/, 'Pas vérifiée : aucune page de Moodix n’était ouverte.'],
  [/ is shown to the user, but not checked: the Moodix window is minimized or hidden\.$/, 'Pas vérifiée : la fenêtre de Moodix était réduite ou cachée.'],
  [/ is shown to the user, but not checked: the Moodix page did not answer in time\.$/, 'Pas vérifiée : la page de Moodix n’a pas répondu.'],
  [/ was stopped: its script never ends \(an infinite loop\)\. .*$/, 'Arrêtée : son script tournait sans fin.'],
  [/ was closed: it tries to open another page \(.*$/, 'Arrêtée : elle a voulu ouvrir une autre page.'],
  [/^No layout problem found\./, 'Aucun défaut.'],
];

/** `- line 42: <button.cta> "Commencer" text cut off by 18 px (+2 alike)`, en français. */
function defautDit(ligne) {
  const lu = /^- (?:line (\d+): )?(?:<([^>]*)> )?(?:"([^"]*)" )?(.*?)(?: \(\+(\d+) alike\))?$/.exec(ligne);
  if (!lu) return null;
  const [, rang, quoi, texte, mal, autres] = lu;
  for (const [forme, dire] of DEFAUTS) {
    const trouve = forme.exec(mal);
    if (!trouve) continue;
    const ou = [rang && `ligne ${rang}`, texte ? `« ${texte} »` : quoi].filter(Boolean).join(', ');
    return `${ou ? `${ou} : ` : ''}${dire(...trouve.slice(1))}${autres ? ` (et ${autres} de plus)` : ''}`;
  }
  return null;
}

/** En lignes de journal : `[[sorte, texte], …]`. */
export function releveDit(resultat) {
  const lignes = [];
  for (const ligne of String(resultat ?? '').split('\n')) {
    const tete = TETES.find(([forme]) => forme.test(ligne))?.[1],
      reste = /^- and (\d+) smaller ones$/.exec(ligne)?.[1],
      defaut = defautDit(ligne);
    if (/ is shown to the user\.$/.test(ligne) || /^\d+ problems? found:/.test(ligne)) continue;
    if (tete) lignes.push(['discret', tete]);
    else if (reste) lignes.push(['discret', `${reste} de moindre importance.`]);
    else lignes.push(['', defaut ?? ligne]);
  }
  return lignes;
}

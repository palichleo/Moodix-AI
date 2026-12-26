/**
 * Ce qu'on lit en ouvrant une ligne de la trace, en blocs que `puits.mjs` dessine :
 *   prose     `{paragraphes}`                        une réflexion, une raison
 *   journal   `{lignes: [[sorte, texte], …]}`        une commande et sa sortie, un fichier lu, ce qui change dans un fichier
 *   page      `{titre, adresse, blocs}`              une page du web
 *   sites     `{sites: [{site, titre, adresse, blocs}]}`   ce qu'une recherche a trouvé
 *   jauge     `{compact, vivante}`                   un allègement de la conversation
 *   image     `{image, legende}`                     une image regardée
 *   cle       `{}`                                   la limite gratuite d'Exa : où mettre sa clé
 *   rappel    `{souvenirs}`                          ce que le modèle savait en commençant
 *   souvenir  `{etape}`                              un souvenir retenu : d'où il vient, et ses gestes
 *   conversations `{conversations}`                  vos anciennes conversations retrouvées, chacune son passage
 *   attente   `{appel}`                              le contenu est au serveur, à lire
 * Le texte est celui que le modèle a lu ; seules les phrases qu'Axolithe y ajoute pour lui sont dites en français.
 */
import { blocsDuTexte, estUneLimite, estUnePage, estUneRecherche, raisonDite, siteDe } from './web.mjs';
import { argumentsLus, texteDe } from './appels.mjs';
import { estUneImage, paragraphes } from './etapes.mjs';
import { estUnRangement, lignesRangees } from './rangement.mjs';
import { releveDit } from '../apercu/releve.mjs';

/** Au-delà, une ligne ouverte ne montre que le début : le reste est compté. */
const MAX_LIGNES = 400;
const pluriel = (nombre, un, plusieurs) => `${Number(nombre).toLocaleString('fr-FR')} ${nombre > 1 ? plusieurs : un}`;

/** Les phrases qu'Axolithe ajoute, pour le modèle, au bout de ce qu'un outil rend. */
const PHRASES = [
  [/^\(End - (\d+) lines? in total\)$/, n => pluriel(+n, 'ligne', 'lignes')],
  [/^\(End - (\d+) entries in total\)$/, n => pluriel(+n, 'élément', 'éléments')],
  [/^\[Output truncated\. Continue reading with offset: (\d+)\]$/, n => `La suite n’a pas été lue, à partir de ${n}.`],
  [/^\(empty file\)$/, () => 'Fichier vide.'],
  [/^\(empty directory\)$/, () => 'Dossier vide.'],
  [/^No files match .*$/, () => 'Aucun fichier.'],
  [/^No matches for .*$/, () => 'Aucune ligne trouvée.'],
  [/^\[More than (\d+) files match\..*\]$/, n => `Plus de ${n} fichiers : la suite n’est pas montrée.`],
  [/^\[More than (\d+) matching lines\..*\]$/, n => `Plus de ${n} lignes : la suite n’est pas montrée.`],
  [/^\[Pattern is not a valid regular expression; searched as literal text\.\]$/, () => 'Cherché tel quel.'],
  [/^\[Not searched, larger than ([^:]+): (.*)\. Read them in sections with offset and limit\.\]$/, (taille, noms) => `Pas cherché, trop gros : ${noms}.`],
  [/^\[(?:lines? )?([\d-]+) of (\d+) cut \(.*\]$/, (lesquelles, total) => `Lignes ${lesquelles} sur ${total} : pas montrées.`],
  [/^\[(.+) cut; .*\]$/, combien => `${combien.replace('KB', 'Ko').replace('MB', 'Mo')} pas montrés.`],
  [/^\(no output, exit code 0, .*\)$/, () => 'Rien d’écrit.'],
  [/^\[exit code (-?\d+), .*\]$/, code => `code de sortie ${code}`],
  [/^\[exit code unknown, .*\]$/, () => 'arrêtée sans code de sortie'],
  [/^\[Command timed out after (\d+) s and was stopped\..*\]$/, s => `Arrêtée au bout de ${s} s.`],
  [/^\[(\d+) more bytes of output were not captured\]$/, () => 'La suite n’a pas été gardée.'],
];
/** Une de ces phrases en français, ou rien : la ligne est du contenu. */
export function phraseDite(ligne) {
  for (const [forme, dire] of PHRASES) {
    const lue = forme.exec(ligne);
    if (lue) return dire(...lue.slice(1));
  }
  return null;
}

/**
 * Un texte rendu, en lignes : `sorte(ligne)` dit la sienne ; les phrases d'Axolithe en français, sans leur blanc devant.
 * Trop long, son début ; `fin` : sa fin, là où une commande dit ce qui a raté.
 */
function journal(texte, { sorte = () => '', propre = ligne => ligne, fin = false } = {}) {
  const lignes = [];
  for (const ligne of String(texte ?? '').split('\n')) {
    const dite = phraseDite(ligne);
    if (dite === null) lignes.push([sorte(ligne), propre(ligne)]);
    else {
      while (lignes.length && !lignes.at(-1)[1].trim()) lignes.pop();
      if (dite) lignes.push(['discret', dite]);
    }
  }
  return { sorte: 'journal', lignes: coupees(lignes, fin) };
}
function coupees(lignes, fin = false) {
  const reste = lignes.length - MAX_LIGNES;
  if (reste <= 0) return lignes;
  const dit = suite => ['discret', `${pluriel(reste, 'ligne', 'lignes')} ${suite}.`];
  return fin ? [dit('avant'), ...lignes.slice(-MAX_LIGNES)] : [...lignes.slice(0, MAX_LIGNES), dit('de plus')];
}

/** L'erreur exacte que le modèle a lue. */
const erreurDe = resultat => (/^Error: /.test(resultat ?? '') ? resultat.slice(7) : null);
const enErreur = texte => ({ sorte: 'journal', lignes: coupees(texte.split('\n').map(ligne => ['fort', ligne])) });

/**
 * Ce qui change entre deux textes, ligne à ligne : `[['', gardée], ['moins', retirée], ['plus', ajoutée], …]`. Les
 * lignes communes au milieu sont retrouvées tant que les deux restent courts.
 */
export function changements(avant, apres) {
  const a = avant.split('\n'),
    b = apres.split('\n');
  let debut = 0,
    fin = 0;
  while (debut < a.length && debut < b.length && a[debut] === b[debut]) debut++;
  while (fin < a.length - debut && fin < b.length - debut && a.at(-1 - fin) === b.at(-1 - fin)) fin++;
  const dedansA = a.slice(debut, a.length - fin),
    dedansB = b.slice(debut, b.length - fin),
    milieu = [];
  if (dedansA.length * dedansB.length > 90_000) milieu.push(...dedansA.map(l => ['moins', l]), ...dedansB.map(l => ['plus', l]));
  else {
    // La plus longue suite de lignes communes, de la fin vers le début.
    const long = Array.from({ length: dedansA.length + 1 }, () => new Uint16Array(dedansB.length + 1));
    for (let i = dedansA.length - 1; i >= 0; i--)
      for (let j = dedansB.length - 1; j >= 0; j--)
        long[i][j] = dedansA[i] === dedansB[j] ? long[i + 1][j + 1] + 1 : Math.max(long[i + 1][j], long[i][j + 1]);
    let i = 0,
      j = 0;
    while (i < dedansA.length || j < dedansB.length)
      if (i < dedansA.length && j < dedansB.length && dedansA[i] === dedansB[j]) milieu.push(['', dedansA[(i++, j++, i - 1)]]);
      else if (i < dedansA.length && (j === dedansB.length || long[i + 1][j] >= long[i][j + 1])) milieu.push(['moins', dedansA[i++]]);
      else milieu.push(['plus', dedansB[j++]]);
  }
  return [...a.slice(0, debut).map(l => ['', l]), ...milieu, ...a.slice(a.length - fin).map(l => ['', l])];
}

/** Les résultats d'une recherche tels que l'outil les a rendus (`## [titre](adresse)`, puis leurs extraits), par adresse. */
export function extraitsDe(resultat) {
  const extraits = new Map();
  let courant = null;
  for (const ligne of String(resultat ?? '').split('\n')) {
    const tete = /^## \[(.*)\]\(\s*(.+?)\s*\)$/.exec(ligne);
    if (tete) extraits.set(tete[2], (courant = []));
    else if (courant && !/^Published: /.test(ligne)) courant.push(ligne);
  }
  return new Map([...extraits].map(([adresse, lignes]) => [adresse, lignes.join('\n').trim()]));
}

/** Les couleurs qu'une commande écrit pour un terminal (ESC, puis `[31m`…). */
const COULEURS = /\x1b\[[0-9;:?]*[A-Za-z]/g;
const ERREUR = /\b(?:error|erreur|exception|traceback|fatal|panicked)\b/i;
const DEDANS = {
  pense: etape => {
    const parties = paragraphes(etape.texte);
    return parties.length ? [{ sorte: 'prose', paragraphes: parties }] : [];
  },
  allege: etape => (etape.compact ? [{ sorte: 'jauge', compact: etape.compact, vivante: Boolean(etape.vivante) }] : []),
  commande(etape) {
    const commande = texteDe(argumentsLus(etape.contenu), 'command', 'cmd', 'script') || etape.resume,
      resultat = String(etape.contenu?.resultat ?? etape.sortie ?? '').replace(COULEURS, ''),
      // Une commande qui a tourné finit par son code de sortie : « Error: » en tête est alors ce qu'elle a écrit.
      erreur = /\[exit code [^\]]*\]\s*$/.test(resultat) ? null : erreurDe(etape.contenu?.resultat),
      rate = Boolean(etape.issue) && etape.issue !== 'arrete';
    const suite =
      erreur === null
        ? journal(resultat, { fin: true, sorte: ligne => (rate && ERREUR.test(ligne) ? 'fort' : '') }).lignes
        : [[erreur.startsWith('Command stopped by the user') ? 'discret' : 'fort', erreur.startsWith('Command stopped by the user') ? 'Arrêtée par vous.' : erreur]];
    const tete = commande.split('\n').map((ligne, rang) => ['fort', `${rang ? '  ' : '$ '}${ligne}`]);
    return [{ sorte: 'journal', lignes: [...tete, ...(resultat ? suite : [])] }];
  },
  lit(etape) {
    const { contenu } = etape;
    if (estUnePage(etape)) return page(etape);
    const erreur = erreurDe(contenu?.resultat);
    if (erreur !== null) return [enErreur(erreur)];
    if (estUneImage(etape) && contenu?.image) return [{ sorte: 'image', image: contenu.image, legende: etape.resume.split(/[\\/]/).at(-1) }];
    return contenu?.resultat ? [journal(contenu.resultat, { propre: ligne => ligne.replace(/^\d+: ?/, '').replace(/ \(line truncated\)$/, '') })] : [];
  },
  cherche(etape) {
    if (estUneRecherche(etape)) return recherche(etape);
    const resultat = etape.contenu?.resultat,
      erreur = erreurDe(resultat);
    if (erreur !== null) return [enErreur(erreur)];
    return resultat ? [journal(resultat, { sorte: ligne => (/^\S.*:$/.test(ligne) ? 'fort' : '') })] : [];
  },
  montre({ contenu }) {
    const erreur = erreurDe(contenu?.resultat);
    if (erreur !== null) return [enErreur(erreur)];
    return contenu?.resultat ? [{ sorte: 'journal', lignes: releveDit(contenu.resultat) }] : [];
  },
  ecrit(etape) {
    const erreur = erreurDe(etape.contenu?.resultat);
    if (erreur !== null) return [enErreur(erreur)];
    if (estUnRangement(etape.contenu)) return [{ sorte: 'journal', lignes: coupees(lignesRangees(etape.contenu)) }];
    const lus = argumentsLus(etape.contenu);
    if (typeof lus.oldstring === 'string' || typeof lus.newstring === 'string')
      return [{ sorte: 'journal', lignes: coupees(changements(texteDe(lus, 'oldstring'), texteDe(lus, 'newstring'))) }];
    const texte = texteDe(lus, 'content');
    return texte ? [{ sorte: 'journal', lignes: coupees(texte.replace(/\n$/, '').split('\n').map(ligne => ['plus', ligne])) }] : [];
  },
};

function page({ web, contenu }) {
  if (web.erreur) return ratee(web.erreur);
  const texte = String(contenu?.resultat ?? '').replace(/^URL: .*\n(?:Title: .*\n)?(?:Charset: .*\n)?\n*/, '') || web.extrait || '';
  return web.titre || texte ? [{ sorte: 'page', titre: web.titre || web.site, adresse: web.adresse, blocs: blocsDuTexte(texte.slice(0, 6000)) }] : [];
}
function recherche({ recherche: faite, contenu }) {
  if (estUneLimite(faite.erreur)) return [{ sorte: 'cle' }];
  if (faite.erreur) return ratee(faite.erreur);
  const extraits = extraitsDe(contenu?.resultat),
    sites = (faite.resultats ?? [])
      .filter(trouve => trouve?.adresse)
      .map((trouve, rang) => ({
        site: trouve.site || siteDe(trouve.adresse),
        titre: trouve.titre || trouve.site || trouve.adresse,
        adresse: trouve.adresse,
        blocs: blocsDuTexte((extraits.get(trouve.adresse) || (rang ? '' : faite.extrait) || '').slice(0, 3000)),
      }));
  return sites.length ? [{ sorte: 'sites', sites }] : [];
}
/** Une recherche dans vos conversations, ou la lecture de l'une d'elles, qui a rapporté de quoi les montrer. */
export const aSesConversations = etape => Boolean(!etape.issue && (etape.conversations || etape.conversation));
/** Une page ou une recherche ratée : sa raison, puis l'erreur exacte que le modèle a lue. */
const ratee = erreur => [{ sorte: 'prose', paragraphes: [raisonDite(erreur) + '.'] }, enErreur(erreur)];

/**
 * Ce que montre la ligne ouverte, ou une liste vide : elle ne s'ouvre pas. Un appel dont le contenu n'est pas là (le tour
 * se fait encore) se lit au serveur.
 */
export function contenuDit(etape) {
  // Tout est déjà dans l'étape : rien à lire au serveur.
  if (etape.genre === 'rappelle') return [{ sorte: 'rappel', souvenirs: etape.souvenirs }];
  if (etape.genre === 'retient') return [{ sorte: 'souvenir', etape }];
  if (aSesConversations(etape)) {
    const conversations = etape.conversations ?? [etape.conversation];
    return conversations.length ? [{ sorte: 'conversations', conversations }] : [];
  }
  if (etape.issue === 'refuse' || !DEDANS[etape.genre]) return [];
  const blocs = DEDANS[etape.genre](etape);
  if (etape.contenu || !etape.appel || etape.vivante) return blocs;
  return [{ sorte: 'attente', appel: etape.appel }];
}

/**
 * Le bloc d'une commande lancée par l'agent (21/12, demandé par Léo) : une trace dans le corps de la réponse, sous le
 * texte du passage qui l'a lancée, au-dessus du texte suivant. Son signe, « Lance », la commande en police fixe (trois
 * lignes au plus, entière dans sa bulle), son temps à droite. Il reste après la fin du tour, après un arrêt, après un
 * rechargement et dans une conversation rouverte (là, il est refait d'après l'appel gardé).
 *
 * Seules les commandes ont un bloc : la maquette (« Moodix 2 », MdAgent) ne montre pour les autres appels que la carte
 * de l'étape en cours (frise.mjs).
 */
import { motDeLIssue, motifDeLIssue } from './issue.mjs';

/** Les noms qu'un appel de commande peut porter (l'outil, et ceux que les modèles gardent d'autres outils). */
export const NOMS_DE_COMMANDE = ['shell', 'bash', 'run', 'exec'];

/** La durée dite comme la frise la dit. */
function duree(ms) {
  const secondes = Math.round((Number(ms) || 0) / 1000);
  if (secondes < 1) return '< 1 s';
  if (secondes < 60) return `${secondes} s`;
  return `${Math.floor(secondes / 60)} min ${String(secondes % 60).padStart(2, '0')}`;
}

/** La commande d'un appel gardé (`{function: {name, arguments}}`), ou rien si ce n'est pas une commande. */
function commandeDeLAppel(appel) {
  const nom = String(appel?.function?.name ?? '').toLowerCase();
  if (!NOMS_DE_COMMANDE.includes(nom)) return null;
  try {
    const args = JSON.parse(appel.function.arguments || '{}');
    const commande = args?.command ?? args?.cmd ?? args?.script;
    return typeof commande === 'string' && commande.trim() ? commande : null;
  } catch {
    return null;
  }
}

/** Un résultat qui dit que la commande n'a pas été lancée : refusée, ou un appel refait à l'identique. */
const pasLancee = resultat => typeof resultat === 'string' && /^Error: (the user did not allow|this exact )/.test(resultat);

/** L'appel n'a rien rendu : aucun résultat, ou celui que Moodix écrit pour un appel resté sans réponse. */
function sansReponse(resultat) {
  if (typeof resultat !== 'string') return true;
  try {
    return JSON.parse(resultat)?.unanswered === true;
  } catch {
    return false;
  }
}

/**
 * Les commandes d'un tour relu dans sa conversation. `etapes` : celles que ses messages gardent. Rend, pour chaque appel
 * du tour dans l'ordre et son résultat, ce que son bloc dit (`{commande, ms, issue, code}`), ou rien quand il n'a pas
 * de bloc : pas une commande, ou une commande qui n'a pas été lancée. Chaque commande a l'étape qui porte sa ligne, pas
 * celle d'une autre qui a été refusée avant elle.
 */
export function commandesRelues(etapes) {
  const toutes = Array.isArray(etapes) ? etapes : [],
    siennes = toutes.filter(etape => etape?.genre === 'commande'),
    reduite = texte => String(texte ?? '').replace(/\s+/g, ' ').trim();
  return (appel, resultat) => {
    const commande = commandeDeLAppel(appel);
    if (!commande) return null;
    const place = siennes.findIndex(etape => etape.resume && reduite(commande).startsWith(reduite(etape.resume))),
      etape = place < 0 ? null : siennes.splice(0, place + 1).at(-1);
    if (etape?.issue === 'refuse' || pasLancee(resultat)) return null;
    // Arrêté pendant qu'elle attendait votre accord : elle n'est jamais partie.
    if (!etape && sansReponse(resultat) && toutes.at(-1)?.genre === 'attend') return null;
    // Rien de rendu : le tour s'est arrêté pendant qu'elle tournait.
    return { commande, ms: etape?.ms ?? null, issue: etape?.issue ?? (sansReponse(resultat) ? 'arrete' : ''), code: etape?.code };
  };
}

/**
 * Le bloc d'une commande. `dire({commande, ms, enCours, issue, code})` le met à jour : le temps (qui s'allonge tant
 * qu'elle tourne) ; finie autrement que bien, son mot à la place de « Lance » et son motif devant le temps (issue.mjs).
 */
export function blocDeCommande({ node, icon = () => node('span') }) {
  const element = node('div', 'command-block'),
    entete = node('div', 'command-block-head'),
    signe = node('span', 'command-block-icon'),
    verbe = node('span', 'command-block-verb', 'Lance'),
    temps = node('span', 'command-block-time'),
    ligne = node('pre', 'command-block-line');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Commande');
  signe.append(icon('terminal'));
  entete.append(signe, verbe, temps);
  element.append(entete, ligne);
  // Une commande coupée à trois lignes (ou à sa largeur) se lit en entier dans sa bulle.
  ligne.addEventListener?.('pointerover', () => {
    if (ligne.scrollHeight > ligne.clientHeight + 1 || ligne.scrollWidth > ligne.clientWidth + 1) ligne.dataset.tip = ligne.textContent;
    else delete ligne.dataset.tip;
  });
  let dite = null,
    // Le dernier temps connu : arrêtée sans que son temps soit dit, elle garde celui qu'elle avait.
    connu = null;
  return {
    element,
    dire({ commande, ms = null, enCours = false, issue = '', code }) {
      if (typeof commande === 'string' && commande !== dite) {
        dite = commande;
        ligne.textContent = commande;
        // Plus longue que ses trois lignes : son pied s'estompe (mesuré une fois posée dans la page).
        globalThis.setTimeout?.(() => {
          if (ligne.scrollHeight > ligne.clientHeight + 1) ligne.setAttribute('data-long', '');
          else ligne.removeAttribute('data-long');
        }, 0);
      }
      if (enCours) element.setAttribute('data-current', '');
      else element.removeAttribute('data-current');
      if (ms !== null) connu = ms;
      const vu = ms ?? connu;
      verbe.textContent = motDeLIssue({ issue }) || 'Lance';
      temps.textContent = [motifDeLIssue({ issue, code }), vu === null ? '' : duree(vu)].filter(Boolean).join(' · ');
    },
  };
}

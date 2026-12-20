/**
 * Le bilan d'un tour de Moodix, sous sa réponse (maquette « Moodix 2 », écran MdFin) : à gauche ce qu'elle a pris de
 * temps (« 1 min 12 »), à droite les vitesses du modèle en tokens par seconde, ce qu'il a lu (flèche vers le bas) et
 * ce qu'il a écrit (flèche vers le haut). Le serveur le fait à la fin du tour (la vue du tour, `bilan`) et le garde
 * avec le dernier message de Moodix du tour. Un service distant ne dit pas ses vitesses : son bilan n'a que le temps.
 * Sans bilan (une conversation d'avant), il n'y a pas cette ligne.
 */
import { dureeDite } from './frise.mjs';

/** Un nombre de tokens par seconde, comme la maquette l'écrit : « 1 760 », « 58 ». */
export const vitesseDite = valeur => Math.round(valeur).toLocaleString('fr-FR');

const entier = valeur => (Number.isFinite(valeur) && valeur >= 0 ? valeur : null);

/** Un bilan venu du serveur, ce qu'il dit vraiment : `{ms, lus, ecrits}`, chacun ou rien ; rien s'il ne dit rien. */
export function bilanLu(bilan) {
  const lu = { ms: entier(bilan?.ms), lus: entier(bilan?.lus), ecrits: entier(bilan?.ecrits) };
  return lu.ms === null && lu.lus === null && lu.ecrits === null ? null : lu;
}

/**
 * Le bilan du tour dont `depuis` est le premier message de Moodix, relu dans la conversation gardée : celui de son
 * dernier message de Moodix qui en a un, avant le message suivant de l'utilisateur.
 */
export function bilanDuTour(messages, depuis) {
  let bilan = null;
  for (let rang = depuis; rang < messages.length; rang++) {
    const message = messages[rang];
    if (rang > depuis && message?.role === 'user' && !message.internal) break;
    if (message?.role === 'assistant' && message.bilan) bilan = message.bilan;
  }
  return bilan;
}

/** La ligne du bilan d'un tour. `element` va tout en bas de son message ; `icon` dessine un signe par son nom. */
export function pied({ node, icon = () => node('span') }) {
  const element = node('div', 'turn-foot'),
    temps = node('span', 'turn-foot-time'),
    vitesses = node('span', 'turn-foot-speeds');
  const vitesse = (sens, bulle) => {
    const ligne = node('span', 'turn-foot-speed'),
      nombre = node('span', 'turn-foot-number');
    ligne.setAttribute('data-way', sens);
    ligne.setAttribute('data-tip', bulle);
    ligne.append(icon('arrow'), nombre);
    return { ligne, nombre };
  };
  const lus = vitesse('in', 'Tokens d’entrée par seconde'),
    ecrits = vitesse('out', 'Tokens de sortie par seconde');
  vitesses.append(lus.ligne, ecrits.ligne);
  element.append(temps, vitesses);
  element.hidden = true;
  return {
    element,
    /** Ce que le serveur dit du tour à sa fin, ou ce qu'il en a gardé ; rien : pas de ligne. */
    montrer(bilan) {
      const lu = bilanLu(bilan);
      element.hidden = !lu;
      if (!lu) return;
      temps.textContent = lu.ms === null ? '' : dureeDite(lu.ms);
      temps.hidden = lu.ms === null;
      for (const [part, valeur] of [
        [lus, lu.lus],
        [ecrits, lu.ecrits],
      ]) {
        part.ligne.hidden = valeur === null;
        part.nombre.textContent = valeur === null ? '' : vitesseDite(valeur);
      }
      vitesses.hidden = lu.lus === null && lu.ecrits === null;
    },
  };
}

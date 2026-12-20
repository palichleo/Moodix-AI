/**
 * Au bout de la ligne de « MOODIX », à droite de la frise (maquette « Moodix 2 », MdCreation ; corrigée par Léo le
 * 20/12) : pendant que Moodix répond, les vitesses de son modèle en tokens par seconde, ce qu'il lit (flèche vers le
 * bas) et ce qu'il écrit (flèche vers le haut) ; la réponse finie, le temps qu'elle a pris (« 42 s ») à leur place.
 *
 * Les vitesses viennent des morceaux du moteur local (`timings` de llama.cpp, demandés à chaque morceau) : elles ne
 * sont jamais gardées, et un service distant n'en dit pas. Le temps est le bilan que le serveur fait à la fin du tour
 * (la vue du tour, `bilan`), gardé avec le dernier message de Moodix du tour. Sans bilan (une conversation d'avant),
 * rien n'est dit.
 */
import { dureeDite } from './frise.mjs';

/** Un nombre de tokens par seconde, comme la maquette l'écrit : « 1 760 », « 58 ». */
export const vitesseDite = valeur => Math.round(valeur).toLocaleString('fr-FR');

const positif = valeur => (Number.isFinite(valeur) && valeur > 0 ? valeur : null);

/** Le temps d'un bilan venu du serveur, en millisecondes ; rien s'il n'en dit pas. */
export function bilanLu(bilan) {
  const ms = bilan?.ms;
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

/** Les vitesses que dit un morceau du moteur (`timings`) : `{lus, ecrits}`, chacune ou rien ; rien s'il n'en dit pas. */
export function vitessesLues(timings) {
  const lues = { lus: positif(timings?.prompt_per_second), ecrits: positif(timings?.predicted_per_second) };
  return lues.lus === null && lues.ecrits === null ? null : lues;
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

/** Ce qui se dit au bout de la ligne de « MOODIX ». `element` va dans cette ligne ; `icon` dessine un signe par son nom. */
export function cote({ node, icon = () => node('span') }) {
  const element = node('span', 'turn-side'),
    temps = node('span', 'turn-side-time');
  const vitesse = (sens, bulle) => {
    const ligne = node('span', 'turn-side-speed'),
      nombre = node('span', 'turn-side-number');
    ligne.setAttribute('data-way', sens);
    ligne.setAttribute('data-tip', bulle);
    ligne.append(icon('arrow'), nombre);
    return { ligne, nombre };
  };
  const lus = vitesse('in', 'Tokens d’entrée par seconde'),
    ecrits = vitesse('out', 'Tokens de sortie par seconde');
  element.append(lus.ligne, ecrits.ligne, temps);
  element.hidden = lus.ligne.hidden = ecrits.ligne.hidden = temps.hidden = true;
  let fini = false;
  return {
    element,
    /** Ce que dit un morceau du moteur pendant la réponse ; plus rien une fois la réponse finie. */
    vitesses(timings) {
      const lues = vitessesLues(timings);
      if (fini || !lues) return;
      for (const [part, valeur] of [
        [lus, lues.lus],
        [ecrits, lues.ecrits],
      ]) {
        // Une vitesse que ce morceau ne dit pas garde la dernière dite (la lecture est finie avant l'écriture).
        if (valeur === null) continue;
        part.ligne.hidden = false;
        part.nombre.textContent = vitesseDite(valeur);
      }
      temps.hidden = true;
      element.hidden = false;
    },
    /** La réponse est finie, ou relue : son temps prend la place des vitesses ; sans bilan, rien. */
    montrer(bilan) {
      fini = true;
      const ms = bilanLu(bilan);
      lus.ligne.hidden = ecrits.ligne.hidden = true;
      temps.textContent = ms === null ? '' : dureeDite(ms);
      temps.hidden = ms === null;
      element.hidden = ms === null;
    },
  };
}

/**
 * L'événement `memoire` du fil : les souvenirs d'une réponse, redits après une question ou un geste. Ils vont dans les
 * messages gardés et dans la trace de cette réponse, sans rien déplacer ni rouvrir.
 */
import { ouvreUnTour } from '../transcript.mjs';

/** Ce que la conversation garde d'un message : pas ceux qu'une création de la page y ajoute pour elle. */
const garde = message => !message.resourceId && !message.outputId;
/** La place au serveur du message `messages[index]`. */
export const rangDe = (messages, index) => messages.slice(0, index + 1).filter(garde).length - 1;
/** Sa place ici, d'après celle que le serveur dit ; -1 : la page ne le tient pas. */
export function indexDu(messages, rang) {
  let vu = -1;
  return messages.findIndex(message => garde(message) && ++vu === rang);
}

/**
 * Les étapes `retient` de la réponse au message de place `rang` remplacées par `etapes`, au bout de son dernier message.
 * Rend la place de ce message ici, ou -1.
 */
export function rangerDansLesMessages(messages, rang, etapes) {
  const debut = indexDu(messages, rang);
  if (debut < 0) return -1;
  const reponses = [];
  for (let i = debut + 1; i < messages.length && !ouvreUnTour(messages[i], i, messages); i++)
    if (messages[i].role === 'assistant') reponses.push(messages[i]);
  for (const message of reponses)
    if (message.etapes?.some(etape => etape?.genre === 'retient')) message.etapes = message.etapes.filter(etape => etape?.genre !== 'retient');
  const dernier = reponses.at(-1);
  if (dernier && etapes.length) dernier.etapes = [...(dernier.etapes ?? []), ...etapes];
  return debut;
}

/**
 * `messages` : ceux de la conversation, si la page les tient ; `traces` : celles de ses réponses à l'écran ou de côté,
 * dans l'ordre. Une trace sans place (suivie pendant qu'elle se faisait) est celle du dernier message.
 */
export function rangerLaMemoire({ messages, traces }, { rang, etapes }) {
  const debut = messages ? rangerDansLesMessages(messages, rang, etapes) : -1;
  let trace = traces.findLast(une => une.rang() === rang);
  if (!trace && debut >= 0 && debut === messages.findLastIndex(ouvreUnTour) && traces.at(-1)?.rang() === null) trace = traces.at(-1);
  // Des messages partis avant la réponse n'en ont qu'une, située au premier d'entre eux.
  for (let i = debut - 1; !trace && i >= 0 && messages[i].role !== 'assistant'; i--)
    if (ouvreUnTour(messages[i], i, messages)) trace = traces.findLast(une => une.rang() === rangDe(messages, i));
  trace?.memoire(etapes);
  return trace ?? null;
}

/** Oubliés, `ids` (rien : tous) quittent les « Rappelé » des messages gardés ; une étape qui n'en a plus s'en va. */
export function oublierDansLesMessages(messages, ids) {
  for (const message of messages ?? []) {
    if (!message.etapes?.some(etape => etape?.genre === 'rappelle')) continue;
    message.etapes = message.etapes.flatMap(etape => {
      if (etape?.genre !== 'rappelle') return [etape];
      const souvenirs = (etape.souvenirs ?? []).filter(un => !(ids?.includes(un.id) ?? true));
      return souvenirs.length ? [{ ...etape, souvenirs }] : [];
    });
  }
}

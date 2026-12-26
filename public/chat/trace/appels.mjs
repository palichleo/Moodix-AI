/**
 * Ce que chaque étape a fait exactement : l'appel du modèle et ce qu'il a rendu, tels que la conversation les garde.
 * Le serveur dit l'appel d'une étape (`appel`) ; dans une conversation d'avant, il se retrouve par sa ligne.
 */
import { ouvreUnTour } from '../../transcript.mjs';
import { bilanDuTour, delegationsDuTour, etapesDuTour, penseesDuTour } from './etapes.mjs';

const GENRES = {
  read: 'lit',
  webfetch: 'lit',
  glob: 'cherche',
  grep: 'cherche',
  websearch: 'cherche',
  recall: 'cherche',
  edit: 'ecrit',
  write: 'ecrit',
  move: 'ecrit',
  shell: 'commande',
  preview: 'montre',
  // Les noms que des modèles gardent d'autres outils.
  bash: 'commande',
  run: 'commande',
  exec: 'commande',
};

/** Les arguments d'un appel, par leur nom en minuscules sans « _ » : `old_string` et `oldString` sont le même. */
export function argumentsLus(appel) {
  let lus;
  try {
    lus = typeof appel?.arguments === 'string' ? JSON.parse(appel.arguments || '{}') : appel?.arguments;
  } catch {
    return {};
  }
  if (!lus || typeof lus !== 'object') return {};
  return Object.fromEntries(Object.entries(lus).map(([nom, valeur]) => [nom.replaceAll('_', '').toLowerCase(), valeur]));
}
/** Le premier de ces arguments qui est un texte. */
export const texteDe = (lus, ...noms) => noms.map(nom => lus[nom]).find(valeur => typeof valeur === 'string') ?? '';

/**
 * Les appels d'agent du tour dont `depuis` est le premier message d'Axolithe, dans l'ordre :
 * `{id, nom, genre, arguments, resultat, image}` ; `resultat` null : il n'a rien rendu.
 */
export function appelsDuTour(messages, depuis) {
  const appels = [];
  for (let rang = depuis; rang < messages.length; rang++) {
    const message = messages[rang];
    if (rang > depuis && ouvreUnTour(message, rang, messages)) break;
    for (const appel of message?.role === 'assistant' ? (message.tool_calls ?? []) : []) {
      const nom = String(appel?.function?.name ?? '').toLowerCase();
      if (GENRES[nom]) appels.push({ id: appel.id, nom, genre: GENRES[nom], arguments: appel.function.arguments ?? '', resultat: null, image: null });
    }
    const sien = appels.find(appel => appel.id && appel.id === (message?.role === 'tool' ? message.tool_call_id : message?.imageLue));
    if (!sien) continue;
    if (message.role === 'tool') sien.resultat = rendu(message.content);
    else sien.image = message.content?.find?.(partie => partie?.type === 'image_url') ?? null;
  }
  return appels;
}
/** Ce qu'un appel a rendu ; rien pour celui qu'Axolithe a clos lui-même, resté sans réponse. */
function rendu(contenu) {
  if (typeof contenu !== 'string') return null;
  try {
    if (JSON.parse(contenu)?.unanswered === true) return null;
  } catch {}
  return contenu;
}

/** Tout ce que la conversation garde du tour dont `depuis` est le premier message d'Axolithe : ce que sa trace relit. */
export const tourGarde = (messages, depuis) => ({
  etapes: etapesDuTour(messages, depuis),
  pensees: penseesDuTour(messages, depuis),
  appels: appelsDuTour(messages, depuis),
  delegations: delegationsDuTour(messages, depuis),
  bilan: bilanDuTour(messages, depuis),
});

const reduit = texte => String(texte ?? '').replace(/\s+/g, ' ').trim();
/** L'appel fait-il ce que dit la ligne de l'étape ? */
function vise(appel, etape) {
  const ligne = reduit(etape.web?.adresse ?? etape.recherche?.requete ?? etape.resume);
  return (
    Boolean(ligne) &&
    Object.values(argumentsLus(appel)).some(valeur => typeof valeur === 'string' && valeur.trim() && (reduit(valeur).startsWith(ligne) || (appel.genre !== 'commande' && ligne.includes(reduit(valeur)))))
  );
}

/**
 * Chaque étape avec son appel (`contenu`). Une commande que le tour a laissée en route n'a pas d'étape : elle en reçoit
 * une, arrêtée ; pas celle qui attendait encore votre accord, qui n'est jamais partie. Une conversation d'avant les
 * étapes les tient toutes de ses appels.
 */
export function avecLeursAppels(etapes, appels) {
  const restants = [...appels],
    prendre = etape => {
      const rang = restants.findIndex(appel => (etape.appel ? appel.id === etape.appel : appel.genre === etape.genre && vise(appel, etape)));
      return rang < 0 ? null : restants.splice(rang, 1)[0];
    };
  const dites = etapes.map(etape => {
    const contenu = prendre(etape);
    return contenu ? { ...etape, contenu } : etape;
  });
  for (const appel of restants) {
    const resultat = appel.resultat ?? '',
      // (Arrêté pendant une autre étape : elle n'a pas commencé.)
      laissee = appel.genre === 'commande' && appel.resultat === null && etapes.at(-1)?.genre !== 'attend' && etapes.at(-1)?.issue !== 'arrete';
    // (Le même appel refait à l'identique : Axolithe ne l'a pas fait.)
    if (resultat.startsWith('Error: this exact ') || !(laissee || (!etapes.length && appel.resultat !== null))) continue;
    const lus = argumentsLus(appel);
    dites.push({
      genre: appel.genre,
      ms: null,
      resume: texteDe(lus, 'command', 'cmd', 'script', 'path', 'filepath', 'pattern', 'query', 'url'),
      contenu: appel,
      ...(laissee ? { issue: 'arrete' } : resultat.startsWith('Error: the user did not allow') ? { issue: 'refuse' } : {}),
    });
  }
  return dites;
}

/** Une création acceptée, dans son cadre : ce qu'elle attend, le métal pendant qu'elle se fait, puis sa prise. */
import { avancee } from '../../vivant/avancee.mjs';
import { ajouter } from './cadres.mjs';
import { petiteImage } from './prise.mjs';
import { PAS_PARTIE, apresQuoi, jusquALaFin } from './suivi.mjs';

/** Avant ce délai, l'attente ne se dit pas : la création part tout de suite. */
const ATTENTE = 400;
/** L'image qui passe sous le métal à la fin ; un son n'en a pas. */
const imageDe = record => petiteImage(record) || (record.mediaType ? '' : (record.outputs?.[0]?.originalUrl ?? ''));

/**
 * `partir()` : la lance, et rend son travail (suivi.mjs) ; `signal` : arrêtée avec la réponse ; `arreter(travail)` : par la
 * croix de son cadre ; `dire(ou)` : où elle en est, pour qui la suit aussi. Rend `{ record, erreur, refaire, arretee, part }`.
 */
export async function mener({ api, place, cadre, request, talkId, signal, partir, arreter = null, dire = () => {}, poserLaPrise, titreDe }) {
  let metal = null,
    travail = null,
    part = 0,
    croix = false;
  const attente = setTimeout(async () => {
    const dit = await apresQuoi(api, talkId, titreDe);
    if (!metal && cadre.element.dataset.etat === 'vide') cadre.dire(dit, 'derriere');
  }, ATTENTE);
  // Elle s'en va tout de suite de la page ; le serveur l'arrête de son côté.
  const couper = () => metal?.arreter();
  signal.addEventListener('abort', couper, { once: true });
  if (arreter)
    cadre.arreter(() => {
      croix = true;
      void arreter(travail);
    });
  try {
    travail = await partir();
    clearTimeout(attente);
    if (!travail) return { record: null, erreur: croix ? '' : PAS_PARTIE, arretee: croix, part };
    cadre.etat('encours');
    metal = avancee(cadre.cadre, { image: cadre.image });
    const fin = await jusquALaFin(api, travail, {
      request,
      talkId,
      signal,
      dire(ou) {
        part = ou.fraction ?? part;
        metal.dire(ou);
        dire(ou);
      },
    });
    cadre.arreter();
    if (!fin.record) metal.arreter();
    else {
      await metal.finir(imageDe(fin.record));
      const faits = (fin.record.outputs ?? [{}]).map((_, rang) => (rang ? ajouter(place) : cadre));
      faits.forEach((un, rang) => poserLaPrise(un, fin.record, rang));
    }
    return { ...fin, part };
  } catch (erreur) {
    metal?.arreter();
    if (signal.aborted || croix) return { record: null, erreur: '', arretee: true, part };
    throw erreur;
  } finally {
    clearTimeout(attente);
    cadre.arreter();
    signal.removeEventListener('abort', couper);
  }
}

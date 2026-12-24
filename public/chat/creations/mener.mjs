/** Une création acceptée, dans son cadre : ce qu'elle attend, le métal pendant qu'elle se fait, puis sa prise. */
import { avancee } from '../../vivant/avancee.mjs';
import { ajouter } from './cadres.mjs';
import { petiteImage } from './prise.mjs';
import { CONFIEE, PAS_PARTIE, RETIREE, apresQuoi, depenseArretee, jusquALaFin } from './suivi.mjs';

/** Avant ce délai, l'attente ne se dit pas : la création part tout de suite. */
const ATTENTE = 400;
/** L'image qui passe sous le métal à la fin ; un son n'en a pas. */
const imageDe = record => petiteImage(record) || (record.mediaType ? '' : (record.outputs?.[0]?.originalUrl ?? ''));

/**
 * `partir()` : la lance, et rend son travail (suivi.mjs) ; `signal` : arrêtée avec la réponse ; `finie()` : cette réponse est
 * finie ; `arreter(travail)` : par la croix de son cadre ; `dire(ou)` : où elle en est, pour qui la suit aussi. Rend `{ record,
 * erreur, refaire, arretee, part, retiree, perdue, serie }` : `retiree` de la file avant de se faire ; `perdue` de vue sans avoir
 * dit sa fin ; `serie` : celle dont elle est ; `depense` : arrêtée une fois payée, ce que le serveur en dit. `CONFIEE` : laissée à la file en chemin, son métal reste sur son cadre
 * (`cadre.avancee`), et continue avec qui la suit ensuite.
 */
export async function mener({ api, place, cadre, request, talkId, signal, finie, partir, arreter = null, dire = () => {}, poserLaPrise, titreDe }) {
  let travail = null,
    part = 0,
    croix = false,
    confiee = false;
  const attente = setTimeout(async () => {
    const dit = await apresQuoi(api, talkId, titreDe);
    if (!cadre.avancee && cadre.element.dataset.etat === 'vide') cadre.dire(dit, 'derriere');
  }, ATTENTE);
  // Elle s'en va tout de suite de la page ; le serveur l'arrête de son côté.
  const couper = () => cadre.avancee?.arreter();
  signal.addEventListener('abort', couper, { once: true });
  if (arreter)
    cadre.arreter(() => {
      croix = true;
      void arreter(travail);
    });
  try {
    travail = await partir();
    clearTimeout(attente);
    if (travail === CONFIEE) throw CONFIEE;
    if (travail === RETIREE) return { record: null, erreur: '', retiree: true };
    if (!travail) return { record: null, erreur: croix ? '' : PAS_PARTIE, arretee: croix, perdue: !croix, part };
    cadre.etat('encours');
    const metal = (cadre.avancee ??= avancee(cadre.cadre, { image: cadre.image }));
    const fin = await jusquALaFin(api, travail, {
      request,
      talkId,
      signal,
      finie,
      dire(ou) {
        part = ou.part ?? part;
        metal.dire(ou);
        dire(ou);
      },
    });
    if (fin === CONFIEE) throw CONFIEE;
    cadre.arreter();
    if (fin.record) {
      await metal.finir(imageDe(fin.record));
      const faits = (fin.record.outputs ?? [{}]).map((_, rang) => (rang ? ajouter(place) : cadre));
      faits.forEach((un, rang) => poserLaPrise(un, fin.record, rang));
    }
    return { ...fin, part: fin.part ?? part, serie: travail.proposal?.series ?? null, depense: fin.arretee && travail.cloud ? await depenseArretee(api, request) : '' };
  } catch (erreur) {
    if (signal.aborted || croix) return { record: null, erreur: '', arretee: true, part, depense: await depenseArretee(api, request) };
    confiee = erreur === CONFIEE;
    throw erreur;
  } finally {
    if (!confiee) {
      cadre.avancee?.arreter();
      cadre.avancee = null;
    }
    clearTimeout(attente);
    cadre.arreter();
    signal.removeEventListener('abort', couper);
  }
}

/**
 * Une ligne de la trace : ce qu'Axolithe fait, sur quoi, en combien de temps. Un clic l'ouvre quand il y a à lire : son
 * puits se découvre dessous, là où l'on est.
 */
import { noeud, icone } from '../../composants/noeud.mjs';
import { signe } from '../../composants/signe.mjs';
import { aSesConversations, contenuDit } from './contenu.mjs';
import { effacee, ligneDite, motifDit } from './etapes.mjs';
import { puits } from './puits.mjs';
import { estUnePage, estUneRecherche } from './web.mjs';

/** Y a-t-il à lire derrière cette ligne ? */
export function seLit(etape) {
  if (etape.genre === 'rappelle' || etape.genre === 'retient') return true;
  if (aSesConversations(etape)) return Boolean(etape.conversation ? !effacee(etape) : etape.conversations.length);
  if (etape.issue === 'refuse') return false;
  if (etape.genre === 'pense') return Boolean(etape.texte);
  if (etape.genre === 'allege') return Boolean(etape.compact);
  if (etape.genre === 'commande') return Boolean(etape.resume);
  if (!['lit', 'cherche', 'ecrit'].includes(etape.genre)) return false;
  if (estUneRecherche(etape)) return Boolean(etape.recherche.erreur || etape.recherche.resultats?.length);
  if (estUnePage(etape)) return Boolean(etape.web.titre || etape.web.extrait || etape.web.erreur);
  return Boolean(etape.contenu ? etape.contenu.resultat : etape.appel && !etape.vivante);
}
/** Ce qui se passe se voit pendant qu'elle se fait : une commande, une recherche, un allègement, un fichier écrit. */
export const seMontre = etape => ['commande', 'allege', 'ecrit'].includes(etape.genre) || estUneRecherche(etape);

/**
 * `outils` : ceux du puits, et `lire(appel)` (le contenu d'un appel, au serveur). `clic` : la ligne seule sous la
 * réponse n'ouvre rien d'elle-même, elle ouvre la trace.
 */
export function ligneDEtape({ outils, clic = null }) {
  const signeDit = noeud('span', { classe: 'ligne-signe' }),
    verbe = noeud('span', { classe: 'ligne-verbe' }),
    objet = noeud('span', { classe: 'ligne-objet coupe' }),
    bout = noeud('span', { classe: 'ligne-bout' }),
    bouton = noeud('button', { type: 'button', classe: 'ligne', onclick: clic ?? (() => basculer()) }, signeDit, verbe, objet, bout),
    element = noeud('div', { classe: 'etape' }, bouton);
  if (!clic) bouton.append(noeud('span', { classe: 'ligne-fleche' }, icone('chev', 'petite')));
  let motif = '',
    entier = '';
  // Le chemin entier du fichier ; sinon ses mots, quand ils sont coupés.
  objet.addEventListener('pointerover', () => {
    const dit = entier || (objet.scrollWidth > objet.clientWidth + 1 ? objet.textContent : '');
    if (dit) objet.dataset.tip = dit;
    else delete objet.dataset.tip;
  });
  bout.addEventListener('pointerover', () => sousLaSouris(bout.scrollWidth > bout.clientWidth + 1 ? bout.textContent : ''));
  /** La bulle du bout : pourquoi l'étape a fini ainsi, sinon ses mots quand ils sont coupés. */
  function sousLaSouris(mots = '') {
    if (motif || mots) bout.dataset.tip = motif || mots;
    else delete bout.dataset.tip;
  }
  let etape = null,
    // Ce que vous avez choisi pour elle (null : rien, elle suit la règle).
    voulue = null,
    ouverte = false,
    dessine = '',
    vu = null,
    dedans = null,
    // La lecture de son appel au serveur, faite une fois : `{appel, faite}`.
    lecture = null;

  const ouvrante = () => !clic && seLit(etape),
    aLire = () => Boolean(!etape.contenu && etape.appel && !etape.vivante && !aSesConversations(etape));
  /** Le contenu de son appel, encore au serveur. */
  function charger() {
    const { appel, genre } = etape;
    if (lecture?.appel !== appel)
      lecture = {
        appel,
        faite: outils.lire(appel, genre).then(contenu => {
          if (etape.appel === appel) etape = { ...etape, contenu };
        }),
      };
    return lecture.faite;
  }
  async function basculer() {
    if (!ouvrante()) return;
    voulue = !ouverte;
    if (voulue && aLire()) {
      // (Une lecture ratée ne se garde pas.)
      lecture = null;
      try {
        await charger();
      } catch (erreur) {
        voulue = null;
        return outils.dire(erreur.message);
      }
    }
    montrer();
    outils.quandChange?.();
  }
  function montrer() {
    const avant = ouverte,
      voulu = ouvrante() && (voulue ?? Boolean(etape.montree && seMontre(etape))),
      blocs = voulu ? contenuDit(etape).filter(bloc => bloc.sorte !== 'attente') : [];
    // Ouverte d'elle-même : ce que le serveur en garde encore vient ensuite ; d'ici là, elle garde ce qu'elle montrait.
    if (voulu && aLire() && lecture?.appel !== etape.appel) charger().then(montrer, () => {});
    ouverte = blocs.length > 0 || Boolean(voulu && dedans && aLire());
    bouton.setAttribute('aria-expanded', String(ouverte));
    if (!ouvrante()) bouton.removeAttribute('aria-expanded');
    if (ouverte) {
      if (!dedans) {
        dedans = puits(outils);
        element.append(dedans.element);
      }
      const contenu = etape.contenu ?? null;
      // Refait seulement quand ce qu'elle dit a changé : elle est redite chaque seconde.
      const cle = [etape.vivante, etape.issue, etape.texte?.length, etape.recus, JSON.stringify([etape.web, etape.recherche, etape.compact]), JSON.stringify([etape.souvenirs, etape.souvenir, etape.avant, etape.fait, etape.lieu, etape.ici, etape.conversations, etape.conversation])].join('|');
      if (blocs.length && (vu?.cle !== cle || vu.contenu !== contenu)) {
        vu = { cle, contenu };
        dedans.dire(blocs);
      }
      if (!avant && etape.vivante) dedans.auBout();
    } else if (dedans) {
      dedans.element.remove();
      dedans = vu = null;
    }
  }

  return {
    element,
    /** Ce qu'elle dit maintenant : une étape d'etapes.mjs, avec son contenu ; `montree` : la dernière à montrer ce qu'elle fait. */
    dire(suite) {
      etape = etape?.contenu && !suite.contenu && etape.appel === suite.appel ? { ...suite, contenu: etape.contenu } : suite;
      const dite = ligneDite(etape),
        cle = JSON.stringify([dite, ouvrante(), Boolean(etape.vivante)]);
      if (cle !== dessine) {
        dessine = cle;
        const nom = dite.signe || dite.icone;
        if (signeDit.dataset.nom !== nom) {
          signeDit.dataset.nom = nom;
          signeDit.replaceChildren(dite.signe ? signe(dite.signe) : icone(dite.icone));
        }
        verbe.textContent = dite.verbe;
        if (objet.textContent !== dite.objet) objet.textContent = dite.objet;
        entier = dite.entier;
        // Son temps à part : le petit chat n'a la place que du mot.
        const [mot, ...temps] = dite.bout.split(' · ');
        bout.replaceChildren(mot, ...temps.map(un => noeud('span', { classe: 'ligne-temps', texte: ' · ' + un })));
        motif = motifDit(etape);
        sousLaSouris();
        element.className = ['etape', etape.vivante && 'vive', dite.fort && 'forte', dite.barre && 'barree', dite.parti && 'partie'].filter(Boolean).join(' ');
        bouton.disabled = !clic && !ouvrante();
      }
      montrer();
    },
    /** Ouverte maintenant (les essais). */
    ouverte: () => ouverte,
  };
}

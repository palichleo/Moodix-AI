/**
 * La mise à jour d'Axolithe, sans jamais prendre la page : le petit bloc en bas à gauche des Paramètres, la barre en bas à
 * gauche de la fenêtre pendant qu'elle se prépare, la notification avant qu'Axolithe redémarre, et un mot au retour.
 *
 * Le serveur sait où elle en est (`GET /api/updates/install`) : la page le relit, et le dit. Une page rechargée au milieu
 * la reprend. Axolithe ne redémarre que quand tout est prêt, que plus rien n'est en cours, et que la notification a eu le
 * temps d'être lue ; la page donne alors tout ce qu'elle tient (`session`), et la page suivante le reprend.
 */
import { bouton, boutonIcone } from '../composants/bouton.mjs';
import { noeud } from '../composants/noeud.mjs';
import * as leVif from '../vivant/vif.mjs';

/** Le pas des questions au serveur, le temps de lire la notification, et le temps qu'elle reste quand rien ne se passe. */
export const PAS = 500,
  LIRE = 8000,
  RESTE = 14000;
/** Sans nouvelles du serveur suivant après ce temps, Axolithe n'a pas redémarré. */
const RETOUR = 360_000;
const MOTS_DU_RETOUR = 4600;

const MO = 1024 ** 2;
const mo = octets => Math.max(0, Math.round(octets / MO)).toLocaleString('fr-FR');

/** « 21 décembre · 84 Mo » : ce que le canal dit de la version ; ce qu'il ne dit pas n'y est pas. */
export function ditDeLaVersion({ date = '', size = 0 } = {}, maintenant = new Date()) {
  const [, an, mois, jour] = /^(\d{4})-(\d\d)-(\d\d)/.exec(date) ?? [],
    le = an ? new Date(Number(an), Number(mois) - 1, Number(jour)) : null,
    annee = le && le.getFullYear() !== maintenant.getFullYear() ? { year: 'numeric' } : {};
  return [le && le.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', ...annee }), size > 0 && `${mo(size)} Mo`]
    .filter(Boolean)
    .join(' · ');
}

/** Ce qui doit finir avant qu'Axolithe redémarre, tel que la barre le dit. */
const DABORD = {
  creation: 'Dès que la création sera finie',
  reponse: 'Dès que la réponse sera finie',
  vous: 'Dès que vous aurez répondu à Axolithe',
  telechargement: 'Dès que le téléchargement en cours sera fini',
  travail: 'Dès que ce qui est en cours sera fini',
};

/**
 * Ce que le bloc et la barre montrent de `suivi` : { titre, mot, bulle, fait (0 à 1, ou null), gestes }. `installee` : la
 * version qui tourne. `couve` : plus rien n'avance, elle attend ou redémarre.
 */
export function ditDeLaMiseAJour(suivi, installee = '') {
  const titre = `Axolithe ${suivi.version || installee}`,
    dit = (mot, champs = {}) => ({ titre, mot, bulle: '', fait: null, gestes: [], ...champs });
  switch (suivi.etat) {
    case 'cherche':
      return dit('Recherche…', { titre: `Axolithe ${installee}` });
    case 'disponible':
      return dit(ditDeLaVersion(suivi), { titre: titre + ' est disponible', gestes: ['installer'] });
    case 'telechargement':
      return dit(`Téléchargement, ${mo(suivi.fait)} Mo sur ${mo(suivi.total)}`, { fait: suivi.total ? suivi.fait / suivi.total : 0, gestes: ['annuler'] });
    case 'installation':
      return dit('Installation', { fait: suivi.total ? suivi.fait / suivi.total : 0, gestes: ['annuler'] });
    case 'attend':
      return dit(DABORD[suivi.attend] ?? DABORD.travail, { fait: 1, couve: true, gestes: ['annuler'] });
    case 'annonce':
      return dit('Axolithe va redémarrer', { fait: 1, couve: true, gestes: ['annuler'] });
    case 'redemarrage':
      return dit('Axolithe redémarre', { fait: 1, couve: true });
    case 'echec':
      return dit(suivi.mot, { bulle: suivi.raison ?? '', gestes: suivi.sansReprise ? ['fermer'] : ['reessayer', 'plus-tard'] });
    default:
      return dit(suivi.mot ?? '', { titre: `Axolithe ${installee}`, bulle: suivi.raison ?? '', gestes: ['chercher'] });
  }
}

/** Ce qui a manqué, et qu'Axolithe marche toujours. */
export function ditDeLEchec(quoi, installee) {
  const suite = `Axolithe ${installee} continue de fonctionner.`;
  if (quoi === 'telechargement') return `Le téléchargement s’est coupé. ${suite}`;
  if (quoi === 'installation') return `L’installation n’a pas abouti. ${suite}`;
  if (quoi === 'session') return `Votre travail n’a pas pu être enregistré : Axolithe ne redémarre pas. ${suite}`;
  if (quoi === 'retour') return `La nouvelle version n’a pas démarré. ${suite}`;
  if (quoi === 'muet') return 'Axolithe n’a pas redémarré. Fermez-le, puis rouvrez-le.';
  return `La mise à jour n’a pas abouti. ${suite}`;
}

/**
 * `version` est-elle plus récente que `installee` ? Un programme de travail (x.y.z-dev) vient avant x.y.z, et n'est jamais
 * plus récent qu'un autre de sa sorte.
 */
export function plusRecente(version, installee) {
  const lire = valeur => {
      const lue = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(String(valeur ?? ''));
      return lue && [Number(lue[1]), Number(lue[2]), Number(lue[3]), lue[4] ? 0 : 1];
    },
    [celleCi, celleLa] = [lire(version), lire(installee)];
  if (!celleCi || !celleLa) return false;
  const rang = celleCi.findIndex((nombre, i) => nombre !== celleLa[i]);
  return rang >= 0 && celleCi[rang] > celleLa[rang];
}

/**
 * Ce que le bloc dit après une recherche : « À jour » seulement quand elle a eu sa réponse. Une source muette, ou qui
 * répond une erreur, est « Vérification impossible », sa raison dans la bulle ; celle du lancement, pas encore revenue, ne
 * dit rien et ne compte pas (`faite`).
 */
export function ditDeLaRecherche({ available = false, error = '', checked = true } = {}, heure = '') {
  if (available) return { mot: '', raison: '', faite: true };
  if (error) return { mot: 'Vérification impossible', raison: 'Vérification impossible : ' + error, faite: true };
  if (checked === false) return { mot: '', raison: '', faite: false };
  return { mot: 'À jour · vérifié à ' + heure, raison: '', faite: true };
}

/**
 * Le bloc, la barre et la notification, branchés. `bloc` : la section des Paramètres. Ce que la page donne :
 * - `api(route, corps)`, `suivant()` (ce que dit le serveur qui répond maintenant : jeton, `updating`), `jeton()` ;
 * - `installee()` : la version qui tourne ; `trouvee(version)` : celle qui est proposée, ou '' ;
 * - `occupeIci()` : ce que la page fait et que le serveur ne voit pas encore ('creation'…), ou '' ;
 * - `permettre(acceptes, { seul })` : faux, Axolithe ne doit pas redémarrer et la version reste proposée ; demandé au clic, et de
 *   nouveau juste avant de redémarrer (`seul` : sans geste de personne). `acceptes` : ce qui l'a déjà été, d'une fois à l'autre ;
 * - `figer(oui)` : plus rien ne se lance, le temps de redémarrer ; `enregistrer()` : tout ce qui se garde est gardé (faux :
 *   ce n'est pas possible) ; `session()` : ce que la page suivante reprendra ; `rendre(jeton, session)` : la session telle
 *   qu'elle est au dernier instant, donnée au serveur suivant ; `recharger()` ;
 * - `annoncee(oui)` : le redémarrage est annoncé, ou ne l'est plus ; `dire(mots)` : pour un lecteur d'écran.
 */
export function setupMiseAJour({
  bloc,
  api,
  suivant,
  jeton,
  installee,
  trouvee = () => {},
  occupeIci = () => '',
  permettre = async () => true,
  figer = () => {},
  enregistrer = async () => true,
  session = () => ({}),
  rendre = async () => {},
  recharger = () => location.reload(),
  annoncee = () => {},
  dire = () => {},
  doc = document,
  pause = ms => new Promise(suite => setTimeout(suite, ms)),
  maintenant = () => Date.now(),
  vivant = leVif,
}) {
  let suivi = { etat: 'repos', version: '', mot: '' },
    offre = null,
    verifieLe = 0,
    // Chaque suivi a son numéro : annulé, celui d'avant s'arrête de lui-même.
    numero = 0,
    enCours = false,
    demande = false,
    acceptes = new Set(),
    annonce = false;

  const GESTES = {
    installer: large => bouton({ mot: 'Mettre à jour', sorte: 'oui', classe: large ? 'large' : '', action: () => void installer() }),
    annuler: () => bouton({ mot: 'Annuler', sorte: 'doux', action: () => void annuler() }),
    reessayer: () => bouton({ mot: 'Réessayer', sorte: 'creux', action: () => void installer() }),
    'plus-tard': () => bouton({ mot: 'Plus tard', sorte: 'doux', action: () => void annuler() }),
    fermer: () => bouton({ mot: 'Fermer', sorte: 'doux', action: () => void annuler() }),
    chercher: () => boutonIcone({ icone: 'refaire', nom: 'Chercher une mise à jour d’Axolithe', action: () => void chercher({ encore: true }) }),
  };
  /** Le bloc ou la barre : les mêmes mots, la même avancée, les mêmes gestes ; chacun sa place (mise-a-jour.css). */
  function piece(classe) {
    const titre = noeud('p', { classe: 'maj-titre' }),
      mot = noeud('p', { classe: 'maj-mot' }),
      // La couronne de l'installateur, dans une petite case ; dessinée à la première avancée, pas avant.
      astre = noeud('div', { classe: 'maj-astre', role: 'progressbar', 'aria-label': 'Mise à jour d’Axolithe', 'aria-valuemin': '0', 'aria-valuemax': '100' }),
      gestes = noeud('div', { classe: 'maj-gestes' }),
      element = noeud('div', { classe: 'neuf ' + classe }, titre, mot, astre, gestes);
    let montres = '',
      couronne = null;
    return {
      element,
      peindre(dit, etat) {
        element.dataset.etat = etat;
        if (titre.textContent !== dit.titre) titre.textContent = dit.titre;
        if (mot.textContent !== dit.mot) mot.textContent = dit.mot;
        if (dit.bulle) mot.dataset.tip = dit.bulle;
        else delete mot.dataset.tip;
        astre.hidden = dit.fait === null;
        if (dit.fait !== null) {
          const fait = Math.min(1, Math.max(0, dit.fait));
          if (!couronne) astre.append((couronne = vivant.vif('eclipse')));
          vivant.avancer(couronne, dit.couve ? null : fait, { lumiere: dit.couve ? 'attend' : 1 });
          astre.setAttribute('aria-valuenow', String(Math.round(fait * 100)));
        }
        // Les gestes ne sont refaits que quand ils changent : un bouton visé reste sous la souris et garde le clavier.
        if (montres === dit.gestes.join()) return;
        montres = dit.gestes.join();
        gestes.replaceChildren(...dit.gestes.map(geste => GESTES[geste](classe === 'maj-bloc')));
      },
    };
  }
  const auBloc = piece('maj-bloc'),
    barre = piece('maj-barre');
  bloc.replaceChildren(auBloc.element);
  barre.element.hidden = true;
  doc.body.append(barre.element);

  /** Ce qui en est montré : le bloc toujours, la barre tant que quelque chose se prépare ou a manqué. */
  function poser(suite) {
    const avant = suivi.etat;
    suivi = { ...suite };
    const dit = ditDeLaMiseAJour(suivi, installee()),
      montree = !['repos', 'cherche', 'disponible'].includes(suivi.etat);
    auBloc.peindre(dit, suivi.etat);
    barre.peindre(dit, suivi.etat);
    barre.element.hidden = !montree;
    if (montree) doc.body.dataset.maj = 'oui';
    else delete doc.body.dataset.maj;
    if (montree && suivi.etat !== avant) dire(suivi.etat === 'telechargement' ? 'Téléchargement de la mise à jour.' : dit.mot);
  }
  /** Au repos : la version proposée, sinon ce que la dernière recherche a dit. */
  const auRepos = () => poser(offre?.disponible ? { etat: 'disponible', ...offre } : { etat: 'repos', version: '', mot: offre?.mot ?? '', raison: offre?.raison ?? '' });

  /** `encore` : le bouton, ou les Paramètres ouverts longtemps après ; au lancement, ce que le serveur a déjà lu. */
  async function chercher({ encore = false } = {}) {
    const libre = () => !enCours && !['echec', 'redemarrage'].includes(suivi.etat);
    if (encore && libre()) poser({ etat: 'cherche', version: '' });
    try {
      const lu = await (await api(encore ? 'updates?refresh=1' : 'updates')).json(),
        // Proposée seulement si elle est plus récente que celle qui tourne.
        disponible = lu.available === true && plusRecente(lu.version, installee()),
        dit = ditDeLaRecherche({ ...lu, available: disponible }, new Date(maintenant()).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }));
      if (dit.faite) verifieLe = maintenant();
      offre = disponible ? { disponible, version: lu.version, date: lu.date, size: lu.size } : dit;
      trouvee(disponible ? lu.version : '');
      if (encore) dire(disponible ? 'Mise à jour disponible.' : lu.error ? 'Vérification impossible.' : 'Aucune mise à jour trouvée.');
    } catch {
      if (!offre?.disponible) offre = { mot: 'Vérification impossible', raison: 'Vérification impossible (hors ligne ?)' };
    }
    if (libre()) auRepos();
  }

  // ---------- la notification : en haut à droite, au-dessus de tout, même des Paramètres ouverts
  const avis = noeud(
    'div',
    { classe: 'neuf maj-avis', role: 'alert', popover: 'manual' },
    noeud('p', { classe: 'maj-avis-titre', texte: 'Axolithe va redémarrer' }),
    noeud('p', { texte: 'Ne lancez pas de création. Tout ce que vous faites est enregistré et revient au retour.' }),
  );
  doc.body.append(avis);
  let paruLe = null,
    fenetreDessus = null;
  const visible = () => paruLe !== null;
  function montrerAvis() {
    if (!visible()) paruLe = maintenant();
    avis.classList.remove('part');
    fenetreDessus = doc.querySelector('dialog:modal');
    avis.showPopover?.();
  }
  /** Une fenêtre ouverte depuis passerait dessus : elle est remise au-dessus, sans rejouer son arrivée. */
  function garderDessus() {
    const dessus = doc.querySelector('dialog:modal');
    if (!visible() || dessus === fenetreDessus) return;
    fenetreDessus = dessus;
    avis.classList.add('la');
    avis.hidePopover?.();
    avis.showPopover?.();
  }
  async function replierAvis() {
    if (!visible()) return;
    paruLe = null;
    avis.classList.add('part');
    await pause(260);
    if (visible()) return;
    avis.classList.remove('part', 'la');
    avis.hidePopover?.();
  }

  function annoncer(oui) {
    if (annonce === oui) return;
    annonce = oui;
    annoncee(oui);
    if (oui) montrerAvis();
    else void replierAvis();
  }

  function rater(quoi, { raison = '', version = suivi.version, sansReprise = false } = {}) {
    enCours = false;
    numero++;
    annoncer(false);
    poser({ etat: 'echec', version, mot: ditDeLEchec(quoi, installee()), raison, sansReprise });
  }

  /** « Mettre à jour », « Réessayer ». */
  async function installer() {
    if (enCours || demande) return;
    // « Réessayer » garde ce qui a été accepté.
    if (suivi.etat !== 'echec') acceptes = new Set();
    demande = true;
    const permis = await permettre(acceptes, { seul: false }).finally(() => (demande = false));
    if (!permis || enCours) return;
    enCours = true;
    const ce = ++numero;
    poser({ etat: 'telechargement', version: offre?.version ?? suivi.version, fait: 0, total: offre?.size ?? 0 });
    try {
      await api('updates/install', {});
    } catch (erreur) {
      if (ce === numero) rater('', { raison: erreur.message });
      return;
    }
    if (ce === numero) await suivre(ce);
  }
  /** « Annuler », « Plus tard » : la version reste proposée, et la file des créations repart. */
  async function annuler() {
    numero++;
    enCours = false;
    annoncer(false);
    auRepos();
    await api('updates/cancel', {}).catch(() => {});
  }

  async function suivre(ce) {
    let aAttendu = false;
    for (;;) {
      let dit = null;
      try {
        dit = await (await api('updates/install')).json();
      } catch {
        // Un serveur occupé un instant : la question suivante.
      }
      if (ce !== numero) return;
      const etape = dit?.step === 'install' ? 'installation' : 'telechargement',
        version = dit?.version;
      if (dit?.state === 'error') return rater(suivi.etat === 'telechargement' ? 'telechargement' : 'installation', { raison: dit.error, version });
      if (dit && !['preparing', 'waiting', 'ready', 'restarting'].includes(dit.state)) {
        // Annulée d'une autre page.
        enCours = false;
        annoncer(false);
        return auRepos();
      }
      if (dit?.state === 'preparing') poser({ etat: etape, version, fait: dit.received, total: dit.total });
      if (dit && (dit.state !== 'preparing' || etape === 'installation')) annoncer(true);
      garderDessus();
      if (['waiting', 'ready'].includes(dit?.state)) {
        const attend = dit.state === 'waiting' ? dit.for || 'travail' : occupeIci();
        if (attend) {
          aAttendu = true;
          poser({ etat: 'attend', version, attend });
        } else {
          poser({ etat: 'annonce', version });
          // Repliée pendant l'attente, elle revient avant qu'Axolithe ne redémarre.
          montrerAvis();
          if (maintenant() - paruLe >= LIRE) {
            const permis = await permettre(acceptes, { seul: true });
            if (ce !== numero) return;
            if (!permis) return annuler();
            if (await redemarrer(ce, version)) return;
          }
        }
      }
      if (aAttendu && suivi.etat === 'attend' && visible() && maintenant() - paruLe > RESTE) void replierAvis();
      await pause(PAS);
      if (ce !== numero) return;
    }
  }

  /** Vrai : Axolithe redémarre, ou ne le peut pas ; faux : quelque chose vient de commencer, il attend encore. */
  async function redemarrer(ce, version) {
    figer(true);
    const avant = jeton();
    try {
      if (!(await enregistrer())) throw Object.assign(new Error('La conversation n’a pas pu être enregistrée.'), { quoi: 'session' });
      if (ce !== numero) {
        figer(false);
        return true;
      }
      await api('updates/restart', { session: session() });
    } catch (erreur) {
      figer(false);
      if (erreur?.busy) return false;
      await api('updates/cancel', {}).catch(() => {});
      if (ce === numero) rater(erreur?.quoi ?? '', { raison: erreur.message, version });
      return true;
    }
    poser({ etat: 'redemarrage', version });
    for (const fin = maintenant() + RETOUR; maintenant() < fin; await pause(PAS)) {
      const la = await suivant().catch(() => null);
      if (!la?.token || la.token === avant || la.updating) continue;
      // Ce qui a été écrit pendant qu'Axolithe redémarrait.
      await rendre(la.token, session()).catch(() => {});
      recharger();
      return true;
    }
    figer(false);
    rater('muet', { version, sansReprise: true });
    return true;
  }

  // ---------- au retour, sous la roue
  const retour = noeud('p', { classe: 'neuf maj-retour', role: 'status', hidden: true });
  doc.body.append(retour);
  async function installeeDite(version = installee()) {
    retour.textContent = `Axolithe ${version} est installé`;
    retour.hidden = false;
    await pause(MOTS_DU_RETOUR);
    retour.classList.add('part');
    await pause(400);
    retour.hidden = true;
    retour.classList.remove('part');
  }

  auRepos();
  return {
    chercher,
    /** Les Paramètres s'ouvrent : cherchée de nouveau si la dernière recherche a dix minutes. */
    ouverts: () => maintenant() - verifieLe > 600_000 && void chercher({ encore: true }),
    /** « Redémarrer » : la barre le dit pendant ce temps. */
    redemarre: oui => (oui ? poser({ etat: 'redemarrage', version: '' }) : auRepos()),
    /** La page rechargée au milieu d'une mise à jour : elle la suit de nouveau. */
    async reprendre() {
      const dit = await api('updates/install').then(reponse => reponse.json(), () => null);
      if (enCours || demande || !['preparing', 'waiting', 'ready'].includes(dit?.state)) return;
      enCours = true;
      await suivre(++numero);
    },
    installeeDite,
    /** De retour, mais sur la version d'avant : la nouvelle n'a pas démarré. Elle n'est plus proposée. */
    revenue: raison => rater('retour', { raison, version: '', sansReprise: true }),
    enCours: () => enCours,
  };
}

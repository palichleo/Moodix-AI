/**
 * Un film dans le Chat, le même élément du début à la fin : ses plans arrivent, attendent votre accord, se créent un à un, puis
 * il se lit là. C'est la bobine du Studio, pas une copie : la vue du serveur dit tout, relue quand la bobine change.
 */
import { noeud } from '../../composants/noeud.mjs';
import { pause } from '../creations/suivi.mjs';
import { suivreLaVue } from '../creations/vue.mjs';
import { blocDuFilm } from './bloc.mjs';
import { demandeDesPlans, ligneDuFilm } from './demande.mjs';
import { ligneDEcriture } from './ecriture.mjs';
import { filmFini } from './fini.mjs';
import { filmPose } from './garde.mjs';
import { garnir } from './garnir.mjs';
import { gestesDuFilm } from './gestes.mjs';
import { DISPARUE, PAS_ECRITS, RIEN_LANCE, resteACreer } from './mots.mjs';
import { regarder, suiviDuFilm } from './suivi.mjs';

/** Le dernier plan fait se regarde un instant avant que le film ne prenne la place de ses plans, en millisecondes. */
const REGARD = 900;
/** Avant ce délai, l'attente d'un plan ne se dit pas. */
const ATTENTE = 400;

/**
 * `cle`, `talkId`, `appel` : le film que cet appel a demandé dans cette conversation. `page` (films.mjs) : `api` ; `demandes` ;
 * `ouvrir(prise)`, `vignette(prise)` ; `ecriture` (ecriture.mjs) ; `garder(talkId, appel, contenu)` ; `versStudio(bobine)` ;
 * `auStudio(bobine)` : elle y est déjà à l'écran ; `pourquoiAttendre(talkId)` ; `quandAttend(talkId, oui)` ; `quandBouge()` ;
 * `projet(talkId)` : celui de la conversation, où va ce qui se crée ; `notice(texte)`.
 */
export function filmDuChat({ cle, talkId, appel, page }) {
  const { api, ecriture, ouvrir, vignette, notice } = page,
    element = noeud('section', { classe: 'film', role: 'group', 'aria-label': 'Film' }),
    // Ce que le serveur en dit ; pourquoi il n'a pas pu partir.
    [note, refus] = [1, 2].map(() => noeud('p', { classe: 'message-note', role: 'status' }));
  let texte = '',
    bobine = null,
    suivi = null,
    gestes = null,
    vue = null,
    // Où il en est : le serveur en écrit encore, ou a tout dit ; le Studio l'écrit (sa ligne) ; ses plans viennent d'être demandés.
    ecrit = false,
    acheve = false,
    ecritLa = null,
    lance = false,
    // Demandé depuis le Studio ; sa bobine n'est plus là ; vous n'avez pas voulu de ses plans ; ce que son export a donné.
    duStudio = false,
    disparue = false,
    refusee = false,
    exporte = null,
    fini = null,
    ligne = { dite: '', occuper() {} },
    // À l'écran ; le travail regardé ; ce que la file disait de lui.
    vu = false,
    regard = { travail: '', arret: null },
    enFile = null,
    delai = 0,
    peinture = 0;

  const plans = etat => (vue?.plans ?? []).filter(plan => plan.etat === etat),
    enRoute = () => plans('attend').length + plans('encours').length > 0,
    bloc = blocDuFilm({
      arreter() {
        refusee = false;
        void gestes.arreter();
      },
      regler: (plan, secondes) => gestes.regler(plan, secondes),
      refaire: plan => gestes.refaire(plan),
      ouvrir,
      vignette,
    }),
    demande = demandeDesPlans({
      demandes: page.demandes,
      cle,
      talkId,
      film: element,
      gestes: { creer, refuser, changer, versStudio: () => page.versStudio(bobine) },
    });

  // ---------- ce qui se montre
  /** La ligne grise sous le film ; la même ne se redessine pas. */
  function grise(phrase, boutons = []) {
    const dite = JSON.stringify([phrase, boutons.map(un => un.mot)]);
    if (ligne.dite !== dite) ligne = { ...ligneDuFilm(phrase, boutons), dite };
    return ligne.element;
  }
  /** Ses plans restent à créer, ou son export est fait. */
  function dessous() {
    if (demande.posee() || ecrit || lance || enRoute()) return null;
    const nombre = plans('a-creer').length;
    if (nombre) return grise(refusee ? RIEN_LANCE : resteACreer(nombre), [{ mot: 'Créer', action: creer }, { mot: 'Modifier', action: () => demander({ sousLeFilm: true }) }]);
    return exporte && grise(exporte.dit, exporte.prise ? [{ mot: 'Voir', action: () => ouvrir(exporte.prise) }] : []);
  }
  /** Ses plans, ou lui une fois qu'ils sont tous faits : le dernier s'ouvre d'abord en entier. */
  function corps(celle) {
    const faits = !ecrit && vue.plans.every(plan => plan.etat === 'fait'),
      fins = !faits || bloc.element.parentElement === element ? bloc.mettre(vue, { ecrit, arretable: enRoute() }) : [];
    if (!faits) return bloc.element;
    if (fins.length) {
      void Promise.all(fins)
        .then(() => pause(REGARD))
        .then(() => celle === peinture && peindre());
      return bloc.element;
    }
    fini ??= filmFini({ api, ouvrir, vignette, exporter, versStudio: () => page.versStudio(bobine), rater: notice });
    fini.mettre(vue);
    return fini.element;
  }
  function contenu(celle) {
    if (disparue) return [grise(DISPARUE)];
    if (ecritLa) return [ecritLa.element];
    if (vue?.plans.length) return [corps(celle), demande.element, note.textContent && note, !demande.posee() && refus.textContent && refus, dessous()];
    if (ecrit || (bobine && !vue && !note.textContent)) return [];
    return [grise(note.textContent || PAS_ECRITS, [{ mot: 'Écrire les plans', action: () => ecrire({ clic: true }) }])];
  }
  function peindre() {
    const celle = ++peinture;
    if (demande.posee() && (!plans('a-creer').length || enRoute())) fermerLaDemande();
    else if (demande.posee()) demande.redire(dit());
    garnir(element, contenu(celle));
    if (vue) element.setAttribute('aria-label', `Film : ${vue.name}`);
    surveiller();
    expliquerLAttente();
    page.quandBouge();
  }
  /** Le plan qui se crée avance sous les yeux : regardé seulement tant qu'on le voit. */
  function surveiller() {
    const plan = vu ? plans('encours').find(un => un.travail) : null,
      travail = plan?.travail ?? '';
    if (travail === regard.travail) return;
    regard.arret?.abort();
    regard = { travail, arret: new AbortController() };
    if (travail) void regarder(api, travail, { signal: regard.arret.signal, dire: ou => bloc.dire(plan.id, ou), fini: suivi.lire });
  }
  /** Aucun de ses plans ne se crée : ce que le premier attend, s'il attend. */
  function expliquerLAttente() {
    clearTimeout(delai);
    const [premier] = plans('attend');
    if (!premier || !vu || plans('encours').length) return;
    delai = setTimeout(async () => bloc.attendre(premier.id, await page.pourquoiAttendre(talkId)), ATTENTE);
  }

  // ---------- la bobine, au serveur
  function suivre(ou) {
    if (suivi) return;
    bobine = ou;
    suivi = suiviDuFilm({
      api,
      projet: () => page.projet(talkId),
      id: ou.id,
      recue(neuve) {
        vue = neuve;
        disparue = false;
        peindre();
      },
      perdue(erreur) {
        disparue = erreur.status === 404;
        if (disparue) fermerLaDemande();
        else if (!vue) note.textContent = erreur.message;
        peindre();
      },
    });
    gestes = gestesDuFilm({ api, bobine, talkId, projet: () => page.projet(talkId), suivi, plans, notice });
  }
  /** Hors de vue et sans rien demander, il ne se relit pas : il le sera quand on le reverra. */
  function relire() {
    if (vu || ecrit || demande.posee()) void suivi?.lire();
  }

  // ---------- la demande, et vos gestes
  const dit = () => ({ nombre: plans('a-creer').length, choix: vue.choix ?? [], phrase: refus.textContent, auStudio: page.auStudio(bobine) });
  function demander(options) {
    refus.textContent = '';
    demande.poser(dit(), options);
    page.quandAttend(talkId, true);
    peindre();
  }
  function fermerLaDemande() {
    if (!demande.posee()) return;
    demande.retirer();
    page.quandAttend(talkId, false);
  }
  function refuser() {
    refusee = true;
    refus.textContent = '';
    fermerLaDemande();
    peindre();
  }
  function occuper(oui) {
    demande.occuper(oui);
    ligne.occuper(oui);
  }
  async function creer() {
    occuper(true);
    refus.textContent = '';
    lance = true;
    try {
      await gestes.creer();
      refusee = false;
      note.textContent = '';
    } catch (erreur) {
      refus.textContent = erreur.message;
    }
    lance = false;
    occuper(false);
    peindre();
  }
  async function changer(change) {
    occuper(true);
    refus.textContent = '';
    await gestes.changer(change);
    occuper(false);
    peindre();
  }
  async function exporter() {
    exporte = { dit: 'Export du film…' };
    peindre();
    exporte = await gestes.exporter();
    peindre();
  }
  /** Axolithe l'écrit au Studio : sur sa bobine ouverte, dans une neuve, ou de nouveau dans la sienne restée vide. */
  async function ecrire({ clic = false } = {}) {
    let issue = null;
    note.textContent = '';
    try {
      if (bobine) return ecriture.encore(texte, bobine);
      if (duStudio) {
        ecritLa = ligneDEcriture(ecriture.arreter);
        peindre();
        issue = await ecriture.ici(texte, { talkId, clic, dire: ecritLa.dire });
      } else issue = { bobine: await ecriture.neuve(texte, talkId), note: '' };
      if (issue) {
        suivre(issue.bobine);
        void page.garder(talkId, appel, filmPose(texte, issue.bobine));
        await suivi.lire();
      }
    } catch (erreur) {
      note.textContent = erreur.message;
    }
    ecritLa = null;
    if (issue) note.textContent = issue.note;
    if (issue && duStudio && plans('a-creer').length) demander();
    else peindre();
  }

  /** Écrit, ou coupé en chemin : ses plans partent seuls, ou se demandent. `arrete` : par vous, rien ne se demande. */
  async function finirDEcrire({ enFile: partis = false, retenu = '' } = {}, { arrete = false } = {}) {
    acheve = true;
    note.textContent = retenu;
    await suivi?.lire();
    ecrit = false;
    if (!partis && !arrete && plans('a-creer').length) demander();
    else peindre();
  }

  suivreLaVue(element, oui => {
    vu = oui;
    surveiller();
    relire();
  });
  return {
    element,
    talkId,
    /** L'identifiant de sa bobine, '' tant qu'il n'en a pas ; il attend votre réponse. */
    bobine: () => bobine?.id ?? '',
    attend: () => demande.posee(),
    /** Un plan écrit en entier par le serveur, déjà dans la bobine : sa ligne, tout de suite. */
    plan({ bobine: ou, rang, plan }) {
      ecrit = true;
      suivre({ projet: ou.projet, id: ou.id, nom: ou.name });
      vue ??= { name: ou.name, plans: [], secondes: 0 };
      if (vue.plans.some(un => un.id === plan.id)) return;
      vue = { ...vue, plans: [...vue.plans, { ...plan, rang, etat: 'a-creer' }], secondes: vue.secondes + (plan.secondes ?? 0) };
      peindre();
    },
    ecrit: finirDEcrire,
    /** Sa réponse est finie sans que cette page ait su qu'il était écrit (des événements perdus). */
    finir: () => ecrit && !acheve && finirDEcrire(),
    /** Demandé du petit chat du Studio : écrit sur sa bobine ouverte. */
    poser(sien) {
      texte = sien;
      duStudio = true;
      void ecrire();
    },
    /** Relu dans sa conversation (garde.mjs) ; `vivante` : sa réponse se fait encore. */
    relu({ demande: sienne, bobine: ou, erreur }, { vivante = false } = {}) {
      texte = sienne;
      // (Tant qu'il s'écrit, ce qui en est gardé dit qu'il s'est arrêté là : vrai si Axolithe se fermait maintenant.)
      ecrit = vivante && Boolean(ou && erreur) && !acheve;
      if (erreur && !vivante) note.textContent = erreur;
      if (ou) suivre(ou);
      peindre();
      relire();
    },
    /** Un autre message est parti : ce qu'il demandait ne se demande plus. */
    laisser() {
      if (demande.posee()) refuser();
    },
    /** Sa bobine a été écrite, d'où que ce soit ; ce que cette page montre déjà ne se relit pas. */
    bobineEcrite({ id, revision, name, retiree }) {
      if (id !== bobine?.id) return;
      // (Un nouveau nom ne change pas la révision.)
      const renommee = Boolean(name && vue && name !== vue.name);
      if (suivi.apprendre(revision) || renommee || retiree) relire();
    },
    /** La file des créations a changé : relu si l'un de ses plans y a bougé. */
    fileChangee(elements) {
      const siens = elements.filter(un => bobine && un.bobine?.id === bobine.id),
        dite = JSON.stringify(siens.map(({ bobine: ou, etat, jobId, erreur }) => [ou.plan, etat, jobId, erreur]));
      // (La première fois, c'est la vue qui dit s'il y avait des plans.)
      if (dite === (enFile ?? (enRoute() || plans('echec').length ? '' : '[]'))) return expliquerLAttente();
      enFile = dite;
      relire();
    },
    relire,
  };
}

/**
 * Un tour de Moodix AI conduit par le serveur Rust (rust/ARCHITECTURE.md § 7) : la page envoie la demande
 * (`POST /api/tours`), suit le fil (`tour`) et montre ce qui arrive, comme sendMessage le montrait quand elle
 * conduisait le tour elle-même. Fermée, rechargée ou ouverte deux fois, rien ne se perd : le tour continue au serveur,
 * et la page qui revient le reprend (`reprendre`).
 *
 * Le dessin ne change pas : chaque bloc, chaque ligne, chaque note sont faits par les mêmes fonctions de app.js
 * (`ui`). Ce module n'existe que tant que l'ancien serveur Node vit à côté : il partira avec lui, sendMessage étant
 * alors ce chemin seul.
 */
import { CALL_WRITTEN, callAt, closedCalls, ouvreUnTour, spokenText } from './transcript.mjs';
import { fillCopies } from './session-copies.mjs';
import { thinkingLevel } from './model-choice.mjs';
import { saidMark } from './take-tile.mjs';
import { departDuBloc } from './chat/trace/etapes.mjs';

const FINIS = ['fini', 'interrompu', 'echec'];
/** Le modèle est chargé : il répond, ou le tour en est plus loin. */
// (`file` : une création acceptée attend derrière une autre ; le modèle a fini d'être attendu.)
const MODELE_LA = ['modele', 'outil', 'effet', 'attente', 'file', ...FINIS];
/** Une création finie, le modèle du chat revient sur la carte : ses prises sont déjà là. */
const PRISES_PRETES = 'Vos prises sont prêtes. Moodix AI revient sur la carte graphique pour vous répondre.';
/** Les mots du modèle se dessinent au plus une fois par ce temps (ms) : mettre en forme un long texte coûte. Page cachée, personne ne les lit. */
const ENTRE_DEUX_DESSINS = 55,
  PAGE_CACHEE = 1000;
const aRedessiner = dessinee => performance.now() - dessinee > (globalThis.document?.hidden ? PAGE_CACHEE : ENTRE_DEUX_DESSINS);

/** Le tour attend l'accord de l'utilisateur pour un outil d'agent (une commande, une écriture hors du Workspace). */
const attendUnAccord = tour => tour?.etat === 'attente' && tour?.attente?.kind === 'accord';

/** Un accord, ou « Continuer ? » quand le message a fait un bloc de réponses du modèle (chat/demandes/accords.mjs). */
const ACCORDS = ['accord', 'continuer'];
const attendVotreAccord = tour => tour?.etat === 'attente' && ACCORDS.includes(tour?.attente?.kind);

/**
 * L'étape en cours telle que la frise la montre. Une attente dit qui est attendu : vous, seulement quand le tour attend
 * vraiment (« votre accord · npm test », « votre réponse · Krea 2 ») ; sinon ce qu'il attend (« son tour », « la fin de
 * la création »).
 */
export const etapeDite = tour =>
  tour?.etat === 'attente' && tour.etape?.genre === 'attend'
    ? { ...tour.etape, [attendUnAccord(tour) ? 'accord' : 'reponse']: true }
    : (tour?.etape ?? null);

/**
 * La demande d'accord suit chaque état du tour : montrée tant qu'il l'attend, retirée dès qu'il n'attend plus (répondu
 * ici ou dans un autre onglet, arrêté, fini).
 */
function suivreLAccord(ui, { id, talkId, etat, tour }) {
  ui.accord({ tourId: id, talkId, demande: attendVotreAccord({ ...tour, etat }) ? tour.attente : null });
}
/** Ce qui distingue une question du tour d'une autre : déjà montrée, elle ne se repose pas. */
const quelle = demande => demande?.verifier?.id ?? demande?.requestId ?? demande?.call?.id ?? demande?.id;
/** Le tour attend la réponse à une question (pas un accord, que chaque état redit) que la page n'a pas montrée. */
const questionManquee = (tour, montree) =>
  tour?.etat === 'attente' && Boolean(tour.attente) && !attendVotreAccord(tour) && quelle(tour.attente) !== montree;
/** Ce que le serveur dit d'une création, sous elle. */
function sousLaCreation(view, note) {
  view.note.textContent = note ?? '';
  if (note) view.placer(view.note);
}
/** Une question sur vos prises, posée tant que le tour attend sa réponse ; après, elle se retire sans un mot. */
function questionSurVosPrises({ api, ui }) {
  let fin = null,
    attendue = false;
  const retirer = () => fin?.abort();
  return {
    async poser({ id, view, request, talkId }) {
      fin = new AbortController();
      attendue = false;
      const said = await ui.askTakes({ view, request, tourId: id, talkId, signal: fin.signal });
      fin = null;
      if (said) await api(`tours/${id}/reponse`, { said });
    },
    // (Le tour ne commence à l'attendre que juste après elle : un état d'avant ne la retire pas ; sa fin, toujours.)
    suivre(etat) {
      if (etat === 'attente') attendue = true;
      else if (attendue || FINIS.includes(etat)) retirer();
    },
    retirer,
  };
}

const laMeme = (une, autre) => une?.call?.id === autre?.call?.id && (une?.series?.index ?? 1) === (autre?.series?.index ?? 1);
/**
 * La création que le tour propose, d'où qu'on y réponde : une autre fenêtre l'accepte, un message écrit la refuse.
 * `suivre(etat, tour)` : chaque état du tour, dès qu'il arrive ; `prise(request)` : ce qui dit que le serveur la fait
 * (`acceptee`), ou qu'elle attend derrière une autre (`rangee`) ; `quitter` : le tour est fini, sa raison dit comment (`fin`).
 */
function laCreationDuTour() {
  const quitter = new AbortController();
  let demandee = null,
    dernier = null;
  function lire() {
    if (!demandee || !['effet', 'file'].includes(dernier?.etat) || !laMeme(dernier.creation, demandee.request)) return;
    demandee.acceptee.abort();
    if (dernier.etat === 'file') demandee.rangee.abort();
  }
  return {
    quitter,
    prise(request) {
      demandee = { request, acceptee: new AbortController(), rangee: new AbortController() };
      lire();
      return { acceptee: demandee.acceptee.signal, rangee: demandee.rangee.signal };
    },
    suivre(etat, tour) {
      if (FINIS.includes(etat)) return quitter.abort(tour?.fin ?? {});
      dernier = { etat, creation: tour?.creation };
      lire();
    },
  };
}

/**
 * Les blocs d'un tour, coupés là où la conversation relue les coupe : un message livré pendant le travail ouvre un bloc
 * quand le serveur donne le `bilan` de celui d'avant. Un tour repris en route : `departDuBloc`.
 */
function blocsDuTour({ debut = 0, avant = 0, posees = 0 } = {}) {
  let dernier = null;
  const coupes = new Map(),
    // (Pas su après un redémarrage du serveur : rien.)
    depuis = ms => (Number.isFinite(ms - avant) ? Math.max(0, ms - avant) : undefined),
    dessiner = (view, etat, tour) =>
      dessinerLesEtapes(view, etat, {
        ...tour,
        etapes: tour?.etapes?.slice(debut),
        ms: depuis(tour?.ms),
        bilan: tour?.bloc ?? tour?.bilan,
      });
  return {
    /** Chaque événement dès qu'il arrive, dans l'ordre. */
    entendre(evenement) {
      if (evenement.quoi === 'etat') dernier = evenement;
      // Ses étapes viennent d'être posées sur un message de Moodix (moodix-boucle, `Carnet::poser`).
      if (evenement.quoi === 'suite' || (evenement.quoi === 'etat' && evenement.etat === 'outil')) posees = dernier?.tour?.etapes?.length ?? posees;
      if (evenement.quoi !== 'livres' || !evenement.bilan) return;
      coupes.set(evenement, [debut, posees]);
      [debut, avant] = [posees, avant + (evenement.bilan.ms ?? NaN)];
    },
    dessiner,
    /** Des messages livrés : ils rejoignent la conversation ; rend le bloc où va la suite. */
    livrer(ui, { view, talkId, evenement }) {
      const bornes = coupes.get(evenement),
        neuf = ui.livres?.({ view, talkId, arrivees: evenement.arrivees ?? [], coupe: Boolean(bornes) });
      if (!bornes || !neuf) return view;
      view.trace.finir(dernier?.tour?.etapes?.slice(...bornes));
      view.trace.bilan(evenement.bilan);
      if (dernier) dessiner(neuf, dernier.etat, dernier.tour);
      ui.scrollToBottom();
      return neuf;
    },
  };
}

/** Les étapes du tour sur sa ligne et dans sa trace (chat/trace/trace.mjs), telles que cet état les dit. */
function dessinerLesEtapes(view, etat, tour) {
  if (!FINIS.includes(etat)) return view.trace.montrer(tour?.etapes, etapeDite({ ...tour, etat }), tour?.ms, tour?.vitesses);
  view.trace.finir(tour?.etapes);
  view.trace.bilan(tour?.bilan);
}
/**
 * Ce qu'un morceau du modèle dit à sa trace : ses vitesses, où il en est de sa lecture ; sa réflexion qui commence, puis
 * ses mots, sans attendre l'état suivant.
 */
function dessinerLeMorceau(view, chunk, delta) {
  if (chunk.timings || chunk.prompt_progress) view.trace.vitesses(chunk.timings, chunk.prompt_progress);
  if (delta.reasoning_content) view.trace.pense();
  if (delta.content) view.trace.reponse();
}

/** Le plan de travail du modèle (chat/plan.mjs) suit chaque état du tour : montré pendant la réponse, retiré à sa fin. */
function suivreLePlan(ui, { id, talkId, etat, tour }) {
  ui.plan?.({ tourId: id, talkId, taches: FINIS.includes(etat) ? null : tour?.taches });
}

/** Une lecture qui commence pendant le tour : son bloc va dans la réponse qui se fait (`vue()`). Rend de quoi ne plus écouter. */
const suivreLesLectures = ({ fil, ui, talkId, vue }) => fil.ecouter('lecture', lecture => lecture?.conversation === talkId && ui.lecture?.({ view: vue(), lecture }));

/**
 * L'image d'un personnage vérifiée, puis le verdict donné au tour. Ce qui l'arrête (le tour qui passe
 * à autre chose, un autre onglet ayant répondu ; l'arrêt) la retire sans un mot. Rend de quoi l'arrêter.
 */
function verifier({ api, ui, id, talkId, record, signal, fromStudio }) {
  const fin = new AbortController();
  void ui
    .verifierPersonnage({ record, talkId, fromStudio, signal: AbortSignal.any([signal, fin.signal]) })
    .then(dit => api(`tours/${id}/reponse`, { personnage: dit }))
    .catch(() => {});
  return fin;
}

/** Les copies réduites des images jointes de la conversation, par nom de fichier (`fillCopies`, faites ici). */
export async function copiesDe(history, { api, conversationId, signal }) {
  await fillCopies(history, { api, conversationId, signal });
  const copies = {};
  for (const message of history)
    for (const part of Array.isArray(message?.content) ? message.content : [])
      if (part?.type === 'image_url' && part.file && part.image_url?.url) copies[part.file] = part.image_url.url;
  return copies;
}

const ecritParVous = message => message?.role === 'user' && !message.internal;

/**
 * Le tour d'un message, de la demande à sa fin. `t` : ce que sendMessage tient (`view`, ses notes, le signal de
 * l'arrêt…) ; `t.messages` : ceux d'avant, quand l'historique est éteint et que le serveur ne les a pas ;
 * `poser(changement)` change ses variables (`output`, `reasoning`, `complete`, `usedTool`, `view`,
 * `waitingForModel`) avant que son `catch` et son `finally` ne les lisent. Rend la conversation telle que le serveur
 * l'a gardée ; une erreur est levée comme l'ancienne boucle la levait.
 */
export async function tourParLeServeur(t) {
  const { api, fil, ui, signal, talkId } = t;
  let view = t.view,
    output = '',
    reasoning = '',
    leaked = false,
    lastRender = 0,
    usedTool = false,
    complete = false,
    // Ce que le serveur dit d'une réponse qu'il redemande ; '' : rien n'a été redemandé.
    noteRedemandee = '',
    reasked = false,
    id = null,
    // The words Moodix wrote with its call (the Studio says them over its proposal).
    motsDeLAppel = '',
    // L'image d'un personnage en cours de vérification (de quoi la retirer), et la dernière prise faite ici.
    verification = null,
    dernierePrise = null,
    // « Le modèle se charge » après une création : une seule ligne, quel que soit le nombre de fois où le serveur le dit.
    retour = null,
    demandee;
  const question = questionSurVosPrises({ api, ui }),
    creation = laCreationDuTour(),
    blocs = blocsDuTour();
  // Le texte entier de chaque réflexion du tour va à sa ligne de la trace, une fois chacune.
  let gardee = '';
  const penseeFinie = () => {
    if (reasoning && reasoning !== gardee) view.trace.penseeFinie(reasoning);
    gardee = reasoning;
  };
  const modeleRevenu = () => {
    retour?.stop();
    retour = null;
  };
  const vus = [];
  const poser = () => t.poser({ output, reasoning, complete, usedTool, view });
  /** `vivante` : le modèle écrit encore ces mots (une formule pas finie n'y montre pas son code). */
  function render({ vivante = false } = {}) {
    view.trace.pensee(reasoning);
    if (output) ui.renderText(view.body, output, { vivante });
    else view.body.replaceChildren();
    if (ui.shownHere(talkId)) ui.citedTakes.show(view, output);
    ui.scrollToBottom();
    lastRender = performance.now();
    poser();
  }
  // Ce qui arrive avant que le tour ne soit connu (sa réponse) est gardé, puis lu dans l'ordre.
  let fini;
  const termine = new Promise(resolve => (fini = resolve));
  let traiter = evenement => vus.push(evenement);
  // Les étapes du tour, telles que chaque état les dit, et ce qu'une commande écrit : montrés dès qu'ils arrivent, sans
  // attendre leur tour dans la file. Une question ou une création y retient les événements suivants jusqu'à sa réponse,
  // et c'est pendant ce temps-là que la frise doit dire « il attend », ou que le tour finit sans cette réponse.
  const etapesDites = evenement => {
    blocs.entendre(evenement);
    if (evenement.quoi === 'sortie') return view.trace.sortie(evenement.appel, evenement.texte);
    if (evenement.quoi === 'etape') return blocs.dessiner(view, evenement.tour.etat, evenement.tour);
    if (evenement.quoi !== 'etat') return;
    blocs.dessiner(view, evenement.etat, evenement.tour);
    suivreLAccord(ui, { id, talkId, etat: evenement.etat, tour: evenement.tour });
    question.suivre(evenement.etat);
    creation.suivre(evenement.etat, evenement.tour);
    suivreLePlan(ui, { id, talkId, etat: evenement.etat, tour: evenement.tour });
  };
  const arret = fil.ecouter('tour', evenement => {
    if (evenement.conversationId !== talkId || (id && evenement.id !== id)) return;
    if (id) etapesDites(evenement);
    // Le tour n'attend plus le verdict (un autre onglet l'a donné) : la vérification d'ici se retire.
    if (verification && evenement.quoi === 'etat' && evenement.etat !== 'attente') {
      verification.abort();
      verification = null;
    }
    traiter(evenement);
  });
  const stop = () => {
    if (id) void api(`tours/${id}/arreter`, {}).catch(() => {});
  };
  // Des événements perdus (le fil coupé trop longtemps, le serveur relancé) : le tour relu. Fini entre-temps, sa fin
  // est prise ; sinon ses mots de maintenant, et le fil reprend.
  let clos = false;
  const rattraper = async () => {
    if (!id) return;
    let vue;
    try {
      vue = await (await api(`tours/${id}`)).json();
    } catch {
      return;
    }
    // (Sa fin est arrivée par le fil pendant qu'on le relisait.)
    if (clos || typeof vue?.texte !== 'string') return;
    blocs.dessiner(view, vue.etat, vue);
    suivreLAccord(ui, { id, talkId, etat: vue.etat, tour: vue });
    question.suivre(vue.etat);
    creation.suivre(vue.etat, vue);
    suivreLePlan(ui, { id, talkId, etat: vue.etat, tour: vue });
    output = vue.texte;
    reasoning = vue.raisonnement ?? '';
    const cut = callAt(output, CALL_WRITTEN, { open: true });
    if (cut >= 0) {
      output = output.slice(0, cut).trimEnd();
      leaked = true;
    }
    complete = vue.etat === 'fini';
    render({ vivante: vue.etat === 'modele' });
    if (questionManquee(vue, demandee)) {
      question.retirer();
      const demande = vue.attente;
      if (demande.verifier) traiter({ quoi: 'verifier-personnage', fiche: demande.verifier });
      else traiter({ quoi: demande.requestId ? 'proposition' : 'appel', demande });
    }
    if (FINIS.includes(vue.etat)) fini(vue);
  };
  const arretTrou = fil.ecouter('trou', () => void rattraper());
  const arretLecture = suivreLesLectures({ fil, ui, talkId, vue: () => view });
  signal.addEventListener('abort', stop, { once: true });
  const nouvelleVue = () => {
    modeleRevenu();
    penseeFinie();
    ui.creationsFinies(view);
    view = ui.assistantMessage(view);
    output = reasoning = '';
    leaked = false;
    poser();
  };
  async function lire(evenement) {
    switch (evenement.quoi) {
      case 'attend-modele':
        // After a creation: its takes ready, the chat model comes back on the card (backAfterCreation).
        if (evenement.apres) {
          retour ??= ui.modelLoading(view, PRISES_PRETES);
          retour.show();
        } else t.loading.show();
        return;
      case 'etat': {
        const etat = evenement.etat;
        if (MODELE_LA.includes(etat)) modeleRevenu();
        if (['modele', 'outil', 'effet', 'attente', 'file'].includes(etat)) {
          t.loading.stop();
          t.poser({ waitingForModel: false });
        }
        if (etat === 'modele') {
          view.body.replaceChildren();
        }
        if (FINIS.includes(etat)) fini(evenement.tour);
        return;
      }
      case 'morceau': {
        const chunk = evenement.morceau;
        if (ui.shownHere(talkId)) ui.contextMeter.observe(chunk);
        if (chunk.local_tool_request?.stills?.length) ui.referencesChanged();
        const choice = chunk.choices?.[0],
          delta = choice?.delta || {};
        if (!leaked) output += delta.content || '';
        if (!leaked) {
          const cut = callAt(output, CALL_WRITTEN, { open: true });
          if (cut >= 0) {
            output = output.slice(0, cut).trimEnd();
            leaked = true;
          }
        }
        reasoning += delta.reasoning_content || '';
        dessinerLeMorceau(view, chunk, delta);
        if (aRedessiner(lastRender)) render({ vivante: true });
        return;
      }
      case 'texte':
        output = evenement.texte;
        motsDeLAppel = spokenText(output);
        render();
        return;
      case 'note':
        view.note.textContent = evenement.note;
        return;
      case 'references-retirees':
        ui.notice(ui.removedNotice(evenement.references));
        ui.referencesChanged();
        return;
      case 'redemande':
        penseeFinie();
        output = reasoning = '';
        reasked = true;
        view.note.textContent = noteRedemandee = evenement.note;
        return;
      case 'silence':
        penseeFinie();
        output = reasoning = '';
        view.silent = true;
        view.body.replaceChildren();
        complete = true;
        poser();
        return;
      case 'fin-de-reponse':
        render();
        complete = true;
        if (evenement.fin === 'length' || reasked) view.note.textContent = evenement.note;
        poser();
        return;
      case 'appel': {
        render();
        if (noteRedemandee && view.note.textContent === noteRedemandee) view.note.textContent = '';
        usedTool = true;
        motsDeLAppel = spokenText(output);
        if (!output) view.body.replaceChildren();
        penseeFinie();
        output = reasoning = '';
        const request = evenement.demande;
        demandee = quelle(request);
        if (['remarks', 'choice', 'mark', 'film'].includes(request.kind)) view.generation = true;
        // Its workflow lacks a file: Moodix says it, the card offers the download; the turn ends there.
        if (request.missing) {
          view.generation = true;
          ui.missingFile(view, request, t.history, talkId);
          complete = true;
        }
        if (request.kind === 'resource')
          view.body.replaceChildren(ui.node('span', 'pending-message', 'Ressource · ' + request.workflowName));
        poser();
        if (request.kind === 'remarks' || request.kind === 'choice') await question.poser({ id, view, request, talkId });
        return;
      }
      case 'livres':
        // (21/12) Des messages écrits pendant la réponse partent au modèle : ils rejoignent la conversation, au-dessus
        // de ce que Moodix écrit ensuite.
        view = blocs.livrer(ui, { view, talkId, evenement });
        poser();
        return;
      case 'sous-agent':
        // (21/12) Un sous-agent démarre : sa ligne, là où la réponse en est (chat/sous-agents.mjs).
        ui.sousAgent?.({ view, talkId, evenement });
        return;
      case 'message-du-sous-agent':
        // (21/12) Un sous-agent écrit à Moodix AI pendant son travail : montré aussitôt, sous ses blocs.
        ui.messageDuSousAgent?.({ view, talkId, evenement });
        return;
      case 'suite':
        // Sous la création : ce que Moodix y a adapté, ou ce qui a manqué après elle.
        sousLaCreation(view, evenement.note);
        nouvelleVue();
        return;
      case 'plan':
        // A video never shown: Moodix says what it will be, its card comes under its words.
        output = evenement.avant ?? '';
        render();
        return;
      case 'proposition': {
        demandee = quelle(evenement.demande);
        const faite = await ui.creation({
          view,
          request: evenement.demande,
          tourId: id,
          talkId,
          signal,
          quitter: creation.quitter.signal,
          prise: creation.prise,
          fromStudio: t.fromStudio,
          words: motsDeLAppel,
        });
        dernierePrise = faite?.record ?? dernierePrise;
        poser();
        return;
      }
      case 'verifier-personnage': {
        const fiche = evenement.fiche;
        demandee = fiche?.id;
        verification = verifier({ api, ui, id, talkId, signal, fromStudio: t.fromStudio, record: dernierePrise?.id === fiche?.id ? dernierePrise : fiche });
        return;
      }
      case 'refusee':
      case 'complet':
        complete = true;
        poser();
        return;
      case 'fin-discrete':
        if (evenement.nouvelle) nouvelleVue();
        modeleRevenu();
        ui.quietEnd(view);
        complete = true;
        poser();
        return;
      case 'avertir':
        ui.notice(evenement.message);
        return;
      case 'film-plan':
        ui.planDuFilm({ view, talkId, tourId: id, evenement });
        return;
      case 'film-ecrit':
        complete = evenement.complet;
        poser();
        // (Sa demande reste après la réponse : rien ne l'attend ici.)
        void ui.filmEcrit({ view, talkId, tourId: id, evenement, arrete: signal.aborted });
        return;
      case 'film':
        // Demandé du Studio : ses plans vont sur la bobine ouverte.
        if (typeof evenement.mots === 'string' && evenement.mots) ui.renderText(view.body, evenement.mots);
        complete = true;
        poser();
        ui.film({ view, talkId, tourId: id, demande: evenement.demande, garde: evenement.garde });
        return;
      default:
    }
  }
  let file = Promise.resolve();
  const enchainer = evenement => {
    file = file.then(() => lire(evenement)).catch(error => ui.notice(error.message));
  };
  try {
    const copies = await copiesDe(t.history, { api, conversationId: talkId, signal });
    const tour = await (
      await api('tours', {
        conversationId: talkId,
        project: t.projectId || 'inbox',
        message: { role: 'user', content: t.content },
        ...(t.messages ? { messages: t.messages } : {}),
        copies,
        ...(t.screen ? { screen: t.screen } : {}),
        ...(t.lookedBefore ? { lookedBefore: t.lookedBefore } : {}),
        ...(t.fromStudio ? { inStudio: true, studio: t.studio ?? [] } : { film: true }),
        thinking: thinkingLevel(t.thinking),
        instructions: t.instructions ?? '',
        ...(Number.isInteger(t.revision) ? { revision: t.revision } : {}),
        ...(t.regenerer ? { regenerer: true } : {}),
        // Un message jamais parti, repris dans la saisie d'une autre fenêtre : ce fil-ci le montre, il y reste.
        ...(!t.regenerer && ecritParVous(t.history.at(-2)) ? { auFil: true } : {}),
      })
    ).json();
    // Une réponse s'y faisait déjà, demandée d'une autre fenêtre : le message attend au serveur, comme écrit pendant elle.
    if (tour.enAttente) throw Object.assign(new Error('Moodix répond déjà dans cette conversation.'), { enAttente: tour.enAttente });
    id = tour.id;
    t.recu?.(tour);
    traiter = enchainer;
    for (const evenement of vus.splice(0))
      if (evenement.id === id) {
        etapesDites(evenement);
        enchainer(evenement);
      }
    if (signal.aborted) stop();
    const lu = await termine;
    await file;
    const fin = lu?.fin ?? {};
    // Interrompu sans « Arrêter » ni ici ni dans une autre fenêtre : le serveur arrêté ou relancé pendant le tour.
    if (lu?.etat === 'interrompu' && !signal.aborted && !fin.arrete) throw new Error('La connexion a été interrompue.');
    if (lu?.etat === 'interrompu') throw Object.assign(new Error('Interrompu.'), { name: 'AbortError', fin });
    if (lu?.etat === 'echec') {
      if (!fin.modeleAbsent) t.poser({ waitingForModel: false });
      throw Object.assign(new Error(fin.erreur || 'La connexion a été interrompue.'), { fin });
    }
    // Une réponse sans mot, sans réflexion ni outil : une réponse quand même, vide.
    if (complete && !output && !reasoning && !usedTool) {
      render();
      view.body.replaceChildren(ui.node('div', 'text-block', 'Aucune réponse finale reçue.'));
    }
    return tour;
  } catch (error) {
    // Une coupure peut arriver entre deux rafraîchissements. Montrer aussi les derniers mots reçus.
    if (output || reasoning) render();
    throw error;
  } finally {
    clos = true;
    creation.quitter.abort({});
    ui.creationsFinies(view);
    signal.removeEventListener('abort', stop);
    modeleRevenu();
    verification?.abort();
    question.retirer();
    ui.accord({ tourId: id, demande: null });
    ui.plan?.({ tourId: id, taches: null });
    arret();
    arretTrou();
    arretLecture();
    // Quelle que soit sa fin, plus rien ne vit sur sa ligne ; ses pensées ont leur texte entier.
    penseeFinie();
    view.trace.finir();
    poser();
  }
}

/** La conversation telle que le serveur l'a gardée, chaque appel suivi de son résultat, et sa révision. */
export async function conversationGardee(api, id) {
  const record = await (await api(`history/${encodeURIComponent(id)}`)).json();
  return { messages: closedCalls(record.messages ?? []), revision: record.revision, incomplete: record.incomplete };
}

/** Un avis posé par Moodix AI : montré partout où la prise est, comme sur une vignette. */
export function suivreLesAvis(fil) {
  return fil.ecouter('prise', ({ creation, index, change }) => {
    if (creation && Number.isInteger(index) && change) saidMark(creation, index, change);
  });
}

/** Le tour que le serveur conduit encore dans une conversation, ou rien (fini, aucun, ou le serveur muet). */
export async function tourVivant(api, conversationId) {
  try {
    const { tour } = await (await api(`tours?conversation=${encodeURIComponent(conversationId)}`)).json();
    return tour && !FINIS.includes(tour.etat) ? tour : null;
  } catch {
    return null;
  }
}

/**
 * La dernière réponse dessinée du tour en cours, parmi celles d'une conversation relue (`vues` : leur rang dans
 * `messages`), ou rien quand il n'a encore rien écrit : c'est là que sa suite continue.
 */
export function vueDuTourEnCours(vues, messages) {
  const demande = (messages ?? []).findLastIndex(ouvreUnTour);
  return [...(vues ?? [])].filter(([rang]) => rang > demande).at(-1)?.[1] ?? null;
}

/**
 * Une conversation ouverte (ou la page rechargée) pendant que le tour `tour` (`tourVivant`) y tourne au serveur : sa
 * réponse suivie sous un bloc de Moodix, comme si la page ne l'avait jamais quittée ; une question qui attend est
 * posée de nouveau ; `signal` l'arrête, comme « Interrompre » sur la page qui l'a envoyé. À sa fin, `relire` montre
 * la conversation telle que le serveur l'a gardée (`arrete` : arrêtée ici). (21/12) `quitter` cesse de le suivre sans
 * l'arrêter (la vue d'un sous-agent fermée) : rien n'est relu ; `fin` : comment il a fini (`{etat, erreur…}`). `vue` (`vueDuTourEnCours`) : la réponse où ce qu'il a
 * déjà fait est dessiné, d'après `messages` ; la suite y va, sous le même nom, avec la même frise.
 */
export async function reprendreLeTour({ api, fil, ui, conversationId, tour, signal, quitter, relire, debut, fin, vue = null, messages = [] }) {
  const id = tour.id;
  // (21/12) Dans la page de sa conversation, même mise de côté pendant qu'une autre est montrée.
  let view = ui.assistantMessage(vue, conversationId),
    output = tour.texte ?? '',
    reasoning = tour.raisonnement ?? '';
  const blocs = blocsDuTour(departDuBloc(messages));
  blocs.entendre({ quoi: 'etat', etat: tour.etat, tour });
  debut(id);
  let gardee = '';
  const penseeFinie = () => {
    if (reasoning && reasoning !== gardee) view.trace.penseeFinie(reasoning);
    gardee = reasoning;
  };
  let dessinee = 0,
    charge = null;
  const render = ({ vivante = false } = {}) => {
    dessinee = performance.now();
    view.trace.pensee(reasoning);
    if (output) ui.renderText(view.body, output, { vivante });
    ui.scrollToBottom();
  };
  const modeleAttendu = apres => (charge ??= ui.modelLoading(view, apres ? PRISES_PRETES : undefined)).show();
  const modeleRevenu = () => {
    charge?.stop();
    charge = null;
  };
  if (tour.note) view.note.textContent = tour.note;
  blocs.dessiner(view, tour.etat, tour);
  suivreLePlan(ui, { id, talkId: conversationId, etat: tour.etat, tour });
  render({ vivante: tour.etat === 'modele' });
  if (tour.etat === 'contexte' && ui.modeleSeCharge?.()) modeleAttendu();
  let verification = null,
    demandee,
    // Ce que le serveur dit d'une réponse qu'il redemande (la page rechargée pendant ce temps : la note du tour).
    noteRedemandee = tour.note ?? '',
    finie = tour;
  const question = questionSurVosPrises({ api, ui }),
    creation = laCreationDuTour();
  const demander = async request => {
    demandee = quelle(request);
    // Un accord qui attend (la page rechargée, le serveur relancé).
    if (ACCORDS.includes(request?.kind)) {
      ui.accord({ tourId: id, talkId: conversationId, demande: request });
      return;
    }
    // The image of a character to check (the page reloaded, a second tab): checked in this Studio too.
    if (request?.verifier) {
      const fiche = request.verifier;
      verification?.abort();
      verification = verifier({
        api,
        ui,
        id,
        talkId: conversationId,
        signal: creation.quitter.signal,
        fromStudio: false,
        record: fiche,
      });
      return;
    }
    // Une création proposée attend « Créer » (la page rechargée, le serveur relancé) : montrée et décidée ici.
    if (request?.requestId && !request.kind && !request.missing) {
      await ui.creation({
        view,
        request,
        tourId: id,
        talkId: conversationId,
        signal: signal ?? new AbortController().signal,
        quitter: creation.quitter.signal,
        prise: creation.prise,
        fromStudio: false,
      });
      return;
    }
    if (request?.kind !== 'remarks' && request?.kind !== 'choice') return;
    view.generation = true;
    await question.poser({ id, view, request, talkId: conversationId }).catch(error => ui.notice(error.message));
  };
  let finir;
  const termine = new Promise(resolve => (finir = resolve));
  const arret = fil.ecouter('tour', evenement => {
    if (evenement.id !== id) return;
    blocs.entendre(evenement);
    switch (evenement.quoi) {
      case 'attend-modele':
        modeleAttendu(evenement.apres);
        return;
      case 'morceau': {
        const delta = evenement.morceau.choices?.[0]?.delta || {};
        output += delta.content || '';
        reasoning += delta.reasoning_content || '';
        dessinerLeMorceau(view, evenement.morceau, delta);
        if (aRedessiner(dessinee)) render({ vivante: true });
        return;
      }
      case 'texte':
        output = evenement.texte;
        render();
        return;
      case 'note':
        view.note.textContent = evenement.note;
        return;
      case 'redemande':
        // La réponse se refait : ce qu'on avait lu d'elle s'en va.
        penseeFinie();
        output = reasoning = '';
        view.body.replaceChildren();
        view.note.textContent = noteRedemandee = evenement.note;
        return;
      case 'sortie':
        view.trace.sortie(evenement.appel, evenement.texte);
        return;
      case 'etape':
        blocs.dessiner(view, evenement.tour.etat, evenement.tour);
        return;
      case 'suite':
        render();
        modeleRevenu();
        sousLaCreation(view, evenement.note);
        penseeFinie();
        ui.creationsFinies(view);
        view = ui.assistantMessage(view);
        output = reasoning = '';
        return;
      case 'livres':
        view = blocs.livrer(ui, { view, talkId: conversationId, evenement });
        return;
      case 'sous-agent':
        ui.sousAgent?.({ view, talkId: conversationId, evenement });
        return;
      case 'message-du-sous-agent':
        ui.messageDuSousAgent?.({ view, talkId: conversationId, evenement });
        return;
      case 'appel':
        render();
        if (noteRedemandee && view.note.textContent === noteRedemandee) view.note.textContent = '';
        penseeFinie();
        output = reasoning = '';
        void demander(evenement.demande);
        return;
      case 'proposition':
        void demander(evenement.demande);
        return;
      case 'verifier-personnage':
        void demander({ verifier: evenement.fiche });
        return;
      case 'film-plan':
        ui.planDuFilm({ view, talkId: conversationId, tourId: id, evenement });
        return;
      case 'film-ecrit':
        void ui.filmEcrit({ view, talkId: conversationId, tourId: id, evenement, arrete: Boolean(signal?.aborted) });
        return;
      case 'film':
        ui.film({ view, talkId: conversationId, tourId: id, demande: evenement.demande, garde: evenement.garde });
        return;
      case 'etat':
        if (MODELE_LA.includes(evenement.etat)) modeleRevenu();
        render({ vivante: evenement.etat === 'modele' });
        finie = evenement.tour;
        blocs.dessiner(view, evenement.etat, evenement.tour);
        suivreLAccord(ui, { id, talkId: conversationId, etat: evenement.etat, tour: evenement.tour });
        question.suivre(evenement.etat);
        creation.suivre(evenement.etat, evenement.tour);
        suivreLePlan(ui, { id, talkId: conversationId, etat: evenement.etat, tour: evenement.tour });
        // The verdict given elsewhere: the check here withdraws.
        if (evenement.etat !== 'attente') {
          verification?.abort();
          verification = null;
        }
        if (FINIS.includes(evenement.etat)) finir();
        return;
      default:
    }
  });
  // Des événements perdus, ou dits avant que cette page n'écoute : le serveur dit où en est le tour.
  let clos = false;
  const relu = () =>
    api(`tours/${id}`)
      .then(reponse => reponse.json())
      .then(vue => {
        if (clos || !vue?.etat) return;
        finie = vue;
        creation.suivre(vue.etat, vue);
        if (FINIS.includes(vue.etat)) return finir();
        if (MODELE_LA.includes(vue.etat)) modeleRevenu();
        // (Ce que la page a déjà et qui en dit plus vient d'arriver par le fil : gardé.)
        if (!output.startsWith(vue.texte ?? '')) output = vue.texte;
        if (!reasoning.startsWith(vue.raisonnement ?? '')) reasoning = vue.raisonnement;
        render({ vivante: vue.etat === 'modele' });
        blocs.dessiner(view, vue.etat, vue);
        suivreLAccord(ui, { id, talkId: conversationId, etat: vue.etat, tour: vue });
        suivreLePlan(ui, { id, talkId: conversationId, etat: vue.etat, tour: vue });
        if (questionManquee(vue, demandee)) {
          question.retirer();
          void demander(vue.attente);
        }
        question.suivre(vue.etat);
      })
      .catch(() => {});
  const arretTrou = fil.ecouter('trou', () => void relu());
  const arretLecture = suivreLesLectures({ fil, ui, talkId: conversationId, vue: () => view });
  void relu();
  // « Interrompre » : le tour s'arrête au serveur, sa fin arrive par le fil.
  const stop = () => void api(`tours/${id}/arreter`, {}).catch(() => {});
  signal?.addEventListener('abort', stop, { once: true });
  // (21/12) Plus suivi ici : le tour continue au serveur.
  let quitte = false;
  const lacher = () => {
    quitte = true;
    finir();
  };
  if (quitter?.aborted) lacher();
  else quitter?.addEventListener('abort', lacher, { once: true });
  if (tour.etat === 'attente') void demander(tour.attente);
  // Une création se fait, ou attend son tour (`file`) : sa carte, suivie jusqu'à sa fin, sans rien redemander ; le ■
  // l'arrête avec la réponse.
  else if (tour.creation) void ui.suivre({ view, request: tour.creation, talkId: conversationId, signal, quitter: creation.quitter.signal });
  try {
    await termine;
  } finally {
    clos = true;
    creation.quitter.abort({});
    ui.creationsFinies(view);
    signal?.removeEventListener('abort', stop);
    quitter?.removeEventListener('abort', lacher);
    modeleRevenu();
    verification?.abort();
    question.retirer();
    ui.accord({ tourId: id, demande: null });
    ui.plan?.({ tourId: id, taches: null });
    arret();
    arretTrou();
    arretLecture();
    penseeFinie();
    view.trace.finir();
    fin(id);
  }
  if (!quitte) await relire(conversationId, { arrete: Boolean(signal?.aborted), fin: { ...finie?.fin, etat: finie?.etat } });
  return true;
}

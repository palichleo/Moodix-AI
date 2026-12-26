/**
 * Ce qu'Axolithe fait pendant une réponse, et ce qu'il a fait : sa ligne de tête (tete.mjs) avec la frise ; la trace, qui ne
 * s'ouvre qu'en cliquant cette ligne, une ligne par étape (ligne.mjs) ; et, trace fermée, l'étape qui se fait, d'une
 * ligne, sous ses mots. Finie, la réponse ne montre que ses mots : tout le reste est dans la trace.
 *
 * Les étapes viennent du serveur. Entre deux états du tour, la page ouvre elle-même une pensée quand la réflexion du
 * modèle commence, et la ferme quand ses mots commencent ; l'état suivant dit ce qu'il en est vraiment.
 */
import { noeud } from '../../composants/noeud.mjs';
import { lieuDit, perdue } from '../../memoire/mots.mjs';
import { avecLeursAppels } from './appels.mjs';
import { aSaLigne, ditParSonCadre, avecDelegations, avecLeursTextes, avecSonChemin, etapeLue, regroupees, vousAttend } from './etapes.mjs';
import { ligneDEtape, seLit, seMontre } from './ligne.mjs';
import { teteDeReponse, vitessesLues } from './tete.mjs';

/** Ce qu'une commande écrit est suivi par sa fin : au-delà, son début s'en va. */
const SORTIE_MAX = 64_000;

/**
 * `outils` : `dossier()` (celui où Axolithe travaille), `lire(appel)` (le contenu d'un appel gardé au serveur),
 * `iconeDuSite(site)`, `ouvrirExa()`, `dire(erreur)`, `sousAgent(appel)` (ce qu'elle montre d'un sous-agent : sa ligne, ses
 * messages), `maquettes(etapes, vivante)` (celles que la réponse montre, dans ses blocs) et `quandChange()`. Pour la
 * mémoire : `ici()` (le projet de la conversation), `projets()`, `memoire` (les gestes d'un souvenir) et
 * `ouvrirConversation(id)`. `now` et `every` : l'horloge.
 */
export function traceDeReponse({
  nom,
  outils,
  now = () => globalThis.performance?.now?.() ?? Date.now(),
  every = (faire, ms) => {
    const minuterie = globalThis.setInterval?.(faire, ms);
    minuterie?.unref?.();
    return () => globalThis.clearInterval?.(minuterie);
  },
}) {
  // Un geste sur un souvenir : sa ligne le dit aussitôt.
  const desLignes = { ...outils, souvenirChange: souvenir => changer(souvenir) };
  const tete = teteDeReponse({ nom, ouvrir: () => basculer() }),
    bloc = noeud('div', { classe: 'trace', hidden: true }),
    // (Elle disparaît quand la trace s'ouvre : le clavier passe à la ligne qui la referme.)
    seule = ligneDEtape({ outils: desLignes, clic: () => (basculer(), tete.element.focus({ preventScroll: true })) });
  seule.element.hidden = true;

  let finies = [], // ce que le serveur a dit fini
    locales = [], // les pensées que la page a fermées depuis
    textes = [], // le texte entier des pensées finies
    pensee = '', // celui de la pensée qui s'écrit
    appels = [], // les appels gardés du tour, quand la page les a
    delegations = [], // ses sous-agents : `{appel, apres}`
    enCours = null, // l'étape qui se fait, `depuis` quand
    vivant = false,
    suivi = false, // le serveur a dit les étapes de ce tour
    ouverte = false,
    // Le temps de la réponse, sans celui où elle vous attend : `base` déjà passé (null : pas connu), `depuis` qu'il court.
    base = null,
    depuis = 0,
    dites = null, // les dernières vitesses connues
    directes = {}, // celles que les morceaux du moteur ont dites ici
    sens = '', // ce que fait le modèle : `lit`, `ecrit`, ou rien
    sortieDite = -Infinity, // quand la sortie d'une commande a été dessinée
    arreter = null,
    // Les souvenirs de la réponse tels que le fil les a dits depuis : ils remplacent ceux que la conversation tenait.
    retenus = null,
    arrive = false, // un souvenir vient d'arriver : le signet descend à sa place
    rang = null; // la place, dans la conversation, du message auquel elle répond
  // Les souvenirs oubliés depuis : « Rappelé » ne les montre plus, comme à la réouverture.
  const sortis = new Set();
  const sansEux = etapes =>
    etapes.flatMap(etape => {
      if (etape.genre !== 'rappelle' || !sortis.size) return [etape];
      const souvenirs = etape.souvenirs.filter(un => !sortis.has(un.id));
      return souvenirs.length ? [{ ...etape, souvenirs }] : [];
    });
  // Les lignes de la trace, par genre et rang : une étape finie garde la ligne qu'elle avait en se faisant.
  const lignes = new Map();

  const attendue = () => vivant && vousAttend(enCours);
  // (Le serveur ne compte aucune attente, ni la vôtre ni « son tour » : compté ici, le temps reculerait à l'état suivant.)
  const temps = () => (base === null ? null : base + (vivant && enCours?.genre !== 'attend' ? now() - depuis : 0));
  /** Le temps passé jusqu'ici est compté ; il repart de maintenant. */
  const compter = () => {
    base = temps();
    depuis = now();
  };
  const courante = () =>
    enCours && { ...enCours, ms: Math.max(0, now() - enCours.depuis), vivante: true, ...(enCours.genre === 'pense' ? { texte: pensee } : {}) };
  // (Ceux que l'étape en cours dit déjà n'y sont pas deux fois.)
  const deleguees = () => delegations.filter(({ appel }) => !enCours?.appels?.includes(appel));
  const sesRetenus = () => retenus ?? finies.filter(etape => etape?.genre === 'retient');
  const avecSesRetenus = etapes => (retenus === null ? etapes : [...etapes.filter(etape => etape?.genre !== 'retient'), ...retenus]);
  const faites = () => avecLeursAppels(avecLeursTextes([...avecSesRetenus(avecDelegations(finies, deleguees())), ...locales], textes), appels);
  /** Où sert un souvenir se dit d'après le projet de cette conversation. */
  const avecSonLieu = etape => {
    if (etape.genre !== 'retient') return etape;
    const ici = outils.ici?.() ?? '';
    return { ...etape, ici, lieu: lieuDit(etape.souvenir, { ici, projets: outils.projets?.() }) };
  };
  function changer(souvenir) {
    retenus = sesRetenus().map(etape => (etape.souvenir?.id === souvenir.id ? { ...etape, souvenir } : etape));
    dessiner();
  }

  function dessinerLaTrace(etapes) {
    const rangs = {},
      suite = [];
    for (const etape of etapes) {
      if (etape.genre === 'delegue') {
        for (const appel of etape.appels ?? []) suite.push(...(outils.sousAgent?.(appel) ?? []));
      } else if (aSaLigne(etape)) {
        // Un souvenir garde sa ligne, ouverte ou non, quand un autre part avant lui.
        const nom = etape.genre === 'retient' ? `retient ${etape.souvenir.id}` : etape.genre,
          cle = `${nom} ${(rangs[nom] = (rangs[nom] ?? 0) + 1)}`;
        if (!lignes.has(cle)) lignes.set(cle, ligneDEtape({ outils: desLignes }));
        suite.push([lignes.get(cle), etape]);
      }
    }
    // La dernière qui montre ce qu'elle fait reste ouverte jusqu'à ce que la suivante ait de quoi montrer, ou jusqu'à la fin.
    const montree = vivant
      ? suite.findLast(part => Array.isArray(part) && seMontre(part[1]) && seLit(part[1]))
      : null;
    suite.forEach((part, rang) => {
      const element = Array.isArray(part) ? part[0].element : part;
      if (bloc.children[rang] !== element) bloc.insertBefore(element, bloc.children[rang] ?? null);
      if (Array.isArray(part)) part[0].dire({ ...part[1], montree: part === montree });
    });
    while (bloc.children.length > suite.length) bloc.lastElementChild.remove();
  }

  function dessiner() {
    const dossier = outils.dossier?.() ?? '',
      fait = avecSonChemin(courante(), dossier),
      toutes = [...faites().map(etape => avecSonChemin(etape, dossier)), ...(fait ? [fait] : [])],
      etapes = sansEux(regroupees(toutes)).map(avecSonLieu),
      ouvrable = etapes.some(etape => aSaLigne(etape) || etape.genre === 'delegue');
    // (Le rappel n'est pas un travail : pas de trait pour lui.)
    tete.frise.dire(etapes.filter(etape => etape.genre !== 'rappelle' && (etape.genre !== 'delegue' || etape.ms !== null)), vivant);
    tete.dire({ vivante: vivant && !attendue(), ouvrable, ouverte, ms: temps() });
    const gardes = vivant || ouverte ? [] : etapes.filter(etape => etape.genre === 'retient' && !perdue(etape));
    tete.signet(gardes.map(etape => etape.souvenir.texte), arrive);
    arrive = false;
    bloc.hidden = !(ouverte && ouvrable);
    if (!bloc.hidden) dessinerLaTrace(etapes);
    outils.maquettes?.(toutes.filter(etape => etape.genre === 'montre'), vivant);
    // La ligne seule : pas en plus de la trace, ni d'une création ou de sous-agents, qui se montrent déjà.
    const montre = vivant && !ouverte && fait && aSaLigne(fait) && fait.genre !== 'genere' && !ditParSonCadre(fait);
    seule.element.hidden = !montre;
    if (montre) seule.dire(fait);
    if (vivant && !arreter) arreter = every(dessiner, 1000);
    if (!vivant && arreter) arreter = void arreter();
  }
  function basculer() {
    ouverte = !ouverte;
    dessiner();
    outils.quandChange?.();
  }
  /** Le bilan que le serveur fait d'un tour : son temps et ses vitesses moyennes, chacun quand il est connu. */
  function prendreLeBilan(bilan) {
    const connu = valeur => (Number.isFinite(valeur) && valeur > 0 ? valeur : null);
    if (Number.isFinite(bilan?.ms) && bilan.ms >= 0) base = bilan.ms;
    if (!connu(bilan?.lus) && !connu(bilan?.ecrits)) return;
    // (Une moyenne que le serveur ne connaît pas laisse la dernière vitesse dite.)
    dites = { lus: connu(bilan.lus) ?? dites?.lus ?? null, ecrits: connu(bilan.ecrits) ?? dites?.ecrits ?? null };
    direLesVitesses('');
  }
  /** Les moyennes du tour en cours, que le serveur dit avec son état : là où aucun morceau n'a rien dit ici. */
  function prendreLesMoyennes(moyennes) {
    const dite = cle => (!directes[cle] && moyennes?.[cle] > 0 ? moyennes[cle] : (dites?.[cle] ?? null)),
      neuves = { lus: dite('lus'), ecrits: dite('ecrits') };
    if (neuves.lus === null && neuves.ecrits === null) return;
    dites = neuves;
    direLesVitesses(sens);
  }
  /** Les vitesses telles qu'on les connaît ; `fait` : ce que fait le modèle maintenant (`lit`, `ecrit`), ou rien. */
  const direLesVitesses = fait => {
    sens = fait;
    if (dites) tete.vitesses({ ...dites, sens });
  };

  return {
    /** Sa ligne, la trace, l'étape qui se fait : la page les pose. */
    tete: tete.element,
    bloc,
    seule: seule.element,
    /** La réponse commence ici, maintenant. */
    commencer() {
      vivant = true;
      base = 0;
      depuis = now();
      dessiner();
    },
    /**
     * Ce que le serveur dit du tour : ses étapes finies, celle qui se fait ou rien, son temps (`ms`) et ses vitesses
     * moyennes (`{lus, ecrits}`) quand il les dit.
     */
    montrer(etapes, etape, ms, moyennes) {
      if (!Array.isArray(etapes)) return;
      if (vivant) compter();
      suivi = vivant = true;
      finies = etapes;
      locales = [];
      // Un appel relu sans résultat est en route : c'est ici que se dira ce qu'il devient.
      appels = appels.filter(appel => appel.resultat !== null);
      const lue = etapeLue(etape);
      enCours = lue && {
        ...lue,
        accord: etape.accord === true,
        reponse: etape.reponse === true,
        depuis: now() - (lue.ms ?? 0),
        sortie: typeof etape.sortie === 'string' ? etape.sortie : lue.appel && enCours?.appel === lue.appel ? enCours.sortie : '',
      };
      if (Number.isFinite(ms)) base = ms;
      depuis = now();
      prendreLesMoyennes(moyennes);
      if (enCours && enCours.genre !== 'pense') direLesVitesses('');
      dessiner();
    },
    /** La réflexion du modèle commence : une pensée se fait, jusqu'à ses mots ou jusqu'à l'état suivant. */
    pense() {
      if (!suivi || !vivant || enCours) return;
      enCours = { genre: 'pense', resume: '', depuis: now() };
      dessiner();
    },
    /** Ses mots commencent : la pensée est finie. */
    reponse() {
      if (enCours?.genre !== 'pense') return;
      locales.push({ genre: 'pense', ms: Math.max(0, now() - enCours.depuis), resume: '', texte: pensee });
      enCours = null;
      dessiner();
    },
    /** Le texte de la pensée qui s'écrit, jusqu'ici. */
    pensee(texte) {
      if (texte === pensee) return;
      pensee = texte;
      if (enCours?.genre === 'pense') dessiner();
    },
    /** Une pensée a fini de s'écrire : son texte entier, pour sa ligne. */
    penseeFinie(texte) {
      textes = [...textes, texte];
    },
    /** Ce qu'une commande vient d'écrire. */
    sortie(appel, texte) {
      if (!enCours || enCours.appel !== appel) return;
      enCours.sortie = ((enCours.sortie ?? '') + texte).slice(-SORTIE_MAX);
      enCours.recus = (enCours.recus ?? 0) + texte.length;
      // Une commande bavarde : la trace la suit sans se redessiner à chaque mot (elle l'est aussi chaque seconde).
      if (!ouverte || now() - sortieDite < 55) return;
      sortieDite = now();
      dessiner();
    },
    /** Un sous-agent part maintenant. */
    delegue(appel) {
      if (delegations.some(deja => deja.appel === appel)) return;
      delegations = [...delegations, { appel, apres: finies.length }];
      dessiner();
    },
    /** Ce que dit un morceau du moteur : ses vitesses (`timings`), et où il en est de sa lecture (`prompt_progress`). */
    vitesses(timings, avancee) {
      if (!vivant) return;
      const lit = avancee && avancee.processed < avancee.total,
        lues = lit
          ? { lus: (1000 * (avancee.processed - (avancee.cache ?? 0))) / avancee.time_ms, ecrits: null }
          : vitessesLues(timings);
      if (!lues) return;
      // Une vitesse que ce morceau ne dit pas garde la dernière dite.
      directes = { lus: directes.lus || lues.lus > 0, ecrits: directes.ecrits || lues.ecrits !== null };
      dites = { lus: lues.lus > 0 && Number.isFinite(lues.lus) ? lues.lus : (dites?.lus ?? null), ecrits: lues.ecrits ?? dites?.ecrits ?? null };
      direLesVitesses(lit ? 'lit' : 'ecrit');
    },
    charge: tete.charge,
    /** La place du message auquel elle répond, parmi ceux que la conversation garde. */
    situer(place) {
      rang = place;
    },
    rang: () => rang,
    /** Ses souvenirs, redits par le serveur après une question ou un geste : rien d'autre ne bouge ni ne se rouvre. */
    memoire(etapes) {
      retenus = etapes;
      arrive = true;
      dessiner();
    },
    /** Oubliés, `ids` (rien : tous) quittent ses « Rappelé ». */
    oublier(ids) {
      const avant = sortis.size;
      for (const etape of [...faites(), courante()])
        if (etape?.genre === 'rappelle') for (const { id } of etape.souvenirs) if (ids?.includes(id) ?? true) sortis.add(id);
      if (sortis.size > avant) dessiner();
    },
    /** Un tour relu dans sa conversation : tout ce qu'elle en garde. */
    relire(garde) {
      retenus = null;
      finies = garde.etapes ?? [];
      textes = garde.pensees ?? [];
      appels = garde.appels ?? [];
      delegations = garde.delegations ?? [];
      prendreLeBilan(garde.bilan);
      dessiner();
    },
    /** La réponse est finie, ou arrêtée : `etapes`, celles qu'elle a gardées quand le serveur les dit. */
    finir(etapes) {
      if (vivant) compter();
      arrive = vivant;
      vivant = false;
      if (Array.isArray(etapes)) {
        finies = etapes;
        locales = [];
      } else if (enCours?.genre === 'pense') locales.push({ genre: 'pense', ms: Math.max(0, now() - enCours.depuis), resume: '', texte: pensee });
      enCours = null;
      direLesVitesses('');
      dessiner();
    },
    /** Son bilan, à sa fin. */
    bilan(bilan) {
      prendreLeBilan(bilan);
      dessiner();
    },
    /** Les appels d'outil de cette réponse, ceux qui ont lancé un sous-agent compris. */
    appels: () => new Set([...finies.flatMap(etape => [etape?.appel, ...(etape?.appels ?? [])]), ...appels.map(({ id }) => id), ...delegations.map(({ appel }) => appel)].filter(Boolean)),
    /** La trace est ouverte (les essais). */
    ouverte: () => ouverte,
  };
}

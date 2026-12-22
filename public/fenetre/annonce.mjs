/**
 * L'annonce : une création finie pendant que l'utilisateur est ailleurs. Deux ondes partent de la boule, une petite bulle
 * en sort ; au bout de 9 secondes elle y rentre et laisse un point, jusqu'à ce qu'on touche la boule (annonce.css).
 */
import { boutonIcone } from '../composants/bouton.mjs';
import { icone, noeud } from '../composants/noeud.mjs';
import { missingThumbnail } from '../thumbnails.mjs';

export const DUREE = 9000;

// ---------- quand parler, quoi compter (rien du dessin)
// (La boule touchée, ou la bulle : tout est vu, on revient à AU_REPOS.)
/** `bulle` : ce qui se montre ; `total` : les prises pas encore vues ; `muet` : on compte jusqu'à la file vide. */
export const AU_REPOS = { bulle: null, total: 0, tus: 0, muet: false, point: false, derniere: null };

/** Des prises faites, et pas déjà sous les yeux. */
export function arrivent(etat, prises) {
  if (!prises.length) return etat;
  const total = etat.total + prises.length,
    suite = { ...etat, total, derniere: prises.at(-1) };
  return etat.muet ? { ...suite, tus: etat.tus + prises.length } : { ...suite, bulle: { nombre: total } };
}
/** La bulle rentre d'elle-même : un point. S'il reste à créer, on se tait et on compte. */
export function rentre(etat, fileVide) {
  return { ...etat, bulle: null, point: true, tus: 0, muet: !fileVide, total: fileVide ? 0 : etat.total };
}
/** Plus rien n'attend ni ne se crée : après un silence, une dernière annonce avec le total. */
export function videe(etat) {
  if (!etat.muet) return etat;
  return etat.tus ? { ...etat, muet: false, tus: 0, bulle: { nombre: etat.total } } : { ...etat, muet: false, total: 0 };
}
/** Fermée par la croix : pas de point ; s'il reste à créer, la suite attendra la fin. */
export const fermee = fileVide => ({ ...AU_REPOS, muet: !fileVide });

/** La boule se voit (Studio, Archives, une prise, les Paramètres), petit chat fermé, et la prise n'est pas déjà à l'écran. */
export function aAnnoncer(prise, { vue, projet, chat, prise: ouverte, reglages = false }) {
  const couverte = ouverte || reglages;
  if (chat || !(couverte || vue === 'studio' || vue === 'library')) return false;
  return couverte || vue !== 'studio' || prise.projet !== projet;
}

/** Les prises d'une conversation faites depuis `depuis` (l'arrivée de la page), chacune avec sa clé. */
export function prisesDe(runs = [], depuis = 0, projetDe = () => 'inbox') {
  return runs.filter(run => Date.parse(run.createdAt) >= depuis).flatMap(run =>
    (run.outputs ?? []).flatMap((sortie, rang) =>
      !Number.isInteger(sortie.take) || sortie.gone || sortie.removed
        ? []
        : {
            cle: `${run.id}/${rang}`, numero: sortie.take, projet: projetDe(run.conversationId),
            image: run.mediaType === 'audio' ? '' : sortie.thumbUrl || (run.mediaType === 'image' && sortie.originalUrl) || '',
            son: run.mediaType === 'audio',
            run, rang,
          },
    ),
  );
}
export const mots = (nombre, numero) =>
  nombre > 1 ? [`${nombre} prises`, 'sont prêtes', 'ouvrir la dernière'] : [`Prise ${numero}`, 'est prête', 'l’ouvrir'];

// ---------- le dessin et ce qui l'alimente
/**
 * `hote` : là où est la boule (#top) ; `lieu()` : `{ vue, projet, chat, prise, reglages }` ; `ouvrir(run, rang)` : la vue des
 * prises ; `faites()` : des prises viennent d’arriver, annoncées ou non ; `projetDe(id)` : le projet d’une conversation. Rend `{ etat(status), voir() }`.
 */
export function annonceDesCreations({ hote, boule, api, fil, lieu, ouvrir, faites = () => {}, projetDe = () => 'inbox', minuterie = { dans: (f, ms) => setTimeout(f, ms), oublier: id => clearTimeout(id) } }) {
  const image = noeud('span', { classe: 'annonce-image' }), titre = noeud('b'), suite = noeud('span'),
    voir = noeud('button', { classe: 'annonce-voir', type: 'button' }, image, noeud('span', { classe: 'annonce-mots' }, titre, suite)),
    croix = boutonIcone({ icone: 'x', nom: 'Fermer', taille: 'petite', action: () => passer(fermee(vide())) }),
    bulle = noeud('div', { classe: 'annonce-bulle', hidden: true }, voir, croix);
  hote.append(noeud('div', { classe: 'neuf conversation annonce', role: 'status' }, bulle));

  let etat = AU_REPOS, attente = null, travail = null, file = new Map();
  const arrivee = Date.now(), vues = new Set();
  const vide = () => !travail && !file.size;

  function compter() {
    minuterie.oublier(attente);
    // (Fenêtre cachée : les 9 secondes ne comptent qu'une fois la page revue.)
    attente = etat.bulle && !document.hidden ? minuterie.dans(() => passer(rentre(etat, vide())), DUREE) : null;
  }
  /** Une vidéo qui vient de finir n'a pas encore sa vignette : faite ici, ou par les Archives ouvertes ; mise si la bulle la dit toujours. */
  async function premiereImage(prise) {
    const { run, rang } = prise;
    prise.image = (await missingThumbnail(api, run, rang).catch(() => null)) ?? '';
    for (let essai = 0; !prise.image && essai < 4 && etat.derniere === prise; essai++) {
      await new Promise(suite => minuterie.dans(suite, 700));
      const lue = await api(`gallery/${encodeURIComponent(run.conversationId)}/${encodeURIComponent(run.id)}`).then(r => r.json()).catch(() => null);
      prise.image = lue?.outputs?.[rang]?.thumbUrl ?? '';
    }
    if (prise.image && etat.derniere === prise) image.replaceChildren(noeud('img', { src: prise.image, alt: '' }));
  }
  function peindre(avant) {
    boule.classList.toggle('nonvu', etat.point);
    hote.classList.toggle('annonce-la', Boolean(etat.bulle));
    if (!etat.bulle) return void ((bulle.hidden = true), boule.classList.remove('annonce'));
    if (etat.bulle === avant.bulle && etat.derniere === avant.derniere) return;
    const { numero, image: source } = etat.derniere,
      [haut, bas, geste] = mots(etat.bulle.nombre, numero);
    image.replaceChildren(source ? noeud('img', { src: source, alt: '' }) : icone(etat.derniere.son ? 'son' : 'cree'));
    if (!source && !etat.derniere.son) void premiereImage(etat.derniere);
    titre.textContent = haut;
    suite.textContent = bas;
    voir.setAttribute('aria-label', `${haut} ${bas}, ${geste}`);
    // (Du côté où il y a la place.)
    const place = boule.getBoundingClientRect();
    bulle.dataset.cote = place.left + place.width / 2 >= window.innerWidth / 2 ? 'gauche' : 'droite';
    if (bulle.hidden) boule.classList.add('annonce');
    bulle.hidden = false;
  }
  function passer(neuf) {
    const avant = etat;
    etat = neuf;
    peindre(avant);
    if (etat.bulle !== avant.bulle) compter();
  }

  voir.onclick = () => {
    const { run, rang } = etat.derniere;
    passer(AU_REPOS), ouvrir(run, rang);
  };
  boule.addEventListener('click', () => passer(AU_REPOS));
  document.addEventListener('visibilitychange', compter);

  /** Seule la conversation d'une création finie est lue : jamais toutes les prises. Les lectures se suivent. */
  let lecture = Promise.resolve();
  const relire = conversation =>
    (lecture = lecture
      .then(async () => {
        const { runs } = await (await api(`gallery/${encodeURIComponent(conversation)}?images=0`)).json();
        const neuves = prisesDe(runs, arrivee, projetDe).filter(p => !vues.has(p.cle)).sort((a, b) => a.numero - b.numero);
        for (const p of neuves) vues.add(p.cle);
        if (neuves.length) faites();
        const ou = lieu();
        passer(arrivent(etat, neuves.filter(p => aAnnoncer(p, ou))));
        if (vide()) passer(videe(etat));
      })
      .catch(() => {}));

  /** La création en cours finie, ou une ligne de la file partie : sa conversation se relit. */
  function status(recu) {
    const job = recu?.toolJob, fini = travail;
    travail = job ? { id: job.id, conversation: job.conversationId } : null;
    if (fini && fini.id !== travail?.id) void relire(fini.conversation);
  }
  function recevoirLaFile(vue) {
    if (!Array.isArray(vue?.elements)) return;
    const avant = file;
    file = new Map(vue.elements.filter(un => un.etat !== 'echec').map(un => [un.id, un.conversationId]));
    for (const conversation of new Set([...avant].filter(([id]) => !file.has(id)).map(([, c]) => c))) void relire(conversation);
  }
  const lireLaFile = () => api('file').then(async reponse => recevoirLaFile(await reponse.json())).catch(() => {});
  fil.ecouter('etat', status);
  fil.ecouter('creations', recevoirLaFile);
  // (Des événements perdus : ce qui était suivi se relit.)
  fil.ecouter('trou', () => {
    for (const conversation of new Set([travail?.conversation, ...file.values()].filter(Boolean))) void relire(conversation);
    void lireLaFile();
  });
  void lireLaFile();

  /** Le petit chat ouvert : la boule est touchée. */
  const regarder = () => lieu().chat && passer(AU_REPOS);
  if (globalThis.MutationObserver) new MutationObserver(regarder).observe(document.body, { attributes: true, attributeFilter: ['data-chat'] });
  return { etat: status, voir: regarder };
}

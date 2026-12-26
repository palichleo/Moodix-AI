/** Étape 2, la fenêtre et les projets : les onglets et leurs signes, le panneau des projets, et leurs gestes à la souris. */

const VIGNETTE = '/assets/matiere/metal.webp';
/** Trois projets, leurs conversations et leur signe, comme dans la maquette. Rend l'identifiant de chacune, par son nom. */
async function peupler(a, projets, prises = []) {
  const ids = {};
  let heure = Date.now();
  for (const [nom, conversations, dossier] of projets) {
    const { project } = nom ? await a.poster('/api/projects/save', { name: nom }) : { project: { id: 'inbox' } };
    ids['/' + nom] = project.id;
    for (const titre of [...conversations].reverse()) {
      const id = (ids[titre] = crypto.randomUUID());
      await a.poster('/api/history/save', { id, messages: [{ role: 'user', content: titre }, { role: 'assistant', content: 'Voilà.' }], incomplete: false, projectId: project.id });
      await a.poster('/api/history/rename', { id, title: titre });
    }
    if (dossier) await a.poster('/api/agent/workspace', { project: project.id, path: dossier });
  }
  await a.remplacer('takes/conversations', { conversations: prises.map(titre => ({ id: ids[titre], count: 1, thumbs: [VIGNETTE], last: new Date(heure--).toISOString() })) });
  return ids;
}
/** La page rouverte avec ces onglets. */
async function avecOnglets(a, ids, noms, ouvert = noms[0]) {
  const liste = noms.map((nom, i) => ({ cle: 'k' + i, id: ids[nom], projet: 'inbox', vue: null }));
  await a.js(`localStorage.setItem('axolithe.onglets.ouverts', ${JSON.stringify(JSON.stringify({ liste, ouvert: 'k' + noms.indexOf(ouvert) }))}); addEventListener('pagehide', () => sessionStorage.clear()); location.reload()`);
  await a.pause(1200);
  await a.attendre(`document.querySelectorAll('.onglet').length === ${noms.length} && document.getElementById('conversation-title').textContent === ${JSON.stringify(ouvert)}`, 12_000);
  // Les commandes de la fenêtre se voient comme dans la vraie, agrandie.
  await a.js(`document.documentElement.dataset.fenetre = 'plein', document.getElementById('window-bar').dataset.etat = 'agrandie'`);
  await a.pause(600);
}
const etat = (a, id, quoi) =>
  a.dire(id, id, { quoi: 'etat', etat: quoi, tour: { id, conversationId: id, etat: quoi, texte: '', raisonnement: '', note: '', attente: null, creation: null, fin: null } });
const exiger = async (a, code, quoi) => {
  for (let i = 0; !(await a.js(`Boolean(${code})`)); i++) {
    if (i > 25) throw new Error(quoi);
    await a.pause(100);
  }
};
const PHARE = ['Trois lumières', 'Le phare, de nuit', 'Bruit du ressac', 'Hélice du bateau', 'Le gardien du phare', 'En très grand', 'Sous la neige', 'Comparer les deux lumières'],
  VITRINE = ['Page d’accueil', 'Mise en ligne', 'Avis sur le site', 'Ranger les images'];
async function lesProjets(a) {
  const ids = await peupler(a, [['Voyage au Japon', ['Itinéraire de dix jours']], ['Site vitrine', VITRINE], ['Le phare', PHARE]], ['Trois lumières', 'Le phare, de nuit', 'Hélice du bateau', 'Le gardien du phare', 'En très grand', 'Comparer les deux lumières']);
  await avecOnglets(a, ids, ['Le phare, de nuit', 'Trois lumières', 'Bruit du ressac'], 'Trois lumières');
  await etat(a, ids['Le phare, de nuit'], 'attente');
  for (const nom of ['Page d’accueil', 'Mise en ligne']) await etat(a, ids[nom], 'modele');
  for (const quoi of ['modele', 'fini']) await etat(a, ids['Bruit du ressac'], quoi);
  await a.clic('#thread-pill');
  await a.attendre(`document.querySelectorAll('.projets-ligne.une').length > 5`);
  await a.pause(400);
  return ids;
}
const GESTES = `[...document.querySelectorAll('[aria-label="Des gestes"] .projets-ligne.une .coupe')].map(e => e.textContent)`,
  noms = `[...document.querySelectorAll('.onglet .onglet-corps > .coupe')].map(e => e.textContent).join(' | ')`;

export default {
  'l-projets': lesProjets,
  'projets-tout-deplie': Object.assign(
    async a => {
      await lesProjets(a);
      await a.js(`[...document.querySelectorAll('.projets-groupe')].find(e => e.ariaLabel === 'Le phare').querySelector('.autres button').click()`);
      await a.survol('.projets-ligne.une:nth-of-type(5)');
    },
    { seule: true },
  ),
  // Une ligne et ses gestes, le menu, la question, les dossiers de l'agent.
  'projets-menu': Object.assign(async a => (await lesProjets(a), await a.clicDroit('.projets-ligne.une')), { seule: true }),
  'projets-question': Object.assign(
    async a => {
      await a.remplacer('agent/travaux', { path: 'F:\\Axolithe\\travaux', travaux: [{ folder: 'compteur-de-mots', path: 'F:\\Axolithe\\travaux\\compteur-de-mots', about: 'Compte les mots d’un fichier texte', project: null }, { folder: 'horloge', path: 'F:\\Axolithe\\travaux\\horloge', about: '', project: null }] });
      await lesProjets(a);
      await a.attendre(`document.querySelector('[data-cle="t"] button')`);
      await a.js(`document.querySelector('[data-cle="t"] button').click()`);
      await a.clicDroit('.projets-ligne.une');
      await a.js(`[...document.querySelectorAll('.menu-lignes button')].find(b => b.textContent.trim() === 'Supprimer').click()`);
    },
    { seule: true },
  ),
  onglets: async a => {
    const noms = ['Le site vitrine', 'Le phare, de nuit', 'Trois lumières', 'Bruit du ressac', 'En très grand', 'Le gardien du phare', 'Mise en ligne', 'Hélice'],
      ids = await peupler(a, [['', noms]], ['Le gardien du phare']);
    await avecOnglets(a, ids, noms);
    await etat(a, ids['Le phare, de nuit'], 'attente');
    for (const nom of ['Trois lumières', 'Mise en ligne']) await etat(a, ids[nom], 'modele');
    for (const [nom, fin] of [['Bruit du ressac', 'fini'], ['En très grand', 'echec']]) for (const quoi of ['modele', fin]) await etat(a, ids[nom], quoi);
  },
  // Trop d'onglets pour la barre, l'ouvert lâché derrière son bord : la rangée défile jusqu'à lui, relié au bloc.
  'onglet-lache-au-bord': Object.assign(
    async a => {
      const noms = Array.from({ length: 17 }, (_, i) => 'Le phare ' + i);
      await avecOnglets(a, await peupler(a, [['', noms]]), noms, 'Le phare 8');
      await a.tirer('.onglet.ouvert .onglet-corps', '#studio-open');
      await exiger(a, `(() => { const o = document.querySelector('.onglet.ouvert').getBoundingClientRect(), r = document.querySelector('.onglets-rangee').getBoundingClientRect(); return o.left >= r.left - 1 && o.right <= r.right + 1; })()`, 'l’onglet ouvert, lâché, est hors de vue');
      await a.survol('#messages');
    },
    { seule: true },
  ),
  // Les gestes, à la vraie souris et au vrai clavier.
  'fenetre-gestes': Object.assign(
    async a => {
      const ids = await peupler(a, [['Des gestes', ['Un', 'Deux', 'Trois', 'Quatre', 'Cinq']], ['Autre', []]]);
      await avecOnglets(a, ids, ['Un', 'Deux', 'Trois']);
      // Tirer le premier au bout : il s'y range, la conversation ouverte reste la même, et c'est gardé.
      await a.tirer('.onglet:nth-child(1)', '.onglet:nth-child(3)');
      await exiger(a, `${noms} === 'Deux | Trois | Un' && document.getElementById('conversation-title').textContent === 'Un'`, 'un onglet tiré ne se range pas : ' + (await a.js(noms)));
      await exiger(a, `JSON.parse(localStorage.getItem('axolithe.onglets.ouverts')).liste.map(o => o.id).join() === ${JSON.stringify([ids.Deux, ids.Trois, ids.Un].join())}`, 'son rang n’est pas gardé');
      await a.clic('.onglet:nth-child(1) .onglet-corps');
      await exiger(a, `document.getElementById('conversation-title').textContent === 'Deux'`, 'un clic n’ouvre pas l’onglet');
      // Le clic droit : Renommer, dans l'onglet.
      await a.clicDroit('.onglet:nth-child(1)');
      await exiger(a, `document.querySelector('.menu-lignes')?.textContent.includes('Renommer')`, 'pas de menu au clic droit');
      await a.touche('Enter');
      await exiger(a, `document.activeElement.matches('.onglet input')`, 'le nom ne s’écrit pas dans l’onglet');
      // Le nom s'écrit où il était : le champ commence avec le texte de l'onglet (projets.css a aussi un « s-ecrit »).
      await exiger(a, `(() => { const i = document.activeElement, n = i.closest('.onglet').querySelector('.coupe'); return Math.abs(i.getBoundingClientRect().left + parseFloat(getComputedStyle(i).paddingLeft) - n.getBoundingClientRect().left) < 1; })()`, 'le nom qui s’écrit se décale');
      for (const lettre of 'Neuf') await a.touche(lettre);
      await a.touche('Enter');
      await exiger(a, `${noms} === 'Neuf | Trois | Un'`, 'l’onglet renommé : ' + (await a.js(noms)));
      // × au survol, clic du milieu.
      await a.survol('.onglet:nth-child(2)');
      await a.clic('.onglet:nth-child(2) .onglet-x');
      await exiger(a, `${noms} === 'Neuf | Un'`, '× ne ferme pas');
      await a.clicMilieu('.onglet:nth-child(2) .onglet-corps');
      await exiger(a, `${noms} === 'Neuf'`, 'le clic du milieu ne ferme pas');
      await a.clic('#tab-new');
      await exiger(a, `${noms} === 'Neuf | Nouvelle conversation'`, '« + » n’ouvre rien');
      // Les projets : la recherche, le menu d'une ligne, déplacer, supprimer après sa question, un projet de plus.
      await a.clic('#thread-pill');
      await exiger(a, `document.activeElement.matches('.projets input')`, 'le clavier n’est pas dans la recherche');
      await exiger(a, `${GESTES}.length === 3 && document.querySelector('[aria-label="Des gestes"] .autres').textContent === 'Voir les 2 autres'`, 'trois conversations, puis les autres : ' + (await a.js(`document.querySelector('.projets')?.innerText.slice(0, 200)`)));
      await a.touche('q');
      await exiger(a, `${GESTES}.join() === 'Cinq,Quatre' || ${GESTES}.join() === 'Quatre,Cinq'`, 'la recherche');
      await a.touche('Backspace');
      await a.touche('ArrowDown');
      await exiger(a, `document.activeElement.matches('.projets-corps')`, 'les flèches ne vont pas aux lignes');
      const premiere = await a.js(`document.querySelector('[aria-label="Des gestes"] .une .coupe').textContent`);
      await a.clicDroit('[aria-label="Des gestes"] .projets-ligne.une');
      await exiger(a, `document.querySelector('.menu-lignes')?.textContent.includes('Déplacer dans')`, 'pas de menu sur une conversation');
      await a.js(`[...document.querySelectorAll('.menu-lignes button')].find(b => b.textContent.trim() === 'Autre').click()`);
      await exiger(a, `[...document.querySelectorAll('.projets-groupe')].find(e => e.ariaLabel === 'Autre')?.querySelector('.projets-ligne.une .coupe')?.textContent === ${JSON.stringify(premiere)}`, 'la conversation n’a pas changé de projet');
      await a.js(`[...document.querySelectorAll('.projets-groupe')].find(e => e.ariaLabel === 'Autre').querySelector('.projets-ligne.projet .projets-gestes').click()`);
      await a.js(`[...document.querySelectorAll('.menu-lignes button')].find(b => b.textContent.trim() === 'Supprimer').click()`);
      await exiger(a, `document.querySelector('.projets-question')?.textContent.includes('Supprimer « Autre » ?')`, 'pas de question');
      await a.pause(200);
      await a.js(`document.querySelector('.projets-question .bouton:last-child').click()`);
      await exiger(a, `![...document.querySelectorAll('.projets-groupe')].some(e => e.ariaLabel === 'Autre')`, 'le projet est encore là');
      // Un projet neuf se voit, même pendant une recherche.
      await a.clic('.projets .champ input');
      await a.touche('q');
      await a.clic('.projets-nouveau');
      for (const lettre of 'Jardin') await a.touche(lettre);
      await a.touche('Enter');
      await exiger(a, `[...document.querySelectorAll('.projets-groupe')].some(e => e.ariaLabel === 'Jardin')`, 'le projet neuf manque');
      // Le bouton referme, Échap aussi ; un nouveau clic rouvre.
      await a.clic('#thread-pill');
      await exiger(a, `!document.querySelector('.projets')`, 'le bouton ne referme pas');
      await a.pause(200);
      await a.clic('#thread-pill');
      await a.touche('Escape');
      await exiger(a, `!document.querySelector('.projets') && document.activeElement.id === 'thread-pill'`, 'Échap ne referme pas : ' + (await a.js(`document.activeElement.outerHTML.slice(0, 80)`)));
      await a.pause(200);
      await a.clic('#thread-pill');
      await a.survol('.projets-ligne.une');
      await a.pause(300);
    },
    { seule: true },
  ),
};

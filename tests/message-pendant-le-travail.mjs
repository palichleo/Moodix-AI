/**
 * Un message livré pendant le travail d'Axolithe : en direct, la conversation se coupe là où elle se coupera une fois relue.
 * Un même tour, avec ses messages gardés et ses événements comme le serveur les écrit, est dessiné des deux façons.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { noeud } from '../public/composants/noeud.mjs';
import { poserLesLivres } from '../public/chat/attente.mjs';
import { traceDeReponse } from '../public/chat/trace/trace.mjs';
import { vueSousAgent } from '../public/chat/vue-sous-agent.mjs';
import { reprendreLeTour, tourParLeServeur } from '../public/tours.mjs';
import { poserPage } from './fixtures/page.mjs';

const laisser = () => new Promise(resolve => setTimeout(resolve, 0));

/**
 * Le tour que `script` raconte, comme axolithe-boucle le conduit : une chaîne, un message livré ; plusieurs ensemble, une
 * liste ; `{pense, texte, outil}`, une réponse du modèle. Les étapes finies vont sur le dernier message d'Axolithe depuis
 * celui de l'utilisateur, à chaque écriture (`Carnet::poser`). `photos` : la conversation et le tour après chaque événement.
 */
function leServeur(script) {
  const messages = [{ role: 'user', content: 'Avant.' }, { role: 'assistant', content: 'Fait.', etapes: [{ genre: 'lit', ms: 70, resume: 'vieux.rs' }], bilan: { ms: 70 } }, { role: 'user', content: 'Convertis.' }],
    finies = [],
    evenements = [],
    photos = [];
  let posees = 0,
    ms = 0,
    avant = 0,
    gardes = structuredClone(messages),
    vu = null;
  const dire = evenement => {
    evenements.push(evenement);
    if (evenement.quoi === 'etat') vu = evenement.tour;
    photos.push(structuredClone({ messages: gardes, tour: vu }));
  };
  const finie = etape => {
    finies.push(etape);
    ms += etape.ms;
  };
  const etat = (nom, { conversation = false, ...plus } = {}) => {
    const sien = messages.slice(messages.findLastIndex(message => message.role === 'user') + 1).findLast(message => message.role === 'assistant');
    if (conversation && sien && finies.length > posees) {
      sien.etapes = [...(sien.etapes ?? []), ...finies.slice(posees)];
      posees = finies.length;
    }
    if (conversation) gardes = structuredClone(messages);
    dire({ quoi: 'etat', etat: nom, tour: { id: 't1', etat: nom, texte: '', raisonnement: '', etapes: [...finies], etape: null, ms, ...plus } });
  };
  const morceau = delta => dire({ quoi: 'morceau', morceau: { choices: [{ delta }] } });
  etat('contexte');
  for (const [rang, pas] of script.entries()) {
    const livres = [pas].flat().filter(mots => typeof mots === 'string');
    if (livres.length) {
      // Le bloc qui finit garde son bilan (`finir_le_bloc`).
      const sien = messages.slice(messages.findLastIndex(message => message.role === 'user') + 1).findLast(message => message.role === 'assistant');
      if (sien) sien.bilan = { ms: ms - avant, ecrits: 10 + rang, suite: true };
      if (sien) avant = ms;
      messages.push(...livres.map(content => ({ role: 'user', content })));
      dire({ quoi: 'livres', arrivees: livres.map((content, id) => ({ id, message: { role: 'user', content } })), ...(sien ? { bilan: sien.bilan } : {}) });
      etat('contexte', { conversation: true });
      continue;
    }
    etat('modele');
    if (pas.pense) {
      morceau({ reasoning_content: pas.pense });
      finie({ genre: 'pense', ms: 1000 + rang, resume: pas.pense });
    }
    if (pas.texte) morceau({ content: pas.texte });
    messages.push({ role: 'assistant', content: pas.texte ?? '', ...(pas.pense ? { reasoning_content: pas.pense } : {}), ...(pas.outil ? { tool_calls: [{ id: 'a' + rang, function: { name: 'read', arguments: JSON.stringify({ path: pas.outil }) } }] } : {}) });
    if (!pas.outil) {
      dire({ quoi: 'fin-de-reponse', note: '', fin: 'stop' });
      const bilan = { ms, ecrits: 5 },
        bloc = avant ? { ms: ms - avant, ecrits: 7 } : null;
      messages.at(-1).bilan = bloc ?? bilan;
      etat('fini', { conversation: true, texte: pas.texte, bilan, ...(bloc ? { bloc } : {}), fin: {} });
      break;
    }
    etat('outil', { conversation: true });
    dire({ quoi: 'appel', demande: { kind: 'agent' } });
    finie({ genre: 'lit', ms: 2000 + rang, resume: pas.outil, appel: 'a' + rang });
    messages.push({ role: 'tool', tool_call_id: 'a' + rang, content: '1: x' });
    etat('outil', { conversation: true });
    dire({ quoi: 'suite', note: '' });
  }
  return { evenements, photos, messages: gardes };
}

/** Une réponse comme la page la fait (assistantMessage, app.js), dans `hote`. */
function bloc(hote, parent) {
  const trace = parent?.trace ?? traceDeReponse({ nom: 'Axolithe', outils: {} }),
    article = parent?.article ?? noeud('article', { classe: 'message assistant' }, trace.tete, trace.bloc, trace.seule),
    body = noeud('div', { classe: 'message-body' });
  if (!parent) hote.append(article);
  trace.seule.before(body);
  return { article, trace, body, note: noeud('div'), placer: element => trace.seule.before(element) };
}
const utilisateur = (texte, hote) => {
  const article = noeud('article', { classe: 'message user', texte });
  hote.append(article);
  return article;
};
function laPage(hote) {
  const ui = {
    assistantMessage: parent => bloc(hote, parent),
    livres: args => poserLesLivres(hote, args, texte => utilisateur(texte, hote), () => bloc(hote)),
    renderText: (cible, texte) => (cible.textContent = texte),
    modelLoading: () => ({ show() {}, stop() {} }),
    shownHere: () => true,
    citedTakes: { show() {} },
    contextMeter: { observe() {} },
  };
  return new Proxy(ui, { get: (moi, nom) => moi[nom] ?? (() => undefined) });
}
/** Ce qui se voit : chaque message, et d'Axolithe ses mots, puis les lignes de sa trace ouverte. */
const dessin = hote =>
  hote.children.map(article => {
    if (!article.classList.contains('assistant')) return article.textContent;
    const [tete, trace] = ['.tete', '.trace'].map(classe => article.querySelector(classe));
    if (trace.hidden) tete.click();
    return {
      mots: article.querySelectorAll('.message-body').map(body => body.textContent).filter(Boolean),
      etapes: trace.hidden ? [] : trace.children.map(ligne => ['.ligne-verbe', '.ligne-objet', '.ligne-bout'].map(part => ligne.querySelector(part).textContent).join(' ')),
      traits: tete.querySelector('.frise').children.length,
      temps: tete.querySelector('.tete-duree').textContent,
      vitesses: tete.querySelector('.tete-vitesses').textContent,
    };
  });

function fauxFil() {
  const ecoutes = new Map();
  return {
    ecouter: (nom, faire) => (ecoutes.set(nom, faire), () => ecoutes.delete(nom)),
    dire: evenement => ecoutes.get('tour')?.({ id: 't1', conversationId: 'c1', ...evenement }),
  };
}
/** La conversation `messages` relue ; `tour` : il y tourne encore, suivi ici sur `fil`. */
async function relue(messages, tour = null, fil = null) {
  const [racine, principal] = [noeud('div'), noeud('div')],
    vue = vueSousAgent({
      racine,
      principal,
      api: async () => ({ json: async () => ({}) }),
      ui: {
        reponse: (hote, parent) => bloc(hote, parent),
        utilisateur,
        texte: (cible, texte) => (cible.textContent = texte),
        lire: async () => messages,
        tourVivant: async () => tour,
        suivre: ({ hote, conversationId, vue: ici, messages: gardes }) =>
          reprendreLeTour({ api: async () => ({ json: async () => ({}) }), fil, ui: laPage(hote), conversationId, tour, vue: ici, messages: gardes, debut() {}, fin() {}, relire: async () => {} }),
      },
    });
  vue.ouvrir({ conversationId: 'c1', nom: 'Axolithe' });
  await laisser();
  return vue.elements.fil;
}

const lit = (outil, plus = {}) => ({ pense: 'Je regarde ' + outil + '.', outil, ...plus }),
  fini = { pense: 'Tout est là.', texte: 'C’est fait.' },
  TOURS = {
    'livré au milieu': [lit('a.rs', { texte: 'Je lis.' }), lit('b.rs'), 'Ajoute l’AVIF.', lit('c.rs'), fini],
    'avant le premier mot d’Axolithe': ['Ajoute l’AVIF.', lit('a.rs'), fini],
    'plusieurs ensemble, puis un autre': [lit('a.rs'), ['Un.', 'Deux.'], lit('b.rs'), 'Trois.', fini],
    'l’un après l’autre, sans rien entre eux': [lit('a.rs'), 'Un.', 'Deux.', lit('b.rs'), fini],
    'juste avant la fin': [lit('a.rs'), 'Merci.', { texte: 'De rien.' }],
  };

for (const [nom, script] of Object.entries(TOURS))
  test('(23/12) un message livré pendant le travail, ' + nom + ' : en direct comme relu', async t => {
    poserPage(t);
    const { evenements, photos, messages } = leServeur(script),
      attendu = dessin(await relue(messages));
    // La page qui a envoyé le message ; ses événements un par un, puis arrivés tous ensemble.
    for (const ensemble of [false, true]) {
      const hote = noeud('div'),
        fil = fauxFil(),
        ui = laPage(hote);
      const suivi = tourParLeServeur({
        api: async () => ({ json: async () => ({ id: 't1' }) }),
        fil,
        ui,
        signal: new AbortController().signal,
        talkId: 'c1',
        view: bloc(hote),
        history: [],
        content: 'Convertis.',
        loading: ui.modelLoading(),
        started: 0,
        poser() {},
      });
      await laisser();
      for (const evenement of evenements) {
        fil.dire(evenement);
        if (!ensemble) await laisser();
      }
      await suivi;
      assert.deepEqual(dessin(hote), attendu.slice(3), ensemble ? 'arrivés ensemble' : 'un par un');
    }
    // La page rechargée après chaque événement : ce qui reste du tour s'y ajoute au même endroit.
    for (const [rang, photo] of photos.slice(0, -1).entries()) {
      const fil = fauxFil(),
        hote = await relue(photo.messages, photo.tour, fil);
      if (evenements[rang].quoi === 'livres') continue; // (Dit juste avant d'être écrit.)
      for (const evenement of evenements.slice(rang + 1)) fil.dire(evenement);
      await laisser();
      // (Son bilan arrive avec la fin du tour.)
      const vu = part => (part.etapes ? [part.etapes, part.temps, part.vitesses] : part);
      assert.deepEqual(dessin(hote).map(vu), attendu.map(vu), 'rechargée après ' + rang + ' · ' + evenements[rang].quoi);
    }
  });

test('(23/12) chaque bloc d’un tour coupé ne compte que son temps ; une réponse gardée avant eux n’a que son seul bilan', async t => {
  poserPage(t);
  const temps = async messages => dessin(await relue(messages)).flatMap(part => part.temps ?? []),
    { photos, messages } = leServeur(TOURS['livré au milieu']);
  // Le tour d'avant ; 1 + 2 s, deux fois ; puis 1 + 2 + 1 s.
  assert.deepEqual(await temps(messages), ['0 s', '6 s', '4 s']);
  // En plein travail, la page rechargée ne compte que le bloc en cours.
  const { messages: gardes, tour } = photos.findLast(photo => photo.tour.etat === 'outil'),
    hote = await relue(gardes, tour, fauxFil());
  assert.deepEqual(dessin(hote).at(-1).temps, '3 s');
  const anciens = messages.map(({ bilan, ...message }) => (bilan?.suite ? message : bilan ? { ...message, bilan: { ms: 10_000 } } : message));
  assert.deepEqual(await temps(anciens), ['10 s', '', '10 s']);
});

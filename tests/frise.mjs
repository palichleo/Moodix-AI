/** La frise d'un tour de Moodix (public/frise.mjs ; maquette « Moodix 2 », MdCreation, MdModele et MdFin). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { commandesRelues } from '../public/commandes.mjs';
import { avecLeursTextes, bulle, cibleDite, dureeDite, etapesDuTour, frise, penseesDuTour, regroupees } from '../public/frise.mjs';

class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, style: {}, hidden: false });
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
}
const node = (...args) => new Element(...args);
/** Une frise avec son horloge : `horloge.a` en ms, `horloge.battre()` la seconde qui passe. */
function monter() {
  const horloge = { a: 0, battre: null, arrets: 0 },
    changements = [];
  const suite = frise({
    node,
    icon: nom => node('svg', 'i-' + nom),
    now: () => horloge.a,
    every: run => {
      horloge.battre = run;
      return () => {
        horloge.battre = null;
        horloge.arrets++;
      };
    },
    onChange: () => changements.push(true),
  });
  const dits = ligne => ligne.children.map(trait => [trait.className, trait.attributes['data-kind'] ?? '', trait.style.flexGrow]),
    // Pendant le tour, sous la ligne de « MOODIX » ; fini, sur cette ligne, après le chevron.
    traits = () => dits(suite.element),
    replies = () => dits(suite.pli.children[1]),
    rangs = () =>
      suite.liste.children.map(rang => {
        const [signe, nom, mots, temps] = rang.children;
        return [signe.children[0].className, nom.textContent, mots.textContent, temps.textContent];
      });
  return { suite, horloge, traits, replies, rangs, changements };
}
const pense = { genre: 'pense', ms: 4000, resume: 'Un phare.' },
  attend = { genre: 'attend', ms: 12000, resume: 'Krea 2' },
  genere = { genre: 'genere', ms: 48000, resume: 'Krea 2' };

test('une durée se dit comme la maquette : « 4 s », « 48 s », « 1 min 12 », et « < 1 s » sous la seconde', () => {
  assert.equal(dureeDite(4000), '4 s');
  assert.equal(dureeDite(48_400), '48 s');
  assert.equal(dureeDite(72_000), '1 min 12');
  assert.equal(dureeDite(62_000), '1 min 02');
  assert.equal(dureeDite(40), '< 1 s');
  assert.equal(dureeDite(undefined), '< 1 s');
});

test('des créations qui se suivent avec le même modèle ne font qu’une étape, avec leur nombre', () => {
  const serie = [pense, attend, genere, genere, genere, { ...genere, ms: 50000 }, { genre: 'pense', ms: 2000, resume: '' }],
    montrees = regroupees(serie);
  assert.deepEqual(
    montrees.map(etape => [etape.genre, etape.ms, etape.nombre]),
    [['pense', 4000, 1], ['attend', 12000, 1], ['genere', 194_000, 4], ['pense', 2000, 1]],
  );
  assert.equal(bulle(montrees[2]), 'Génère · 4 × Krea 2 · 3 min 14');
  assert.equal(bulle(montrees[1]), 'Attend · Krea 2 · 12 s');
  // Une pensée ne dit que son temps : son texte est dans la liste.
  assert.equal(bulle(montrees[0]), 'Pense · 4 s');
  // Un autre modèle, ou une attente entre deux : des étapes à part. Ce qui n'a pas la forme d'une étape est laissé.
  assert.equal(regroupees([genere, { ...genere, resume: 'Autre' }, attend, genere]).length, 4);
  assert.deepEqual(regroupees([{ genre: 'danse', ms: 1 }, { genre: 'lit', ms: -1 }, null, 'lit']), []);
  assert.deepEqual(regroupees(undefined), []);
});

test('sans étape il n’y a pas de frise ; relue, une conversation montre celles de son tour repliées sur la ligne de « MOODIX »', () => {
  const { suite, horloge, traits, replies } = monter();
  assert.ok(suite.element.hidden && suite.pli.hidden && suite.liste.hidden);
  assert.equal(suite.element.attributes.role, 'img');
  assert.equal(suite.element.attributes['aria-label'], 'Déroulé de la réflexion');
  assert.equal(suite.pli.tag, 'button');
  assert.equal(suite.pli.type, 'button');
  assert.equal(suite.pli.attributes['aria-label'], 'Réflexion');
  assert.equal(suite.pli.children[0].children[0].className, 'i-chevron');
  suite.finir([]);
  assert.ok(suite.element.hidden && suite.pli.hidden && suite.liste.hidden, 'une conversation d’avant');
  suite.finir([pense, attend, genere]);
  assert.equal(suite.element.hidden, true, 'plus rien sous la ligne de « MOODIX »');
  assert.deepEqual(traits(), []);
  assert.equal(suite.pli.hidden, false);
  assert.deepEqual(replies(), [
    ['turn-step', 'pense', '4000'],
    ['turn-step', 'attend', '12000'],
    ['turn-step', 'genere', '48000'],
  ]);
  assert.equal(suite.pli.children[1].children[2].attributes['data-tip'], 'Génère · Krea 2 · 48 s');
  assert.equal(horloge.battre, null, 'rien ne bat');
  assert.ok(suite.pli.children[1].children.every(trait => !('data-current' in trait.attributes)));
});

test('un clic sur la ligne repliée déplie la liste des étapes, un autre la replie', () => {
  const { suite, rangs, changements } = monter();
  suite.finir([pense, { genre: 'lit', ms: 300, resume: 'PRISE 1, PRISE 2' }, attend, genere, genere, { genre: 'pense', ms: 2000, resume: 'Fini.' }]);
  assert.equal(suite.liste.tag, 'ol');
  assert.equal(suite.liste.hidden, true, 'repliée d’abord');
  assert.equal(suite.pli.attributes['aria-expanded'], 'false');
  assert.equal(suite.pli.attributes['data-tip'], 'Voir les étapes');
  suite.pli.onclick();
  assert.equal(suite.liste.hidden, false);
  assert.equal(suite.pli.attributes['aria-expanded'], 'true');
  assert.equal(suite.pli.attributes['data-tip'], 'Replier les étapes');
  assert.equal(changements.length, 1);
  // Son signe, son nom, ce qu'elle fait, son temps ; deux créations qui se suivent : une ligne.
  assert.deepEqual(rangs(), [
    ['i-idea', 'Pense', 'Un phare.', '4 s'],
    ['i-doc', 'Lit', 'PRISE 1, PRISE 2', '< 1 s'],
    ['i-clock', 'Attend', 'Krea 2', '12 s'],
    ['i-image', 'Génère', '2 × Krea 2', '1 min 36'],
    ['i-idea', 'Pense', 'Fini.', '2 s'],
  ]);
  assert.deepEqual(
    suite.liste.children.map(rang => rang.attributes['data-kind']),
    ['pense', 'lit', 'attend', 'genere', 'pense'],
  );
  suite.pli.onclick();
  assert.equal(suite.liste.hidden, true);
  assert.equal(suite.pli.attributes['aria-expanded'], 'false');
  // Un tour sans étape n'a rien à déplier.
  suite.pli.onclick();
  suite.finir([]);
  assert.ok(suite.pli.hidden && suite.liste.hidden);
});

test('une pensée plus longue que sa ligne : tout son texte sur cette ligne, qui s’ouvre sur place sans rien redire', () => {
  const { suite, changements } = monter();
  const longue = 'Horizon bas, faisceau en aplat.\n\nJe cherche des exemples avant d’écrire le prompt.';
  suite.finir(
    [{ genre: 'pense', ms: 4000, resume: 'Horizon bas, faisceau en aplat.' }, genere, { genre: 'pense', ms: 1000, resume: 'Courte.' }, { genre: 'pense', ms: 900, resume: 'Jetée.' }],
    [longue, 'Courte.'],
  );
  const [premiere, , courte, jetee] = suite.liste.children,
    mots = premiere.children[2];
  // Ses mots sont le bouton qui l'ouvre : chaque paragraphe une fois, le premier où il était (pas de « … »).
  assert.equal(premiere.children.length, 4, 'rien sous la ligne');
  assert.equal(mots.tag, 'button');
  assert.equal(mots.type, 'button');
  assert.equal(mots.className, 'turn-row-words is-more');
  assert.deepEqual(mots.children.map(part => [part.tag, part.textContent]), [
    ['p', 'Horizon bas, faisceau en aplat.'],
    ['p', 'Je cherche des exemples avant d’écrire le prompt.'],
  ]);
  assert.equal(mots.attributes['aria-expanded'], 'false');
  assert.equal(mots.attributes['data-tip'], 'Lire toute la réflexion');
  mots.onclick();
  assert.equal(mots.attributes['aria-expanded'], 'true');
  assert.equal(mots.attributes['data-tip'], 'Replier la réflexion');
  assert.equal(mots.children.length, 2, 'ouverte, rien n’est ajouté ni redit');
  assert.equal(changements.length, 1);
  mots.onclick();
  assert.equal(mots.attributes['aria-expanded'], 'false');
  // Une pensée qui tient dans son résumé, ou dont le texte n'a pas été gardé : une ligne simple, rien à ouvrir.
  for (const simple of [courte, jetee]) {
    assert.equal(simple.children[2].tag, 'span');
    assert.equal(simple.children[2].children.length, 0);
  }
  assert.equal(courte.children[2].textContent, 'Courte.');
  // Une première ligne que le résumé a dû couper : elle s'ouvre aussi, avec tout son texte.
  const coupee = 'a'.repeat(200) + '\nLa suite.';
  suite.finir([{ genre: 'pense', ms: 1, resume: 'a'.repeat(160) }], [coupee]);
  assert.deepEqual(suite.liste.children[0].children[2].children.map(part => part.textContent), ['a'.repeat(200), 'La suite.']);
  suite.finir([{ genre: 'pense', ms: 1, resume: 'a'.repeat(160) }], ['a'.repeat(200)]);
  assert.equal(suite.liste.children[0].children[2].tag, 'button');
});

test('chaque pensée retrouve son texte par son début, dans l’ordre du tour', () => {
  const etapes = [
      { genre: 'pense', ms: 1, resume: 'Je réfléchis.' },
      genere,
      { genre: 'pense', ms: 2, resume: 'Je réfléchis.' },
      { genre: 'pense', ms: 3, resume: 'Autre chose.' },
      { genre: 'pense', ms: 4, resume: '' },
    ],
    lies = avecLeursTextes(etapes, ['Je réfléchis.\nPremière.', 'Je   réfléchis.\nSeconde.', '   ', null]);
  assert.deepEqual(
    lies.map(etape => etape.texte),
    ['Je réfléchis.\nPremière.', undefined, 'Je   réfléchis.\nSeconde.', undefined, undefined],
  );
  // Un résumé coupé à sa place (160) retrouve quand même son texte.
  const long = 'a'.repeat(300);
  assert.equal(avecLeursTextes([{ genre: 'pense', ms: 1, resume: 'a'.repeat(160) }], [long])[0].texte, long);
  assert.deepEqual(avecLeursTextes([pense], undefined), [pense]);
});

test('pendant le tour : sur la ligne de « MOODIX » (21/12), l’étape en cours bat et s’allonge, un trait pâle dit ce qui reste à venir ; la liste s’ouvre déjà', () => {
  const { suite, horloge, replies: traits, rangs } = monter();
  // Le serveur dit le tour sans étape encore : rien à montrer.
  suite.montrer([], null);
  assert.equal(suite.pli.hidden, true);
  // Il attend l'accord depuis trois secondes (la page arrive en cours de route).
  horloge.a = 10_000;
  suite.montrer([pense], { genre: 'attend', ms: 3000, resume: 'Krea 2' });
  // Rien sous la ligne de « MOODIX » : la frise est sur elle, après son chevron, dès le premier trait.
  assert.ok(suite.element.hidden && !suite.pli.hidden && suite.liste.hidden);
  assert.deepEqual(traits(), [
    ['turn-step', 'pense', '4000'],
    ['turn-step', 'attend', '3000'],
    ['turn-step-ahead', '', '2000'],
  ]);
  assert.ok('data-current' in suite.pli.children[1].children[1].attributes);
  // La liste se déplie pendant le tour : les étapes finies, puis celle en cours, à son temps.
  suite.pli.onclick();
  assert.equal(suite.liste.hidden, false);
  assert.deepEqual(rangs().map(rang => [rang[1], rang[3]]), [['Pense', '4 s'], ['Attend', '3 s']]);
  suite.pli.onclick();
  horloge.a = 16_000;
  horloge.battre();
  assert.equal(traits()[1][2], '9000');
  assert.equal(traits()[2][2], '3250', 'un quart de ce qui est fait');
  // L'accord donné : la création est en cours ; finie, plus rien ne bat.
  suite.montrer([pense, attend], { genre: 'genere', ms: 0, resume: 'Krea 2' });
  assert.deepEqual(traits().map(trait => trait[1]), ['pense', 'attend', 'genere', '']);
  assert.equal(traits()[2][2], '50', 'à peine commencée, elle a déjà de quoi se voir');
  suite.montrer([pense, attend, genere], null);
  assert.equal(horloge.battre, null);
  assert.deepEqual(traits().map(trait => trait[0]), ['turn-step', 'turn-step', 'turn-step', 'turn-step-ahead']);
  // La fin du tour : ses étapes sur la ligne de « MOODIX », sans trait à venir.
  suite.finir([pense, attend, genere]);
  assert.ok(suite.element.hidden && !suite.pli.hidden);
  assert.deepEqual(traits().map(trait => trait[1]), ['pense', 'attend', 'genere']);
});

test('sous la frise, la carte de l’étape en cours : son signe, son verbe, ce qu’elle vise, son temps ; une pensée n’en a pas', () => {
  const { suite, horloge } = monter();
  const carte = () => {
    const [signe, verbe, cible, temps] = suite.carte.children;
    return [signe.children[0]?.className, verbe.textContent, cible.textContent, temps.textContent, 'data-current' in suite.carte.attributes];
  };
  assert.equal(suite.carte.hidden, true);
  assert.equal(suite.carte.attributes['aria-label'], 'Étape en cours');
  suite.montrer([], { genre: 'pense', ms: 0, resume: '' });
  assert.equal(suite.carte.hidden, true, 'une pensée s’écrit sous la frise, sans carte');
  // Il attend l'accord : qui est attendu d'abord, puis pour quoi.
  horloge.a = 10_000;
  suite.montrer([pense], { genre: 'attend', ms: 3000, resume: 'Krea 2', reponse: true });
  assert.equal(suite.carte.hidden, false);
  assert.equal(suite.carte.attributes['data-kind'], 'attend');
  assert.deepEqual(carte(), ['i-clock', 'Attend', 'votre réponse · Krea 2', '3 s', true]);
  horloge.a = 16_000;
  horloge.battre();
  assert.equal(carte()[3], '9 s', 'son temps avance');
  // Répondu, avant que la suite ne commence : les mêmes mots, rien ne saute.
  suite.montrer([pense, attend], null);
  assert.deepEqual(carte(), ['i-clock', 'Attend', 'votre réponse · Krea 2', '12 s', false]);
  // Il attend sa place, ou une création : pas vous.
  suite.montrer([pense], { genre: 'attend', ms: 3000, resume: 'son tour' });
  assert.deepEqual(carte(), ['i-clock', 'Attend', 'son tour', '3 s', true]);
  // L'accord donné : la création. La carte ne dit que son modèle et son temps, sa carte de création montre le reste.
  suite.montrer([pense, attend], { genre: 'genere', ms: 0, resume: 'Krea 2' });
  assert.deepEqual(carte(), ['i-image', 'Génère', 'Krea 2', '< 1 s', true]);
  // Finie, elle reste là, immobile, pendant que Moodix pense : rien ne saute.
  suite.montrer([pense, attend, genere], null);
  assert.deepEqual(carte(), ['i-image', 'Génère', 'Krea 2', '48 s', false]);
  suite.pense();
  assert.deepEqual(carte(), ['i-image', 'Génère', 'Krea 2', '48 s', false]);
  // L'étape suivante prend sa place.
  suite.montrer([pense, attend, genere], { genre: 'lit', ms: 200, resume: 'PRISE 1, PRISE 2' });
  assert.deepEqual(carte(), ['i-doc', 'Lit', 'PRISE 1, PRISE 2', '< 1 s', true]);
  // Le tour fini : plus de carte, ses étapes sont dans la liste.
  suite.finir([pense, attend, genere]);
  assert.equal(suite.carte.hidden, true);
  // Une question sans mots, une série : ce que la carte vise.
  assert.equal(cibleDite({ genre: 'attend', resume: '', reponse: true }), 'votre réponse');
  assert.equal(cibleDite({ genre: 'attend', resume: 'Laquelle garder ?', reponse: true }), 'votre réponse · Laquelle garder ?');
  assert.equal(cibleDite({ genre: 'attend', resume: 'la fin de la création' }), 'la fin de la création');
  assert.equal(cibleDite({ genre: 'genere', resume: 'Krea 2', nombre: 3 }), '3 × Krea 2');
});

test('une commande de l’agent a son bloc dans le corps, posé à sa place quand elle commence, qui reste ; pas de carte', () => {
  const places = [];
  const horloge = { a: 0, battre: null };
  const suite = frise({
    node,
    icon: nom => node('svg', 'i-' + nom),
    now: () => horloge.a,
    every: run => {
      horloge.battre = run;
      return () => (horloge.battre = null);
    },
    placer: bloc => places.push(bloc),
  });
  const bloc = rang => {
    const [entete, ligne] = suite.blocs()[rang].children,
      [signe, verbe, temps] = entete.children;
    return [signe.children[0].className, verbe.textContent, ligne.tag, ligne.textContent, temps.textContent, 'data-current' in suite.blocs()[rang].attributes];
  };
  const find = { genre: 'commande', ms: 0, resume: 'find . -name "*.png" | head' };
  // Elle commence : son bloc est posé une fois, là où la réponse en est ; la carte se tait.
  horloge.a = 1000;
  suite.montrer([pense], find);
  assert.equal(places.length, 1);
  assert.equal(places[0], suite.blocs()[0]);
  assert.equal(suite.blocs()[0].attributes['aria-label'], 'Commande');
  assert.deepEqual(bloc(0), ['i-terminal', 'Lance', 'pre', 'find . -name "*.png" | head', '< 1 s', true]);
  assert.equal(suite.carte.hidden, true);
  horloge.a = 4000;
  horloge.battre();
  assert.equal(bloc(0)[4], '3 s', 'son temps avance');
  // Une commande qui attend votre accord n'est pas lancée : son bloc s'en va, et revient une fois l'accord donné.
  const retires = [];
  suite.montrer([pense, { ...find, ms: 3200 }], { genre: 'commande', ms: 0, resume: 'rm a' });
  suite.blocs()[1].remove = () => retires.push('rm a');
  suite.montrer([pense, { ...find, ms: 3200 }], { genre: 'attend', ms: 0, resume: 'rm a', accord: true });
  assert.deepEqual(retires, ['rm a']);
  assert.equal(suite.blocs().length, 1);
  // Refusée : la suivante prend la place suivante, pas celle d'une autre.
  // Finie : elle garde son temps ; une deuxième a son propre bloc, posé après.
  const finie = { ...find, ms: 3200 };
  suite.montrer([pense, finie], { genre: 'commande', ms: 0, resume: 'ls' });
  assert.equal(places.length, 3);
  assert.deepEqual(bloc(0).slice(3), ['find . -name "*.png" | head', '3 s', false]);
  assert.deepEqual(bloc(1).slice(3), ['ls', '< 1 s', true]);
  // Le tour arrêté pendant la seconde : un état sans elle ne retire pas son bloc (seule l'attente d'un accord le fait) ;
  // à la fin, il reste et le dit.
  horloge.a = 6000;
  horloge.battre();
  suite.montrer([pense, finie], null);
  assert.equal(suite.blocs().length, 2);
  suite.finir([pense, finie]);
  assert.equal(places.length, 3, 'rien de ce qui a été lancé ne disparaît');
  assert.deepEqual(bloc(0).slice(3), ['find . -name "*.png" | head', '3 s', false]);
  assert.deepEqual(bloc(1).slice(1), ['Arrêté', 'pre', 'ls', '2 s', false]);
  // Relue dans sa conversation, la frise ne pose aucun bloc (la page les refait d'après les appels gardés).
  const relue = frise({ node, placer: bloc => places.push(bloc) });
  relue.finir([pense, finie]);
  assert.equal(relue.blocs().length, 0);
});

test('une étape dit comment elle a fini : dans la liste, dans la bulle, sur la carte et dans le bloc d’une commande', () => {
  const { suite, rangs } = monter();
  const etapes = [
    { genre: 'ecrit', ms: 10, resume: 'C:/a.txt', issue: 'refuse' },
    { genre: 'commande', ms: 2000, resume: 'npm test', issue: 'echec', code: 1 },
    { genre: 'commande', ms: 120_000, resume: 'npm run build', issue: 'delai' },
    { genre: 'commande', ms: 4000, resume: 'npm start', issue: 'arrete' },
    { genre: 'commande', ms: 1000, resume: 'ls' },
    { genre: 'lit', ms: 300, resume: 'https://a.test/x', issue: 'echec', web: { adresse: 'https://a.test/x', site: 'a.test', erreur: 'Request failed with status code: 404' } },
    { genre: 'cherche', ms: 300, resume: '*.png', issue: 'danse' },
  ];
  suite.finir(etapes);
  suite.pli.onclick();
  assert.deepEqual(rangs().map(rang => rang.slice(1)), [
    ['Refusé', 'C:/a.txt', '< 1 s'],
    ['Échec', 'code 1 · npm test', '2 s'],
    ['Échec', 'délai dépassé · npm run build', '2 min 00'],
    ['Arrêté', 'npm start', '4 s'],
    ['Lance', 'ls', '1 s'],
    ['Échec', 'Page introuvable (404) · a.test', '< 1 s'],
    ['Cherche', '*.png', '< 1 s'],
  ]);
  assert.equal(suite.pli.children[1].children[1].attributes['data-tip'], 'Échec · code 1 · npm test · 2 s');
  // La carte, tant que l'étape suivante n'a pas commencé.
  const { suite: vivante } = monter();
  vivante.montrer([etapes[0]], null);
  assert.deepEqual(vivante.carte.children.slice(1).map(partie => partie.textContent), ['Refusé', 'C:/a.txt', '< 1 s']);
});

test('pendant le tour, le bloc d’une commande dit son échec ; une commande refusée n’en laisse pas et ne décale pas les suivantes', () => {
  const { suite } = monter(),
    dits = () =>
      suite.blocs().map(bloc => {
        const [entete, ligne] = bloc.children;
        return [entete.children[1].textContent, ligne.textContent, entete.children[2].textContent];
      }),
    ratee = { genre: 'commande', ms: 2000, resume: 'npm test', issue: 'echec', code: 1 },
    refusee = { genre: 'commande', ms: 0, resume: 'rm a', issue: 'refuse' },
    lente = { genre: 'commande', ms: 120_000, resume: 'npm run build', issue: 'delai' };
  suite.montrer([], { genre: 'commande', ms: 0, resume: 'npm test' });
  assert.deepEqual(dits(), [['Lance', 'npm test', '< 1 s']]);
  suite.montrer([ratee], null);
  assert.deepEqual(dits(), [['Échec', 'npm test', 'code 1 · 2 s']]);
  // Refusée sans qu'une question vous ait été posée (un sous-agent qui ne fait que lire) : son bloc s'en va.
  suite.montrer([ratee], { genre: 'commande', ms: 0, resume: 'rm a' });
  const retires = [];
  suite.blocs()[1].remove = () => retires.push('rm a');
  suite.montrer([ratee, refusee], null);
  assert.deepEqual(retires, ['rm a']);
  assert.equal(suite.blocs().length, 1);
  suite.montrer([ratee, refusee, lente], null);
  assert.deepEqual(dits(), [['Échec', 'npm test', 'code 1 · 2 s'], ['Échec', 'npm run build', 'délai dépassé · 2 min 00']]);
  suite.finir([ratee, refusee, lente]);
  assert.deepEqual(dits(), [['Échec', 'npm test', 'code 1 · 2 s'], ['Échec', 'npm run build', 'délai dépassé · 2 min 00']]);
});

test('une commande sur plusieurs lignes : entière dans son bloc, dépliée à la demande dans la liste, sa première ligne ailleurs', () => {
  const { suite, changements } = monter();
  const ecrite = 'cd outils\nfor f in *.png; do\n  echo "$f"\ndone',
    etape = { genre: 'commande', ms: 2000, resume: ecrite, issue: 'echec', code: 2 };
  suite.montrer([], { genre: 'commande', ms: 0, resume: ecrite });
  suite.pli.onclick();
  assert.equal(suite.blocs()[0].children[1].textContent, ecrite);
  // Pendant qu'elle tourne, sa ligne est refaite chaque seconde : rien à ouvrir.
  let mots = suite.liste.children[0].children[2];
  assert.deepEqual([mots.tag, mots.textContent], ['span', 'cd outils …']);
  suite.montrer([etape], null);
  mots = suite.liste.children[0].children[2];
  assert.equal(mots.tag, 'button');
  assert.deepEqual(mots.children.map(part => part.textContent), ['code 2 · ' + ecrite]);
  assert.equal(mots.attributes['data-tip'], 'Lire toute la commande');
  const avant = changements.length;
  mots.onclick();
  assert.equal(mots.attributes['aria-expanded'], 'true');
  assert.equal(mots.attributes['data-tip'], 'Replier la commande');
  assert.equal(changements.length, avant + 1);
  assert.equal(suite.pli.children[1].children[0].attributes['data-tip'], 'Échec · code 2 · cd outils … · 2 s');
  // Très longue sur une ligne : elle s'ouvre aussi, au lieu de remplir la liste.
  suite.finir([{ genre: 'commande', ms: 1, resume: 'a'.repeat(161) }]);
  assert.equal(suite.liste.children[0].children[2].tag, 'button');
});

test('relue, une conversation donne à chaque commande son étape, jamais celle d’une autre', () => {
  const appel = (command, name = 'shell') => ({ function: { name, arguments: JSON.stringify({ command }) } }),
    refus = 'Error: the user did not allow this shell call (execute). Do not retry it unchanged.',
    sans = JSON.stringify({ status: 'cancelled', unanswered: true }),
    etapes = [
      { genre: 'attend', ms: 9, resume: 'rm a' },
      { genre: 'commande', ms: 1, resume: 'rm a', issue: 'refuse' },
      { genre: 'commande', ms: 2000, resume: 'npm test', issue: 'echec', code: 1 },
      { genre: 'commande', ms: 3000, resume: 'ls' },
      { genre: 'commande', ms: 4000, resume: 'npm start' },
    ];
  const relire = commandesRelues(etapes);
  assert.equal(relire(appel('rm a'), refus), null, 'refusée : pas de bloc');
  assert.equal(relire({ function: { name: 'read', arguments: '{}' } }, ''), null);
  assert.deepEqual(relire(appel('npm test'), 'sortie'), { commande: 'npm test', ms: 2000, issue: 'echec', code: 1 });
  assert.deepEqual(relire(appel('ls', 'bash'), 'a.png'), { commande: 'ls', ms: 3000, issue: '', code: undefined });
  // D'avant, une commande arrêtée n'avait pas d'issue : elle n'a rien rendu.
  assert.deepEqual(relire(appel('npm start'), undefined), { commande: 'npm start', ms: 4000, issue: 'arrete', code: undefined });
  assert.equal(commandesRelues(etapes.slice(4))(appel('npm start'), sans).issue, 'arrete');
  // Arrêté pendant l'attente de votre accord : elle n'est jamais partie.
  assert.equal(commandesRelues(etapes.slice(0, 1))(appel('rm a'), undefined), null);
  // Sans étape gardée (une conversation d'avant), une commande qui a rendu quelque chose a été faite.
  assert.deepEqual(commandesRelues([])(appel('ls'), 'a.png'), { commande: 'ls', ms: null, issue: '', code: undefined });
});

test('pendant le tour, la liste donne les réflexions entières, celle en cours comprise', () => {
  const { suite, rangs } = monter();
  suite.montrer([{ genre: 'pense', ms: 2000, resume: 'Je regarde.' }], null);
  suite.pensees(['Je regarde.\nPuis je cherche.']);
  suite.pli.onclick();
  const mots = suite.liste.children[0].children[2];
  assert.equal(mots.tag, 'button');
  assert.deepEqual(mots.children.map(part => part.textContent), ['Je regarde.', 'Puis je cherche.']);
  // Ouverte, elle le reste quand l'étape en cours avance.
  mots.onclick();
  suite.montrer([{ genre: 'pense', ms: 2000, resume: 'Je regarde.' }], { genre: 'lit', ms: 100, resume: 'a.txt' });
  assert.equal(suite.liste.children[0].children[2], mots);
  assert.equal(mots.attributes['aria-expanded'], 'true');
  assert.deepEqual(rangs().map(rang => rang[1]), ['Pense', 'Lit']);
});

test('entre deux états, la page ouvre une pensée quand la réflexion commence et la ferme à ses mots', () => {
  const { suite, horloge, replies: traits } = monter();
  // Un serveur qui ne dit pas les étapes : aucune pensée n'est inventée.
  suite.pense();
  assert.equal(suite.pli.hidden, true);
  suite.montrer([], null);
  horloge.a = 1000;
  suite.pense();
  suite.pense();
  assert.deepEqual(traits().map(trait => trait[1]), ['pense', '']);
  horloge.a = 5000;
  suite.reponse();
  suite.reponse();
  assert.deepEqual(traits(), [
    ['turn-step', 'pense', '4000'],
    ['turn-step-ahead', '', '2000'],
  ]);
  assert.equal(horloge.battre, null);
  // L'état suivant dit ce qu'il en est vraiment : la pensée de la page laisse la place à celle du serveur.
  suite.montrer([{ genre: 'pense', ms: 4100, resume: 'Un phare.' }], null);
  assert.deepEqual(suite.etapes().map(etape => etape.ms), [4100]);
  // Arrêté pendant une pensée que le serveur n'a pas dite : elle reste, avec son temps.
  horloge.a = 6000;
  suite.pense();
  horloge.a = 9000;
  suite.finir();
  assert.deepEqual(suite.etapes().map(etape => etape.ms), [4100, 3000]);
  assert.equal(horloge.battre, null);
  suite.pense();
  assert.equal(suite.etapes().length, 2, 'le tour fini, plus rien ne s’ouvre');
  // Le texte de ses pensées, donné après sa fin, rejoint la liste.
  suite.finir(undefined, ['Un phare.\nSur une falaise.']);
  assert.equal(suite.etapes()[0].texte, 'Un phare.\nSur une falaise.');
});

test('les étapes et les pensées d’un tour relu : celles de ses messages de Moodix, jusqu’au message suivant de l’utilisateur', () => {
  const messages = [
    { role: 'user', content: 'Avant.' },
    { role: 'assistant', content: 'Réponse d’avant.', reasoning_content: 'Avant.', etapes: [{ genre: 'pense', ms: 1000, resume: '' }] },
    { role: 'user', content: 'Un phare.' },
    { role: 'assistant', content: '', tool_calls: [{}], reasoning_content: 'Un phare.\nSur une falaise.', etapes: [pense, attend, genere] },
    { role: 'tool', content: '{}' },
    { role: 'user', internal: true, content: 'Copies.' },
    { role: 'assistant', content: 'Voilà.', reasoning_content: 'Fini.', etapes: [{ genre: 'pense', ms: 2000, resume: 'Fini.' }] },
    { role: 'user', content: 'Merci.' },
    { role: 'assistant', content: 'Avec plaisir.' },
  ];
  assert.deepEqual(etapesDuTour(messages, 3).map(etape => etape.genre), ['pense', 'attend', 'genere', 'pense']);
  assert.deepEqual(penseesDuTour(messages, 3), ['Un phare.\nSur une falaise.', 'Fini.']);
  assert.deepEqual(etapesDuTour(messages, 1).map(etape => etape.ms), [1000]);
  assert.deepEqual(etapesDuTour(messages, 8), [], 'un tour sans étape');
  assert.deepEqual(penseesDuTour(messages, 8), []);
});

test('un allègement du contexte est une étape « Compact » de la liste et de la frise : son signe et ses tailles', () => {
  const { suite, rangs } = monter();
  const compact = { genre: 'allege', ms: 400, resume: '118 k → 31 k', compact: { avant: 118_000, apres: 31_000, gardes: [], retires: [] } };
  suite.finir([pense, compact, { genre: 'lit', ms: 300, resume: 'a.rs' }]);
  suite.pli.onclick();
  assert.deepEqual(rangs()[1], ['i-compact', 'Compact', '118 k → 31 k', '< 1 s']);
  assert.equal(bulle(compact), 'Compact · 118 k → 31 k · < 1 s');
  // Il a son bloc dans le corps de la réponse : jamais de carte d'étape en cours.
  assert.equal(suite.carte.hidden, true);
});

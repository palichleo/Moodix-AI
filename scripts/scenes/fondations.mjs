/** Étape 1, les fondations : le fond, et chaque composant de public/composants/ dans ses états. */

/** La planche des composants, posée sur la page ; elle vérifie aussi ce que fait le clavier. */
const composants = async a => {
  await a.js(`(async () => {
    const de = async nom => import('/composants/' + nom + '.mjs');
    const [{ noeud, icone }, { bouton, boutonIcone }, { champ }, { interrupteur }, { glissiere }, { choix }, { panneau, basculer }, { ouvrirMenu, menuChoix }, { signe }, { vif, avancer }] =
      await Promise.all([de('noeud'), de('bouton'), de('champ'), de('interrupteur'), de('glissiere'), de('choix'), de('panneau'), de('menu'), de('signe'), import('/vivant/vif.mjs')]);
    globalThis.dits = [];
    const dire = quoi => v => dits.push(quoi + (v === undefined ? '' : ' ' + v));
    const rang = (...quoi) => noeud('div', { style: 'display:flex;gap:18px;align-items:center;flex-wrap:wrap' }, ...quoi);
    const p = panneau({ nom: 'Réglages du modèle', titre: 'LTX 2.5', parties: [glissiere({ nom: 'Pas', max: 50, valeur: 20 }), interrupteur({ nom: 'Dans le panneau', mis: true })] });
    const ouvre = bouton({ mot: 'Ouvrir le panneau', sorte: 'creux', action: () => basculer(p, ouvre) }), menu = boutonIcone({ icone: 'plus', nom: 'Autres actions', action: () => ouvrirMenu(menu, [
      { intitule: 'Cette prise' }, { mot: 'Renommer', icone: 'ecrit', action: dire('renommer') }, { mot: 'Copier', icone: 'copie', note: 'Ctrl C', action: dire('copier') }, null,
      { mot: 'Supprimer', icone: 'corb', eteint: 'Elle sert dans un montage' }, { mot: 'Télécharger', icone: 'tele', action: dire('telecharger') }], { aligne: 'start' }) });
    ouvre.id = 'essai-panneau'; menu.id = 'essai-menu';
    const listeA = menuChoix({ nom: 'Autorisations', choix: [{ id: 'd', mot: 'Demander' }, { id: 'a', mot: 'Tout accepter' }], choisi: 'd', change: dire('autorisations') });
    listeA.id = 'essai-liste';
    const mot = choix({ nom: 'Mouvement', choix: [{ id: 'fige', mot: 'Figé' }, { id: '24', mot: '24 i/s' }, { id: 'x', mot: 'Vite', eteint: 'Pas ici' }], choisi: '24', change: dire('mouvement') });
    mot.id = 'essai-choix';
    const inter = interrupteur({ nom: 'Grain', change: dire('grain') }); inter.id = 'essai-interrupteur';
    const boules = [1, 2, 3].map(() => vif("boule")), taille = (e, n) => noeud('span', { style: 'position:relative;flex:none;width:' + n + 'px;height:' + n + 'px' }, e);
    const planche = coin => noeud('section', { classe: 'neuf' + coin, style: 'display:flex;flex-direction:column;gap:22px;padding:28px;background:var(--panneau);border-radius:var(--r-bloc)' },
      rang(bouton({ mot: 'Enregistrer', sorte: 'oui' }), bouton({ mot: 'Annuler', sorte: 'creux' }), bouton({ mot: 'Modifier', sorte: 'clair', icone: 'ecrit' }), bouton({ mot: 'Plus tard', sorte: 'doux' }), bouton({ mot: 'Générer', sorte: 'oui', eteint: 'Aucun modèle' })),
      rang(...['roue', 'dossier', 'grille', 'mic', 'haut', 'copie', 'corb'].map(nom => boutonIcone({ icone: nom, nom })), boutonIcone({ icone: 'haut', nom: 'Envoyer', eteint: 'Rien à envoyer' })),
      rang(...['en-cours', 'a-vous', 'a-venir', 'fait', 'non-vu', 'rate', 'arrete', 'refuse'].map(signe)),
      champ({ nom: 'Dossier des images', valeur: 'D:\\\\Images\\\\Axolithe', mono: true, bout: { mot: 'Localiser' } }), champ({ invite: 'Chercher un réglage', icone: 'cherche' }),
      rang(glissiere({ nom: 'Dose', pas: 5, valeur: 70, dit: v => v + ' %' }), interrupteur({ nom: 'Mis', mis: true }), interrupteur({ nom: 'Non' }), interrupteur({ nom: 'Éteint', eteint: 'Aucune carte' })));
    document.body.append(noeud('div', { id: 'planche', style: 'position:fixed;inset:60px 0 0;z-index:50;display:grid;grid-template-columns:660px 660px;gap:24px;place-content:start center;background:#0c0c0c' },
      planche(''), planche(' conversation'),
      noeud('section', { classe: 'neuf', style: 'display:flex;flex-direction:column;gap:22px;padding:0 28px' }, rang(ouvre, menu, listeA, mot, inter), noeud('div', { style: 'display:flex;gap:24px;margin-left:360px' }, ...boules.map(b => taille(b, 64)), vif('eclipse', { p: .4 }), taille(vif("metal", { p: 0.5 }), 64))),
    ));
  })()`);
  const verifier = async (code, quoi) => {
    if (!(await a.js(code))) throw new Error('clavier : ' + quoi + ' ; dit : ' + (await a.js('dits.join(", ")') + ' ; ici : ' + await a.js('document.activeElement.outerHTML.slice(0,160) + " menu:" + document.querySelectorAll(".menu-lignes").length')));
  };
  const viser = id => a.js(`document.getElementById('${id}').focus()`);
  // L'interrupteur, à la barre d'espace.
  await viser('essai-interrupteur');
  await a.touche(' ');
  await verifier(`dits.at(-1) === 'grain true' && document.getElementById('essai-interrupteur').getAttribute('aria-checked') === 'true'`, 'interrupteur');
  // La rangée : les flèches, l'éteint sauté.
  await a.js(`document.querySelector('#essai-choix [aria-checked="true"]').focus()`);
  await a.touche('ArrowRight');
  await verifier(`dits.at(-1) === 'mouvement fige'`, 'choix');
  // Le menu : ouvert à Entrée, première lettre, Échap rend le clavier au bouton, l'éteint ne fait rien.
  await viser('essai-menu');
  await a.touche('Enter');
  await verifier(`document.activeElement.textContent === 'Renommer'`, 'menu ouvert sur sa première ligne');
  await a.touche('s');
  await a.touche('Enter');
  await verifier(`document.activeElement.textContent === 'Supprimer' && document.activeElement.checkVisibility()`, 'une ligne éteinte ne fait rien');
  // Le premier Échap ferme la bulle qui dit pourquoi (help-tips.mjs), le second le menu.
  await a.touche('Escape');
  await a.touche('Escape');
  await verifier(`document.activeElement.id === 'essai-menu' && !document.querySelector('.menu-lignes')`, 'Échap ferme le menu et rend le clavier');
  await viser('essai-liste');
  await a.touche('Enter');
  await a.touche('ArrowDown');
  await a.touche('Enter');
  await verifier(`dits.at(-1) === 'autorisations a' && document.getElementById('essai-liste').textContent === 'Tout accepter'`, 'liste');
  // Un clic sur le bouton d'un panneau ouvert le ferme.
  await a.clic('#essai-panneau');
  await verifier(`Boolean(document.querySelector('.panneau:popover-open'))`, 'panneau ouvert');
  await a.clic('#essai-panneau');
  await verifier(`!document.querySelector('.panneau:popover-open')`, 'panneau refermé par son bouton');
  await a.clic('#essai-panneau');
};

export default {
  accueil: async () => {},
  'p-interface': async a => {
    await a.clic('#settings-open');
    await a.attendre(`document.getElementById('settings').open`);
    await a.js(`document.querySelector('#settings [data-settings-tab="interface"]').click()`);
    await a.pause(500);
  },
  // Le fond choisi suit la page : il s'éteint dans le Studio, revient au chat, et les quatre se choisissent.
  fond: Object.assign(
    async a => {
      const vues = selecteur => a.js(`(() => { const s = getComputedStyle(document.querySelector('${selecteur}')); return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.01; })()`),
        exiger = async (selecteur, oui, quand) => {
          for (let i = 0; (await vues(selecteur)) !== oui; i++) {
            if (i > 40) throw new Error(`${selecteur} ${oui ? 'invisible' : 'visible'} : ${quand}`);
            await a.pause(150);
          }
        };
      await exiger('.room-essence', true, 'au chat');
      await a.js(`document.getElementById('studio-open').click()`);
      await exiger('.room-essence', false, 'dans le Studio');
      await a.js(`document.getElementById('chat-open').click()`);
      await a.attendre(`document.body.dataset.view === 'chat'`);
      for (const [fond, piece] of [['anodisee', '.room-anodisee'], ['irisee', '.room-iris'], ['essence', '.room-essence']]) {
        await a.js(`document.documentElement.dataset.lighting = '${fond}'`);
        await exiger(piece, true, fond);
        for (const autre of ['.room-anodisee', '.room-iris', '.room-essence']) if (autre !== piece) await exiger(autre, false, fond);
      }
      await a.js(`document.documentElement.dataset.lighting = 'anodisee'`);
      await a.pause(1200);
    },
    { seule: true },
  ),
  composants: Object.assign(composants, { seule: true }),
};

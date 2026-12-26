/*
 * Le script d'Axolithe dans une maquette, avant tout le reste (copie.rs l'y met). Il tourne enfermé avec elle : ni réseau, ni
 * page parente, seulement des messages. La page d'Axolithe ne croit que les champs qu'elle attend, et le serveur les relit.
 *   { quoi: 'vie' }                     sa réponse au même message de la page : la maquette ne tourne pas sans fin
 *   { quoi: 'dessin', demande, … }      ce qui ne va pas, et son image, quand la page le demande (`dessine`)
 *   { quoi: 'echap' }                   Échap, tapé dans la maquette, qui ne s'en sert pas : aucune autre touche ne sort d'ici
 *   { quoi: 'page', vers }              un lien vers une autre page de la maquette, cliqué
 *   { quoi: 'place', place }            où l'on en est, pour la version suivante : elle la reçoit dans le nom de son cadre
 */
(() => {
  'use strict';
  const moi = document.currentScript,
    // Les erreurs de script disent une ligne de cette copie : celles de ce script sont en trop.
    decalage = moi.textContent.split('\n').length - 1,
    page = window.parent,
    dire = message => page.postMessage({ axolithe: 'apercu', ...message }, '*'),
    // Les lignes que ses fichiers voisins ajoutent à cette copie : [la première, combien de plus, le fichier] (copie.rs).
    AJOUTS = [/* ajouts */],
    place = window.name;
  moi.remove();
  window.name = '';
  /** Une ligne de cette copie : celle du fichier de la maquette, ou d'un de ses voisins. */
  const vraie = copie => {
    let ligne = copie - decalage,
      plus = 0;
    for (const [de, combien, nom] of AJOUTS) {
      if (ligne < de) break;
      if (nom && ligne <= de + combien) return { nom, ligne: ligne - de + 1 };
      plus += combien;
    }
    return { nom: '', ligne: Math.max(0, ligne - plus) };
  };

  // Ce qu'une page enfermée n'a pas, et que les maquettes attendent : une petite mémoire, vidée à chaque ouverture.
  const memoire = () => {
    const garde = new Map();
    return {
      get length() {
        return garde.size;
      },
      key: rang => [...garde.keys()][rang] ?? null,
      getItem: cle => garde.get(String(cle)) ?? null,
      setItem: (cle, valeur) => void garde.set(String(cle), String(valeur)),
      removeItem: cle => void garde.delete(String(cle)),
      clear: () => garde.clear(),
    };
  };
  for (const nom of ['localStorage', 'sessionStorage']) Object.defineProperty(window, nom, { value: memoire(), configurable: true });
  // La politique ne couvre pas toujours ce réseau-là.
  for (const nom of ['RTCPeerConnection', 'webkitRTCPeerConnection']) delete window[nom];
  // Le curseur reste là où l'utilisateur écrit : elle ne le prend qu'une fois cliquée.
  const prendreLeCurseur = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (...choix) {
    if (navigator.userActivation?.hasBeenActive) prendreLeCurseur.apply(this, choix);
  };
  window.focus = () => {};
  // Ni page de plus dans l'historique : le navigateur garderait en vie une maquette qui boucle, une fois fermée (mesuré), et les
  // suivantes attendraient avec elle.
  history.pushState = (...quoi) => history.replaceState(...quoi);
  // Un formulaire ne part jamais d'ici : l'enfermement l'arrête avant même de prévenir la maquette. Ce script fait donc le reste,
  // comme le navigateur : ce qui manque est réclamé, son script reçoit l'envoi, sa fenêtre se ferme.
  const envoyer = (formulaire, bouton = null) => {
    if (!formulaire?.isConnected) return;
    // (Réclamer un champ y met le curseur : jamais avant un clic.)
    const reclamer = navigator.userActivation?.hasBeenActive ? 'reportValidity' : 'checkValidity';
    if (!(formulaire.noValidate || bouton?.formNoValidate || formulaire[reclamer]())) return;
    const suite = formulaire.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: bouton })),
      methode = bouton?.getAttribute('formmethod') ?? formulaire.getAttribute('method');
    if (suite && methode?.trim().toLowerCase() === 'dialog') formulaire.closest('dialog[open]')?.close(bouton?.getAttribute('value') ?? undefined);
  };
  const envoie = el => el?.type === 'submit' || (el?.localName === 'input' && el.type === 'image');
  // (Même bloqué, un vrai envoi ferait tourner encore la maquette qui boucle, une fois fermée : mesuré. Le permettre, `allow-forms`, en
  // laisserait passer d'autres : ceux d'un clic.)
  HTMLFormElement.prototype.submit = () => {};
  HTMLFormElement.prototype.requestSubmit = function (bouton) {
    envoyer(this, bouton);
  };
  // (Au clic suivant tout le monde l'a entendu : la maquette a pu l'arrêter, ou ne pas le laisser remonter.)
  addEventListener(
    'click',
    evenement => {
      const bouton = evenement.composedPath().find(el => envoie(el) && el.form);
      if (bouton && !bouton.matches(':disabled')) setTimeout(() => evenement.defaultPrevented || envoyer(bouton.form, bouton));
    },
    true,
  );
  // Entrée, dans le seul champ d'un formulaire sans bouton. (Avec un bouton, le navigateur le clique lui-même.)
  const UNE_LIGNE = /^(text|search|url|tel|email|password|date|month|week|time|datetime-local|number)$/;
  addEventListener(
    'keydown',
    evenement => {
      const [champ] = evenement.composedPath(),
        dits = [...(champ.form?.elements ?? [])];
      if (evenement.key !== 'Enter' || evenement.isComposing || !UNE_LIGNE.test(champ.type) || dits.some(envoie)) return;
      if (dits.filter(el => UNE_LIGNE.test(el.type)).length === 1) setTimeout(() => evenement.defaultPrevented || envoyer(champ.form));
    },
    true,
  );
  // Un lien vers une autre page ne fait jamais partir la maquette. Une autre de ses pages, c'est Axolithe qui l'ouvre, si la maquette
  // n'a pas déjà fait quelque chose de ce clic ; une adresse du web ne mène nulle part.
  const lienDe = evenement => evenement.target.closest?.('a[href], area[href]'),
    sansAncre = adresse => adresse.split('#')[0],
    ici = lien => sansAncre(lien.href) === sansAncre(location.href);
  addEventListener(
    'click',
    evenement => {
      const lien = lienDe(evenement);
      if (!lien || !/^https?:/.test(lien.protocol) || ici(lien)) return;
      evenement.preventDefault();
      const vers = lien.getAttribute('href').trim();
      if (/^([a-z][a-z\d+.-]*:|\/\/)/i.test(vers)) return;
      let sien = false;
      evenement.preventDefault = () => (sien = true);
      setTimeout(() => sien || dire({ quoi: 'page', vers }));
    },
    true,
  );
  // Une ancre y mène comme d'habitude, sans page de plus dans l'historique.
  addEventListener('click', evenement => {
    const lien = lienDe(evenement);
    if (evenement.defaultPrevented || !lien?.hash || !ici(lien)) return;
    evenement.preventDefault();
    location.replace(lien.href);
  });

  // `alert` et `confirm` : l'enfermement les rend muets, leur fenêtre s'ouvre donc dans la maquette. Une question n'attend pas sa
  // réponse : c'est d'abord « non », et « OK » rejoue le geste qui l'a posée, avec « oui ».
  const fenetres = new Set();
  function fenetre(texte, boutons) {
    // (Une maquette qui en ouvre sans cesse.)
    if (fenetres.size >= 3) return;
    const hote = document.createElement('div'),
      boite = document.createElement('dialog'),
      dit = document.createElement('p'),
      fermer = () => (fenetres.delete(hote), hote.remove());
    dit.textContent = texte;
    dit.style.cssText = 'margin:0 0 16px;white-space:pre-wrap;overflow-wrap:anywhere';
    boite.style.cssText = 'position:fixed;inset:0;margin:auto;max-width:min(420px,80vw);max-height:80vh;overflow:auto;font:16px system-ui;z-index:2147483647';
    boite.append(
      dit,
      ...boutons.map(([mot, geste]) => {
        const bouton = document.createElement('button');
        bouton.textContent = mot;
        bouton.style.cssText = 'font:inherit;padding:6px 16px;margin-right:8px';
        bouton.onclick = () => (fermer(), geste?.());
        return bouton;
      }),
    );
    boite.addEventListener('close', fermer);
    boite.addEventListener('keydown', evenement => evenement.key === 'Escape' && (evenement.preventDefault(), fermer()));
    hote.attachShadow({ mode: 'closed' }).append(boite);
    (document.body ?? document.documentElement).append(hote);
    fenetres.add(hote);
    // (Avant un clic, elle ne prend pas le curseur.)
    if (navigator.userActivation?.hasBeenActive) boite.showModal();
    else boite.setAttribute('open', '');
  }
  window.alert = (texte = '') => fenetre(String(texte), [['OK']]);
  let oui = 0,
    deja = 0,
    demandee = null;
  window.confirm = (texte = '') => {
    if (oui > 0) return Boolean(oui--);
    const evenement = window.event,
      { type, target: cible, submitter: bouton } = evenement ?? {},
      fois = deja + 1,
      geste = { click: () => (cible.click ? cible.click() : cible.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))), submit: () => envoyer(cible, bouton) }[type];
    // (Ce geste a déjà posé sa question : une seule à la fois.)
    if (evenement && demandee === evenement) return false;
    demandee = evenement;
    const rejouer = () => {
      oui = deja = fois;
      try {
        geste();
      } finally {
        oui = deja = 0;
      }
    };
    fenetre(String(texte), geste ? [['OK', rejouer], ['Annuler']] : [['OK']]);
    return false;
  };

  // Échap rend la main à Axolithe, même après un clic ici ; la maquette qui s'en sert (`preventDefault`) le garde.
  addEventListener(
    'keydown',
    evenement => {
      if (evenement.key !== 'Escape' || !evenement.isTrusted || evenement.isComposing || evenement.repeat) return;
      setTimeout(() => evenement.defaultPrevented || dire({ quoi: 'echap' }));
    },
    true,
  );
  // Sur un téléphone ou une tablette, la barre de défilement se pose sur la page sans lui prendre de largeur. Un ordinateur garde
  // la sienne. (820 : la largeur de la tablette, `Ecran`.) L'image suit la même règle (`photo`).
  const SANS_BARRE = '@media (max-width:820px){*{scrollbar-width:none!important}}',
    tactile = new CSSStyleSheet();
  tactile.replaceSync(SANS_BARRE);
  document.adoptedStyleSheets = [tactile];

  const erreurs = [],
    manquants = new Map(),
    dossier = location.href.replace(/[^/]*$/, '');
  /** L'adresse telle que la maquette l'écrit : la nôtre, devant, n'apprend rien. */
  const ecrite = adresse => String(adresse).replace(dossier, '').replace(location.origin, '');
  addEventListener(
    'error',
    ({ message, lineno, target }) => {
      if (message) {
        const { nom, ligne } = vraie(lineno);
        erreurs.push(nom ? { valeur: `${message} (${nom}, line ${ligne})`, ligne: 0 } : { valeur: message, ligne });
      }
      else if (target instanceof Element) manquants.set(ecrite(target.src || target.href || ''), ligneDe(target));
    },
    true,
  );
  addEventListener('unhandledrejection', ({ reason }) => erreurs.push({ valeur: String(reason), ligne: 0 }));
  document.addEventListener('securitypolicyviolation', ({ blockedURI, lineNumber }) => {
    const adresse = ecrite(blockedURI),
      porteur = [...document.querySelectorAll('[src], [href]')].find(el => ecrite(el.src || el.href) === adresse);
    manquants.set(adresse, porteur ? ligneDe(porteur) : manquants.get(adresse) || (lineNumber ? vraie(lineNumber).ligne : 0));
  });

  const ligneDe = el => Number(el.closest('[data-axolithe-ligne]')?.dataset.axolitheLigne ?? 0);
  const styles = new Map(),
    style = el => styles.get(el) ?? styles.set(el, getComputedStyle(el)).get(el);
  const racine = document.documentElement;
  const estLaPage = el => !el || el === document.body || el === racine;

  // Les couleurs, lues par le navigateur lui-même : il en connaît toutes les écritures.
  const couleurs = new Map();
  let pinceau;
  function couleur(ecriture) {
    if (couleurs.has(ecriture)) return couleurs.get(ecriture);
    // L'écriture ordinaire se lit telle quelle : certains navigateurs brouillent un peu les pixels qu'on relit.
    const simple = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(ecriture);
    if (simple) {
      const lue = [...simple.slice(1, 4).map(Number), Number(simple[4] ?? 1)];
      couleurs.set(ecriture, lue);
      return lue;
    }
    pinceau ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
    pinceau.clearRect(0, 0, 1, 1);
    pinceau.fillStyle = ecriture;
    pinceau.fillRect(0, 0, 1, 1);
    const [r, v, b, a] = pinceau.getImageData(0, 0, 1, 1).data,
      lue = [r, v, b, a / 255];
    couleurs.set(ecriture, lue);
    return lue;
  }
  const poser = (dessus, dessous) => [...[0, 1, 2].map(i => dessus[i] * dessus[3] + dessous[i] * (1 - dessus[3])), 1];
  const clarte = c => {
    const [r, v, b] = c.slice(0, 3).map(n => (n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * v + 0.0722 * b;
  };
  const contraste = (a, b) => {
    const [clair, sombre] = [clarte(a), clarte(b)].sort((x, y) => y - x);
    return (clair + 0.05) / (sombre + 0.05);
  };
  const enHexa = c => `#${c.slice(0, 3).map(n => Math.round(n).toString(16).padStart(2, '0')).join('')}`;

  const bordee = s => ['Top', 'Right', 'Bottom', 'Left'].some(cote => parseFloat(s[`border${cote}Width`]) > 0 && s[`border${cote}Style`] !== 'none');
  const peinte = s => s.backgroundImage !== 'none' || couleur(s.backgroundColor)[3] > 0;
  const chevauche = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  /** La couleur derrière un élément ; rien quand une image, un dégradé ou un flou la rend incertaine. */
  function fondDe(el) {
    const couches = [];
    for (let a = el; a; a = a.parentElement) {
      const s = style(a);
      if (s.backgroundImage !== 'none' || s.mixBlendMode !== 'normal' || (s.backdropFilter ?? 'none') !== 'none') return null;
      const c = couleur(s.backgroundColor);
      if (c[3] > 0) couches.push(c);
      if (c[3] === 1) break;
    }
    if (couches.at(-1)?.[3] !== 1 && /dark/.test(style(racine).colorScheme)) return null;
    return couches.reduceRight((dessous, dessus) => poser(dessus, dessous), [255, 255, 255, 1]);
  }
  /** Un élément posé à part (une image, un voile) passe-t-il sous ce texte ? Son fond n'est alors pas celui qu'on croit. */
  let calques;
  function poseSur(el, boite) {
    calques ??= [...document.body.querySelectorAll('*')].filter(c =>
      c.matches('img, video, canvas, svg') || (/absolute|fixed/.test(style(c).position) && peinte(style(c))));
    if (calques.some(c => !c.contains(el) && !el.contains(c) && chevauche(c.getBoundingClientRect(), boite))) return true;
    for (let a = el; a; a = a.parentElement)
      for (const autour of ['::before', '::after']) {
        const s = getComputedStyle(a, autour);
        if (s.content !== 'none' && /absolute|fixed/.test(s.position) && peinte(s)) return true;
      }
    return false;
  }

  /** Les éléments qui portent un texte visible, et la place de ce texte. */
  function textes() {
    const vus = new Map(),
      marche = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let noeud; (noeud = marche.nextNode()) && vus.size < 2000; ) {
      const el = noeud.parentElement;
      if (!noeud.data.trim() || el.closest('script, style, noscript, template, svg, select, [aria-hidden="true"]')) continue;
      if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const plage = document.createRange();
      plage.selectNodeContents(noeud);
      const { left, top, right, bottom, width, height } = plage.getBoundingClientRect(),
        deja = vus.get(el);
      if (width < 1 || height < 1) continue;
      vus.set(el, deja
        ? { left: Math.min(left, deja.left), top: Math.min(top, deja.top), right: Math.max(right, deja.right), bottom: Math.max(bottom, deja.bottom) }
        : { left, top, right, bottom });
    }
    return vus;
  }
  /** De combien de pixels `boite` sort de `autour` : sur les côtés, et en hauteur au-delà de ce qu'une ligne serrée dépasse. */
  const depasse = (boite, autour, taille, { x = true, y = true } = {}) => {
    const cotes = x ? Math.max(boite.right - autour.right, autour.left - boite.left) : 0,
      hauteur = y ? Math.max(boite.bottom - autour.bottom, autour.top - boite.top) : 0;
    return Math.round(Math.max(cotes > 2 ? cotes : 0, hauteur > taille * 0.35 ? hauteur : 0));
  };

  /** Un texte que le bord d'un bloc coupe, en pixels ; 0 : entier, ou caché exprès. */
  function coupe(el, boite, taille) {
    let { position } = style(el),
      x = true,
      y = true;
    for (let a = el; !estLaPage(a); a = a.parentElement) {
      const s = style(a);
      if (a !== el) {
        if (position === 'fixed') return 0;
        if (position === 'absolute' && s.position === 'static' && s.transform === 'none') continue;
        ({ position } = s);
      }
      // « … » est un choix, un bloc qui défile aussi.
      if (s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none')) return 0;
      x &&= !/auto|scroll/.test(s.overflowX);
      y &&= !/auto|scroll/.test(s.overflowY);
      const cache = { x: x && /hidden|clip/.test(s.overflowX), y: y && /hidden|clip/.test(s.overflowY) };
      if (!cache.x && !cache.y) continue;
      const autour = a.getBoundingClientRect();
      if (autour.width <= 2 || autour.height <= 2 || !chevauche(autour, boite)) return 0;
      const px = depasse(boite, autour, taille, cache);
      if (px) return px;
    }
    return 0;
  }
  /** Un texte plus grand que la boîte dessinée autour de lui, en pixels. */
  function sort(el, boite, taille) {
    for (let a = el; !estLaPage(a); a = a.parentElement) {
      const s = style(a);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') return 0;
      if (s.display !== 'inline' && (peinte(s) || bordee(s))) return depasse(boite, a.getBoundingClientRect(), taille);
      if (/absolute|fixed/.test(s.position)) return 0;
    }
    return 0;
  }

  /** Ce qui ne va pas, dans l'ordre du fichier ; ce qui se répète n'est dit qu'une fois, avec son nombre. */
  function defauts() {
    const trouves = new Map();
    const noter = (genre, el, plus = {}, pareil = '') => {
      const quoi = el ? el.localName + (el.classList[0] ? `.${el.classList[0]}` : '') : '',
        cle = [genre, pareil || quoi || plus.valeur].join('|'),
        deja = trouves.get(cle);
      if (deja) deja.fois++;
      else if (trouves.size < 60) trouves.set(cle, { genre, quoi, ligne: el ? ligneDe(el) : 0, fois: 1, ...plus });
    };
    for (const { valeur, ligne } of erreurs) noter('script', null, { valeur, ligne }, valeur + ligne);
    for (const el of document.querySelectorAll('meta[http-equiv="refresh" i][content*="url" i]')) noter('bloque', el, { valeur: el.content }, 'refresh');
    for (const [valeur, ligne] of manquants) if (valeur) noter('bloque', null, { valeur, ligne });

    const largeur = innerWidth,
      hauteur = innerHeight,
      entiere = Math.max(racine.scrollHeight, document.body.scrollHeight);
    if (entiere > hauteur + 8 && [racine, document.body].some(el => /hidden|clip/.test(style(el).overflowY))) noter('fixe', null, { px: entiere - hauteur });
    if (racine.scrollWidth > largeur + 1) {
      const hors = el => el.getBoundingClientRect().right > largeur + 1;
      const retenu = el => {
        for (let a = el.parentElement; !estLaPage(a); a = a.parentElement) if (style(a).overflowX !== 'visible') return true;
        return false;
      };
      const larges = [...document.body.querySelectorAll('*')].filter(el => hors(el) && (estLaPage(el.parentElement) || !hors(el.parentElement)) && !retenu(el));
      for (const el of larges.slice(0, 3)) noter('deborde', el, { px: Math.round(el.getBoundingClientRect().right - largeur) });
      if (!larges.length) noter('deborde', null, { px: racine.scrollWidth - largeur });
    }

    for (const [el, boite] of textes()) {
      const s = style(el),
        taille = parseFloat(s.fontSize),
        mots = el.textContent.trim().replace(/\s+/g, ' '),
        texte = mots.length > 40 ? `${mots.slice(0, 40)}…` : mots;
      const px = coupe(el, boite, taille),
        dehors = px ? 0 : sort(el, boite, taille);
      if (px) noter('coupe', el, { texte, px });
      if (dehors) noter('sort', el, { texte, px: dehors });
      if (taille < 11 && !el.closest('sup, sub')) noter('petit', el, { texte, px: Math.round(taille) }, `${Math.round(taille)}`);
      if (el.matches(':disabled, :disabled *')) continue;
      const encre = couleur(s.webkitTextFillColor || s.color),
        fond = encre[3] > 0.1 ? fondDe(el) : null;
      if (!fond) continue;
      let opacite = encre[3];
      for (let a = el; a; a = a.parentElement) opacite *= Number(style(a).opacity);
      const vue = poser([...encre.slice(0, 3), opacite], fond),
        voulu = taille >= 24 || (taille >= 18.6 && Number(s.fontWeight) >= 700) ? 3 : 4.5,
        eu = contraste(vue, fond);
      if (eu >= voulu - 0.05 || poseSur(el, boite)) continue;
      const valeur = `${eu.toFixed(1)}:1 instead of ${voulu}:1, ${enHexa(vue)} on ${enHexa(fond)}`;
      noter('contraste', el, { texte, valeur }, valeur);
    }
    return { hauteur: Math.round(entiere), defauts: [...trouves.values()] };
  }

  /** Les animations menées à leur fin : une entrée en fondu se juge une fois entrée. Rend ce qu'elles ont changé. */
  function finir() {
    const bouges = new Map();
    for (const animation of document.getAnimations()) {
      const { effect } = animation;
      if (effect?.getComputedTiming().endTime === Infinity) continue;
      try {
        animation.finish();
      } catch {
        continue;
      }
      if (!effect?.target || effect.pseudoElement) continue;
      const siens = bouges.get(effect.target) ?? bouges.set(effect.target, new Set()).get(effect.target);
      for (const etape of effect.getKeyframes())
        for (const nom of Object.keys(etape)) if (!['offset', 'computedOffset', 'easing', 'composite'].includes(nom)) siens.add(nom);
    }
    return bouges;
  }

  /** L'image de l'écran : une copie de la page, dessinée par le navigateur lui-même dans un SVG, puis dans un canvas. */
  async function photo(bouges) {
    const [w, h] = [innerWidth, innerHeight],
      copie = racine.cloneNode(true),
      vrais = [racine, ...racine.querySelectorAll('*')],
      faux = [copie, ...copie.querySelectorAll('*')];
    for (const [rang, vrai] of vrais.entries()) {
      const sien = faux[rang];
      if (vrai instanceof HTMLCanvasElement) {
        const image = document.createElement('img');
        image.src = vrai.toDataURL();
        for (const { name, value } of vrai.attributes) image.setAttribute(name, value);
        image.style.cssText += `;width:${vrai.clientWidth}px;height:${vrai.clientHeight}px`;
        sien.replaceWith(image);
      } else if (vrai instanceof HTMLTextAreaElement) sien.textContent = vrai.value;
      else if (vrai instanceof HTMLInputElement) {
        sien.setAttribute('value', vrai.value);
        sien.toggleAttribute('checked', vrai.checked);
      }
      for (const nom of bouges.get(vrai) ?? []) sien.style[nom] = getComputedStyle(vrai)[nom];
    }
    for (const script of copie.querySelectorAll('script')) script.remove();
    const fige = document.createElement('style');
    fige.textContent = '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' + SANS_BARRE;
    copie.querySelector('head')?.append(fige);
    // Dans le SVG, la page n'est plus la racine : son fond ne s'étend plus à tout l'écran de lui-même.
    const s = getComputedStyle(racine),
      b = getComputedStyle(document.body),
      nue = c => c.backgroundImage === 'none' && couleur(c.backgroundColor)[3] === 0,
      sien = nue(s) ? b : s;
    for (const nom of ['Color', 'Image', 'Size', 'Position', 'Repeat', 'Origin', 'Clip']) copie.style[`background${nom}`] = sien[`background${nom}`];
    if (sien === b && copie.querySelector('body')) copie.querySelector('body').style.background = 'none';
    Object.assign(copie.style, { width: `${w}px`, minHeight: `${h}px`, height: `${Math.max(h, racine.getBoundingClientRect().height)}px` });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(copie)}</foreignObject></svg>`,
      image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const toile = Object.assign(document.createElement('canvas'), { width: w, height: h }),
      dessin = toile.getContext('2d');
    dessin.fillStyle = '#fff';
    dessin.fillRect(0, 0, w, h);
    dessin.drawImage(image, 0, 0);
    return toile.toDataURL('image/png');
  }

  // Où l'on en est, d'une version à la suivante : ce qui a défilé, et ce qui a été écrit ou coché à la main, jamais un mot de passe.
  // La page d'Axolithe le garde sans le lire.
  const defiles = new Map(),
    remplis = new Map();
  let touchee = false,
    aDire = 0;
  for (const nom of ['wheel', 'pointerdown', 'keydown', 'touchstart']) addEventListener(nom, () => (touchee = true), { capture: true, passive: true });
  const cheminDe = el => {
    const pas = [];
    for (let a = el; a && a !== racine; a = a.parentElement) {
      if (a.id) {
        pas.unshift(`#${CSS.escape(a.id)}`);
        break;
      }
      pas.unshift(`${a.localName}:nth-child(${[...(a.parentElement?.children ?? [a])].indexOf(a) + 1})`);
    }
    return pas.join('>') || ':root';
  };
  const coche = el => /^(checkbox|radio)$/.test(el.type);
  function direLaPlace() {
    aDire ||= setTimeout(() => {
      aDire = 0;
      const liste = garde => [...garde].slice(-40);
      dire({ quoi: 'place', place: JSON.stringify({ defiles: liste(defiles), remplis: liste(remplis) }) });
    }, 120);
  }
  addEventListener(
    'scroll',
    ({ target }) => {
      if (!touchee) return;
      const el = target === document ? racine : target;
      defiles.set(cheminDe(el), [el.scrollLeft, el.scrollTop]);
      direLaPlace();
    },
    { capture: true, passive: true },
  );
  for (const nom of ['input', 'change'])
    addEventListener(
      nom,
      ({ target: el, isTrusted }) => {
        if (!isTrusted || !el.matches?.('input, textarea, select') || /^(password|file|hidden)$/.test(el.type)) return;
        remplis.set(cheminDe(el), [el.type, coche(el) ? el.checked : el.value]);
        direLaPlace();
      },
      true,
    );
  function reprendre() {
    let lue = {};
    try {
      lue = JSON.parse(place);
    } catch {
      return;
    }
    const la = chemin => {
      try {
        return document.querySelector(chemin);
      } catch {
        return null;
      }
    };
    for (const [chemin, [type, valeur]] of lue.remplis ?? []) {
      const el = la(chemin);
      if (el?.type !== type) continue;
      remplis.set(chemin, [type, valeur]);
      if (el[coche(el) ? 'checked' : 'value'] === valeur) continue;
      el[coche(el) ? 'checked' : 'value'] = valeur;
      for (const nom of ['input', 'change']) el.dispatchEvent(new Event(nom, { bubbles: true }));
    }
    const defiler = () => {
      if (!touchee) for (const [chemin, [left, top]] of lue.defiles ?? []) la(chemin)?.scrollTo({ left, top, behavior: 'instant' });
    };
    defiler();
    // (Ce que ses scripts posent encore après.)
    setTimeout(defiler, 80);
    for (const [chemin, ou] of lue.defiles ?? []) defiles.set(chemin, ou);
  }
  if (place) addEventListener('load', reprendre);

  const attendre = ms => new Promise(ok => setTimeout(ok, ms)),
    deuxImages = () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)));
  async function dessiner(demande) {
    if (document.readyState !== 'complete') await new Promise(ok => addEventListener('load', ok, { once: true }));
    await Promise.race([document.fonts.ready, attendre(2000)]);
    // Le temps que ses scripts posent ce qu'ils posent (une page cachée ne dessine pas : jamais plus).
    await Promise.race([deuxImages(), attendre(300)]);
    // Dans une page cachée, le navigateur lui donne un écran de 0 sur 0 : rien ne s'y mesure.
    if (document.hidden || !innerWidth || !innerHeight) return dire({ quoi: 'dessin', demande, releve: null, image: '', erreur: 'hidden' });
    // Un `alert` à l'ouverture ne cache pas la page qu'on regarde.
    for (const hote of fenetres) hote.remove();
    scrollTo(0, 0);
    const bouges = finir(),
      releve = defauts();
    let image = '',
      erreur = '';
    try {
      image = await Promise.race([photo(bouges), attendre(4000).then(() => Promise.reject(new Error('too slow to draw')))]);
    } catch (raison) {
      erreur = String(raison);
    }
    dire({ quoi: 'dessin', demande, releve, image, erreur });
  }

  addEventListener('message', evenement => {
    const { source, data } = evenement;
    if (source !== page || data?.axolithe !== 'apercu') return;
    evenement.stopImmediatePropagation();
    if (data.quoi === 'vie') dire({ quoi: 'vie' });
    if (data.quoi === 'dessine')
      dessiner(data.demande).catch(raison => dire({ quoi: 'dessin', demande: data.demande, releve: null, image: '', erreur: String(raison) }));
  });
})();

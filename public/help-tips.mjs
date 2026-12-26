/**
 * The one tooltip of the page (0.5.120). The help of a « ? » (`data-help`) and the name of a
 * control (`data-tip`, and every `title`, turned into one so that the browser shows none of its
 * own, a second late and in another style) in one bubble, one style, one delay: under the pointer
 * after 150 ms (16/11: half of what it was), at once on the keyboard's focus. The bubble is fixed to
 * the window, so a scrolling area never cuts it; it goes into an open dialog when the control is in
 * one (a dialog lies above the page). Every bubble is centred on its control, 8 px above it, under
 * it when there is no room above, and stays inside the window. (0.6.155) `data-tip-side="left"`: at its
 * left, at its height, when there is room there (a choice of a menu: above it, it hid what is above).
 * (0.6.189) `data-tip-side="right"` too, and a choice of a list of glass beside the list itself; into an
 * open popover too (a list, a small window), which lies above the page as a dialog.
 * (23/12) Never astride the edge of a rounded panel nor stuck to it: whole inside it, or 12 px clear of it; and rounded
 * as the place it speaks from (`.conversation`, style/valeurs.css).
 */
/**
 * (0.6.474, studio.mjs; 0.6.920, shared) A text cut at its end (`cut`, `element` itself or what it holds) is whole in the
 * bubble of `element` as the pointer comes on it, and only then: a bubble saying again what is seen said nothing. Read
 * as the pointer comes (this runs before the bubble looks): measured once drawn, it kept a bubble or lacked one as the
 * window changed width.
 */
export function wholeWhenCut(element, cut = element, entier = null) {
  element.addEventListener?.('pointerover', () => {
    if (cut.scrollWidth > cut.clientWidth + 1) element.dataset.tip = entier ?? cut.textContent;
    else delete element.dataset.tip;
  });
}

export function setupHelpTips(root, { id = 'help-bubble', host = root, delay = 150 } = {}) {
  const page = root.ownerDocument ?? root,
    view = page.defaultView ?? globalThis;
  const bubble = page.createElement('div');
  bubble.className = 'help-bubble';
  bubble.setAttribute('role', 'tooltip');
  bubble.id = id;
  bubble.hidden = true;
  host.append(bubble);
  let current = null,
    timer = 0;

  /** A title becomes a tip of ours; an icon alone it named keeps that name for screen readers. */
  function adopt(element) {
    if (!element?.hasAttribute?.('title')) return;
    const text = element.getAttribute('title');
    element.removeAttribute('title');
    if (!text) return;
    element.dataset.tip = text;
    if (!element.hasAttribute('aria-label') && !element.hasAttribute('aria-labelledby') && !element.textContent?.trim())
      element.setAttribute('aria-label', text);
  }
  const adoptAll = element => {
    adopt(element);
    for (const inner of element.querySelectorAll?.('[title]') ?? []) adopt(inner);
  };
  adoptAll(root);
  if (typeof view.MutationObserver === 'function')
    new view.MutationObserver(records => {
      for (const record of records)
        if (record.type === 'attributes') {
          const titled = record.target.hasAttribute?.('title');
          adopt(record.target);
          // (0.6.200) The bubble shown says the new title of its control at once (« Générer » during a
          // creation: its step and its time, which change every second); with nothing to say, it goes.
          if (!titled || record.target !== current) continue;
          if (textOf(current)) show(current);
          else hide();
        } else for (const added of record.addedNodes) if (added.nodeType === 1) adoptAll(added);
    }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });

  /** What the bubble says for `target`: its help, or its name where it does not show it itself. */
  function textOf(target) {
    // Son panneau est ouvert : il dit tout.
    if (target.getAttribute?.('aria-haspopup') && target.getAttribute('aria-expanded') === 'true') return '';
    if (target.dataset.help) return target.dataset.help;
    const dit = target.dataset.tip || '';
    return dit && dejaEcrit(target, dit) ? '' : dit;
  }
  /** Ce mot est écrit sur l'élément, en entier : la bulle ne ferait que le redire. */
  function dejaEcrit(target, dit) {
    if (target.innerText?.trim() !== dit) return false;
    return ![target, ...target.querySelectorAll('*')].some(un => un.scrollWidth > un.clientWidth + 1 && view.getComputedStyle(un).overflowX !== 'visible');
  }
  /**
   * What holds `target` above the page: an open dialog, or (0.6.189) a list or a small window shown as
   * a popover. The bubble goes into it: left in the page, it was drawn under it. (0.6.463) Or what is on
   * the whole screen (the preview of the Bobine): the page under it is not drawn at all, nor the bubble.
   */
  function above(target) {
    let held;
    try {
      held = target.closest?.('dialog[open], :popover-open') ?? null;
    } catch {
      // A browser that knows no popover: a dialog is all that lies above the page.
      held = target.closest?.('dialog[open]') ?? null;
    }
    const whole = target.ownerDocument?.fullscreenElement;
    return held ?? (whole?.contains?.(target) ? whole : null);
  }
  /** Le panneau aux coins arrondis d'où `target` parle : un panneau, une liste, le petit chat ; null s'il est carré. */
  function rounded(target) {
    const panel = target.closest?.('.panneau, .glass-menu, #chat-panel');
    return panel && parseFloat(view.getComputedStyle?.(panel).borderTopLeftRadius) > 2 ? panel : null;
  }
  function place(target) {
    const set = (x, y) => {
      bubble.style.left = x + 'px';
      bubble.style.top = y + 'px';
    };
    // Measured where nothing narrows it: left where it last stood, near an edge, it wrapped into a
    // tall column, and was then placed far from its control.
    set(0, 0);
    const box = target.getBoundingClientRect(),
      size = bubble.getBoundingClientRect(),
      margin = 8,
      width = view.innerWidth ?? 1280,
      height = view.innerHeight ?? 800;
    let top = box.top - size.height - 8,
      left = box.left + box.width / 2 - size.width / 2;
    if (top < margin) top = box.bottom + 8;
    // Beside it, at its height, on the side `data-tip-side` says, when there is room there. (0.6.189) A
    // choice of one of our lists is measured on the list, 8 px from it, and takes the other side when
    // its own has no room: over the list, its bubble lay under it (a list is above the page).
    const side = target.dataset.tipSide,
      panel = rounded(target)?.getBoundingClientRect();
    // Un panneau arrondi : la bulle ne chevauche pas son bord ni ne le frôle. Elle reste dedans tout entière, ou passe
    // franchement dehors, à l'écart qu'un panneau garde de son bouton (sous la commande s'il n'y a pas la place).
    if (panel && !side) {
      const air = 12,
        out = panel.top - air - size.height;
      if (top < box.top) {
        if (top < panel.top && top + size.height > panel.top - air) top = out >= margin ? out : box.bottom + air;
      } else if (top + size.height > panel.bottom && top < panel.bottom + air) top = panel.bottom + air;
      if (top >= panel.top && top + size.height <= panel.bottom && size.width + 16 <= panel.right - panel.left)
        left = Math.max(panel.left + 8, Math.min(left, panel.right - 8 - size.width));
    }
    // (0.6.820) `data-tip-side="under"`: under it when there is room (a take of the track of the Bobine: chosen, its
    // small bar stands just above it, and the bubble lay on that bar).
    if (side === 'under' && box.bottom + 8 + size.height <= height - margin) top = box.bottom + 8;
    if (side === 'left' || side === 'right') {
      const list = target.closest?.('.glass-menu'),
        edge = list ? list.getBoundingClientRect() : box,
        at = { left: edge.left - size.width - 8, right: edge.right + 8 },
        fits = { left: at.left >= margin, right: at.right + size.width <= width - margin },
        other = side === 'left' ? 'right' : 'left',
        chosen = fits[side] ? side : list && fits[other] ? other : '';
      if (chosen) {
        left = at[chosen];
        top = box.top + box.height / 2 - size.height / 2;
      }
    }
    left = Math.round(Math.max(margin, Math.min(left, width - size.width - margin)));
    top = Math.round(Math.max(margin, Math.min(top, height - size.height - margin)));
    set(left, top);
    // In a window of glass (the settings), « fixed » is counted from that window, not from the
    // screen: the bubble landed far from its control. Where it really is says by how much.
    const real = bubble.getBoundingClientRect();
    if (Math.abs(real.left - left) > 0.5 || Math.abs(real.top - top) > 0.5)
      set(left - (real.left - left), top - (real.top - top));
  }
  function show(target) {
    clearTimeout(timer);
    const text = textOf(target);
    if (!text || !target.isConnected) return hide();
    const layer = above(target) ?? host;
    if (bubble.parentNode !== layer) layer.append(bubble);
    if (current !== target) current?.removeAttribute?.('aria-describedby');
    current = target;
    // (0.6.454) `data-tip-lines`: a bubble of several lines, each with its look (« plain », « mono », « warn »): the
    // ring of the context says its share, its tokens in mono, its warning in amber.
    const looks = target.dataset.tipLines?.split(' ');
    if (looks)
      bubble.replaceChildren(
        ...text.split('\n').map((words, at) => {
          const line = page.createElement('span');
          line.className = 'help-line is-' + (looks[at] || 'plain');
          line.textContent = words;
          return line;
        }),
      );
    else bubble.textContent = text;
    bubble.dataset.kind = target.dataset.help ? 'help' : 'tip';
    bubble.classList?.toggle('conversation', Boolean(target.closest?.('.conversation')));
    bubble.hidden = false;
    place(target);
    // Un panneau qui arrive bouge encore (panneau.css) : la bulle se repose quand il est en place.
    const arriving = target.closest?.('.panneau')?.getAnimations?.() ?? [];
    if (arriving.length)
      void Promise.allSettled(arriving.map(animation => animation.finished)).then(() => current === target && !bubble.hidden && place(target));
    // A description for screen readers, unless it is the name they read already.
    if (target.dataset.help || text !== target.getAttribute('aria-label')) target.setAttribute('aria-describedby', id);
  }
  function hide() {
    clearTimeout(timer);
    current?.removeAttribute?.('aria-describedby');
    current = null;
    bubble.hidden = true;
    // (0.6.189) Back in the page: a list replaces its choices as it closes, and took the bubble with them.
    if (bubble.parentNode !== host) host.append(bubble);
  }
  /** (0.6.742) Whether the bubble is on the screen now: shown, in the page, drawn, inside the window. */
  function seenNow() {
    if (bubble.hidden || !bubble.isConnected) return false;
    if (typeof bubble.checkVisibility === 'function' && !bubble.checkVisibility({ visibilityProperty: true }))
      return false;
    const box = bubble.getBoundingClientRect?.();
    if (!box || ![box.left, box.top, box.width, box.height].every(Number.isFinite)) return true;
    const width = view.innerWidth ?? 1280,
      height = view.innerHeight ?? 800;
    return (
      box.width > 0 &&
      box.height > 0 &&
      box.left + box.width > 0 &&
      box.top + box.height > 0 &&
      box.left < width &&
      box.top < height
    );
  }
  const targetOf = node => node?.closest?.('[data-help], [data-tip]') ?? null;
  root.addEventListener('pointerover', event => {
    const target = targetOf(event.target);
    if (!target || target === current) return;
    clearTimeout(timer);
    timer = setTimeout(() => show(target), delay);
  });
  root.addEventListener('pointerout', event => {
    const target = targetOf(event.target);
    if (target?.contains?.(event.relatedTarget)) return;
    clearTimeout(timer);
    if (current && !current.contains(event.relatedTarget)) hide();
  });
  // (22/12) Un champ où l'on écrit prend le contour du clavier même d'un clic : sa bulle ne vient alors que par Tab, ou
  // sous le pointeur. Ouverte seule, elle couvrait le portrait du personnage que l'on nomme.
  let tab = -Infinity;
  root.addEventListener('keydown', event => event.key === 'Tab' && (tab = event.timeStamp ?? 0), true);
  root.addEventListener('focusin', event => {
    const target = targetOf(event.target);
    if (['input', 'textarea'].includes(event.target?.localName) && !((event.timeStamp ?? 0) - tab < 400)) return;
    // At once when the keyboard brings the focus (a click focuses too: the pointer's delay then).
    if (target && (event.target.matches?.(':focus-visible') ?? true)) show(target);
  });
  root.addEventListener('focusout', () => hide());
  root.addEventListener('pointerdown', () => hide(), true);
  // Un plan de la bobine (`data-tip-side="under"`) reste sous la main qui le choisit ou le tire : sa bulle revient quand elle s'arrête.
  const revenir = event => {
    const target = targetOf(event.target);
    if (target?.dataset.tipSide !== 'under') return;
    hide();
    timer = setTimeout(() => show(target), delay);
  };
  root.addEventListener('pointerup', revenir);
  root.addEventListener('pointermove', event => event.buttons && revenir(event));
  // The text may change while it is shown (a download in progress); a scroll moves its anchor.
  root.addEventListener('scroll', hide, true);
  page.addEventListener?.(
    'keydown',
    event => {
      if (event.key !== 'Escape' || !current) return;
      // (0.6.742, relecture) Taken only when the bubble is seen: one left in a list closed meanwhile, or taken off the
      // page with its choices, is let go, and Échap does what it does (the small window of the conversation folds
      // back at the first one). Decision of the project, 06/12.
      const seen = seenNow();
      hide();
      if (!seen) return;
      // (0.6.911) In a window that is not modal (the window of a take, opened under the bar), Échap is the window's, as
      // when it was a modal one, which the browser closed whatever the bubble: the bubble goes with it.
      // Les Paramètres, non modaux eux aussi, sont un lieu : la bulle y prend sa touche, puis la sous-page la suivante.
      const fenetre = event.target?.closest?.('dialog:not(:modal)');
      if (fenetre && fenetre.id !== 'settings') return;
      // (0.6.547, D5) Taken by the bubble: what listens after it and waits for a free Échap (the settings) lets this
      // one go.
      event.preventDefault();
    },
    true,
  );
  return {
    hide,
    /** (0.6.253) Shows the bubble of `target` at once: « Générer » greyed and pressed says why. */
    show: target => {
      adopt(target);
      show(target);
    },
    /** Shows again the help of an element whose text has just changed, if it is the one shown. */
    refresh(target) {
      if (target === current && textOf(target)) show(target);
    },
  };
}

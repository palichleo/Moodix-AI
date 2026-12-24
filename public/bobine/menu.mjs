/** Le menu des bobines du projet : en ouvrir une, une neuve, renommer, supprimer. `b` : la bobine (montage.mjs). */
import { MONTAGE_LIMITS } from '../montage-model.mjs';
import { completeStrip, filmStrip, posterOf } from '../reel-pictures.mjs';
import { missingThumbnail } from '../thumbnails.mjs';

export function setupMenu(b) {
  /** « 00:27 »: the length of a bobine in its menu. */
  const lengthWords = seconds => {
    const whole = Math.max(0, Math.round(Number(seconds) || 0));
    return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
  };
  /**
   * The menu of the bobines of the project: over the bobine, at its left, never over its timeline; 372 px, a line of 44 px
   * for each (a strip of four of its pictures, its name, its length), the one open lit; under the pointer or the
   * keyboard a pencil and a bin in the place of its length. The pencil puts its name in a field, in its line; the bin
   * asks in its line, « Garder · Supprimer ». « Nouvelle bobine » is held at its foot; a long list scrolls over it.
   */
  let sideMenu = null;
  function openMenu(anchor) {
    const box = b.node('div', 'neuf panneau bobine-menu'),
      rows = b.node('div', 'bobine-menu-list'),
      foot = b.node('div', 'bobine-menu-foot'),
      add = b.node('button', 'bobine-menu-new'),
      mark = b.node('span', 'bobine-menu-new-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Bobines du projet');
    add.type = 'button';
    mark.setAttribute('aria-hidden', 'true');
    mark.append(b.icon('plus'));
    add.append(mark, b.node('span', '', 'Nouvelle bobine'));
    add.onclick = () => {
      closeMenu();
      void b.switchTo('new');
    };
    foot.append(add);
    box.append(rows, foot);
    sideMenu = { box, rows, anchor, editing: null, asking: null };
    box.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (!sideMenu.editing && !sideMenu.asking) return closeMenu({ refocus: true });
      sideMenu.editing = sideMenu.asking = null;
      paintMenu();
    };
    const document = b.page?.document;
    document?.body?.append(box);
    try {
      box.setAttribute('popover', 'manual');
      box.showPopover?.();
    } catch {
      // (Without « popover »: over the page by its z-index, studio/bobine.css.)
    }
    b.side();
    placeMenu();
    void b.relister();
    document?.addEventListener?.('pointerdown', besideMenu, true);
    b.page?.addEventListener?.('resize', placeMenu);
    (rows.querySelector?.('.is-open > .bobine-menu-pick') ?? rows.querySelector?.('.bobine-menu-pick'))?.focus?.();
  }
  /**
   * Over the bobine, its foot 7 px above it, 8 px from its left edge; never over it, nor over the bar of the top: shorter
   * then, its list scrolling. Held by its foot: a line more or less (a bobine deleted, the list read) moves its top only.
   */
  function placeMenu() {
    if (!sideMenu) return;
    const block = b.live.timeline?.getBoundingClientRect?.();
    if (!block) return;
    const { box } = sideMenu,
      document = b.page?.document,
      above = block.top - 7,
      floor = (document?.getElementById?.('top')?.getBoundingClientRect?.()?.bottom ?? 0) + 8,
      high = document?.documentElement?.clientHeight || b.page?.innerHeight || 0;
    box.style.left = Math.round(block.left + 8) + 'px';
    box.style.maxHeight = Math.max(120, Math.round(above - floor)) + 'px';
    box.style.bottom = Math.round(high - above) + 'px';
  }
  function besideMenu(event) {
    if (!sideMenu) return;
    const target = event.target;
    if (sideMenu.box.contains(target) || sideMenu.anchor.contains?.(target) || b.live.side?.band.contains?.(target)) return;
    if (target?.closest?.('.help-bubble')) return;
    closeMenu();
  }
  function closeMenu({ refocus = false } = {}) {
    if (!sideMenu) return;
    const { box } = sideMenu;
    sideMenu = null;
    try {
      if (box.matches?.(':popover-open')) box.hidePopover();
    } catch {
      // (Out of the top layer already.)
    }
    box.remove();
    b.page?.document?.removeEventListener?.('pointerdown', besideMenu, true);
    b.page?.removeEventListener?.('resize', placeMenu);
    b.side();
    if (refocus) b.live.side?.band.focus?.();
  }
  /** The bobines of the menu: the one open first (as it is now), then those of the project as they were read. */
  function menuItems() {
    return [
      {
        id: b.montage.id,
        name: b.montage.name,
        seconds: b.total(),
        pictures: b.montage.plans.map(plan => plan.source).filter(Boolean),
        open: true,
      },
      ...b.list.filter(item => item.id !== b.montage.id),
    ];
  }
  function paintMenu() {
    if (!sideMenu || !b.montage) return;
    const { rows } = sideMenu,
      focused = b.page?.document?.activeElement?.closest?.('.bobine-menu-row')?.dataset.id ?? null;
    sideMenu.field = null;
    rows.replaceChildren(...menuItems().map(menuRow));
    if (sideMenu.field) return void sideMenu.field.focus?.();
    if (!focused) return;
    const row = [...(rows.querySelectorAll?.('.bobine-menu-row') ?? [])].find(item => item.dataset.id === focused);
    (row?.querySelector('.bobine-ask-no') ?? row?.querySelector('.bobine-menu-pick'))?.focus?.();
  }
  /** A line of the menu: its strip, its name, its length; its pencil and its bin; or its question, or its field. */
  function menuRow(item) {
    const row = b.node('div', 'bobine-menu-row' + (item.open ? ' is-open' : ''));
    row.dataset.id = item.id;
    const records = (item.pictures ?? []).map(b.recordOf).filter(record => record?.outputs?.[record.outputIndex ?? 0]);
    const pictures = records.map(posterOf).filter(Boolean);
    const strip = filmStrip(b.node, 'bobine-menu-strip', pictures);
    if (pictures.length < records.length) {
      void completeStrip(records, (record, index) => missingThumbnail(b.api, record, index))
        .then(urls => strip.replaceWith(filmStrip(b.node, 'bobine-menu-strip', urls)))
        .catch(() => {});
    }
    if (sideMenu.asking === item.id) {
      row.classList.add('is-asking');
      const keep = b.button('bobine-ask-no', 'Garder', () => {
          sideMenu.asking = null;
          paintMenu();
        }),
        go = b.button('bobine-ask-go', 'Supprimer', () => {
          if (item.open) {
            closeMenu();
            b.removeOpen();
          } else {
            // (Asked once: refused, it is back in the menu as it was, its question gone.)
            sideMenu.asking = null;
            void b.discard(item.id);
          }
        });
      row.append(b.node('span', 'bobine-ask', `Supprimer « ${item.name} » ?`), keep, go);
      return row;
    }
    if (sideMenu.editing === item.id) {
      const field = b.node('input', 'bobine-name');
      Object.assign(field, { type: 'text', value: item.name, maxLength: MONTAGE_LIMITS.name });
      field.setAttribute('aria-label', 'Nom de la bobine');
      let done = false;
      const finish = keepIt => {
        if (done) return;
        done = true;
        sideMenu && (sideMenu.editing = sideMenu.field = null);
        const wanted = field.value.trim();
        if (keepIt && wanted && wanted !== item.name) void b.rename(item, wanted);
        else paintMenu();
      };
      field.onkeydown = event => {
        if (event.key === 'Enter') finish(true);
        if (event.key === 'Escape') {
          event.preventDefault?.();
          event.stopPropagation?.();
          finish(false);
        }
      };
      field.onblur = () => finish(true);
      row.classList.add('is-editing');
      row.append(strip, field);
      sideMenu.field = field;
      return row;
    }
    // (0.6.352) One the server lists as unreadable opens nothing: pressed, it is asked whether it goes.
    const pick = b.button('bobine-menu-pick', '', () => {
      if (item.unreadable) {
        sideMenu.asking = item.id;
        return paintMenu();
      }
      closeMenu();
      if (!item.open) void b.switchTo(item.id);
    });
    pick.append(strip, b.node('span', 'bobine-menu-name', item.name), b.node('span', 'bobine-menu-length', item.unreadable ? '' : lengthWords(item.seconds)));
    if (item.open) pick.setAttribute('aria-current', 'true');
    const tools = b.node('span', 'bobine-menu-tools');
    if (!item.unreadable)
      tools.append(
        b.button('bobine-menu-tool', '', () => {
          sideMenu.editing = item.id;
          paintMenu();
        }, 'edit', 'Renommer'),
      );
    tools.append(
      b.button('bobine-menu-tool', '', () => {
        sideMenu.asking = item.id;
        paintMenu();
      }, 'trash', 'Supprimer'),
    );
    row.append(pick, tools);
    return row;
  }
  return { openMenu, closeMenu, placeMenu, paintMenu, menuOuvert: () => sideMenu !== null, nomEnMain: () => Boolean(sideMenu?.editing) };
}

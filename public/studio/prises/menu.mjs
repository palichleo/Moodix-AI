/**
 * Le menu d’une prise, et sa fiche dans la Distribution.
 */
import { closePopup, openPopup } from '../../glass-menu.mjs';
import { layoutCaption } from '../../layout-boxes.mjs';
import { ACTION_TIPS } from '../../output-actions.mjs';
import { menuDUnePrise } from '../../prises/menu.mjs';
import { remakeHeld } from '../../take-remake.mjs';
import { mediaOf } from '../valeurs.mjs';

export function menuDesPrises(studio) {
  const {
    etat, node, notice, castInWindow, load, where, refresh, project, distribution, actionsOf, remove, takeAction,
    takeActions, empeche, montage, pageHeld, button,
  } = studio;
  /**
   * (0.6.600) The menu of a take of the Prises (a right click, the menu key, a long press): every action of the Sortie
   * of before (Prolonger, Changer d'angle, Animer, Modifier, En objet 3D, Ouvrir, Supprimer), one of our lists of glass
   * against its tile. (0.6.920, son retour du 14/12) « Supprimer » puts it in the bin at once (Paramètres › Application ›
   * Corbeille, 30 days): it asked first, one confirmation too many. Échap or a press beside it closes it.
   */
  let takePopup = null;
  /**
   * (0.6.897) The sheet of the character or of the place an image is (one made of it, of `kind`, when it is none yet),
   * drawn in the panel of the window of that image (`hooks.host`): the takes and the Distribution of its project read
   * first. Resolves with the member, null when it could not be.
   */
  async function castSheet(record, kind, hooks) {
    try {
      if (!etat.info) await load();
      if (etat.runsStale || etat.runsFor !== where()) await refresh();
    } catch {
      // Its takes unread, the gesture is made all the same.
    }
    if (project()) distribution.projectChanged();
    if (distribution.members() === null) await distribution.load();
    const known = Boolean(distribution.memberOfTake(record)),
      member = await distribution.fromTake(record, kind);
    if (!member) return null;
    // (A new one: its name chosen, ready to be typed.)
    distribution.openSheet(member.id, { ...hooks, focus: known ? '' : 'name' });
    return member;
  }
  /** (0.6.897) Whose image a take is: { kind, name, role } (its reference, its sheet, another of its images), or null. */
  function castMark(record) {
    const found = distribution.memberOfTake(record);
    return found ? { kind: found.member.kind, name: found.member.name, role: found.role } : null;
  }
  /**
   * The menu of a take of the Prises (a right click, the menu key, a long press): « En faire un personnage » and « En
   * faire un lieu » of an image, the actions of the Studio, « Ouvrir », « Supprimer ». (0.6.928, Léo le 14/12 : « il
   * faut que ce soit homogène ») The same menu from the Archives (app.js): `act(run)` runs an action of the Studio where
   * it belongs (the Studio of the conversation of the take, brought on screen first); `gone(record)` is told once
   * « Supprimer » took it away; `lay()`: « Mettre dans la bobine ».
   */
  function takeMenu(record, anchor, focus = anchor, { act = run => run(), gone = () => {}, lay = () => act(() => void montage.lay(record)) } = {}) {
    const output = record.outputs?.[record.outputIndex ?? 0] ?? {},
      take = output.take,
      projet = montage.projetDe(record),
      prompt = layoutCaption(String(record.prompt ?? '')).trim(),
      entries = [];
    // (0.6.690, maquette « Distribution », D4) Une image : un personnage ou un lieu du projet.
    if (mediaOf(record) === 'image')
      for (const [kind, label] of [
        ['character', 'Personnage'],
        ['place', 'Lieu'],
      ])
        entries.push({
          id: kind,
          label,
          className: 'studio-take-cast',
          title: 'Dans la distribution du projet : son nom, écrit dans le texte d’une prise à créer, y joint cette image',
          run: () => castInWindow(record, record.outputIndex ?? 0, kind),
        });
    // (0.6.841) Its tile is no button any more: the focus goes back to the button of its picture (`focus`).
    const actions = actionsOf(record).map(entry =>
      entry.id === 'delete'
        ? { ...entry, run: () => void remove(record).then(went => went && gone(record)) }
        : entry.id === 'details'
          ? entry
          : { ...entry, run: () => act(() => takeAction(record, entry.id)) },
    );
    entries.push(...actions);
    for (const [id, label] of [['upscale', 'Upscale'], ...(mediaOf(record) === 'video' ? [['interpolate', 'Interpoler']] : [])]) {
      if (!['image', 'video'].includes(mediaOf(record))) break;
      const sans = takeActions.why(id, mediaOf(record)),
        why = empeche(id) || sans;
      entries.push({ id, label, title: why || ACTION_TIPS[id], off: Boolean(why), run: () => act(() => takeAction(record, id)) });
    }
    if (mediaOf(record) !== 'object')
      entries.push({ id: 'reel', label: 'Mettre dans la bobine', title: 'Au bout de la bobine ouverte', run: () => lay() });
    if (mediaOf(record) !== 'object') {
      const why = remakeHeld(record) || (record.conversationId ? pageHeld() : 'Cette prise n’est dans aucune conversation.');
      entries.push({
        id: 'remake',
        label: 'Refaire',
        title: why || 'La même demande, une autre version',
        off: Boolean(why),
        run: () => act(() => void studio.sendOne({ wanted: { remake: record, args: {}, edits: {}, styles: [] } })),
      });
    }
    if (prompt)
      entries.push({
        id: 'copy',
        label: 'Copier le prompt',
        title: '',
        run: () => void navigator.clipboard?.writeText(prompt).then(() => notice('Prompt copié.'), () => {}),
      });
    if (output.originalUrl) entries.push({ id: 'download', label: 'Télécharger', title: '', run: () => saveFile(output) });
    // (Maquette, « menu d'une prise ») Toujours le même ordre : la voir, la changer, la distribution, la garder.
    const lines = [];
    for (const group of [
      ['details', 'reel'],
      ['extend', 'edit', 'refilm', 'reangle', 'upscale', 'interpolate', 'animate', 'object'],
      ['character', 'place'],
      ['remake', 'copy', 'download', 'delete'],
    ]) {
      const shown = group.flatMap(id => entries.filter(entry => entry.id === id));
      if (shown.length) lines.push(...(lines.length ? [null] : []), ...shown);
    }
    glassMenu(anchor, focus, 'Actions · ' + (Number.isInteger(take) ? 'Prise ' + take : 'Création') + (projet ? ' (' + projet + ')' : ''), lines);
  }
  /** Le fichier d'une prise, enregistré par la page sous son nom. */
  function saveFile({ originalUrl, source }) {
    const link = globalThis.document.createElement('a');
    link.href = originalUrl;
    link.download = source?.filename ?? '';
    link.click();
  }
  /**
   * (0.6.920, son retour du 14/12) The menu of a character or of a place without an image in the project (its tile in the
   * Prises, a right click): its sheet, and « Supprimer », which takes it out of the Distribution of the project.
   */
  function castMenu(member, anchor) {
    glassMenu(anchor, anchor, 'Actions · ' + member.name, [
      { label: 'Ouvrir sa fiche', title: 'Son nom, ce qu’Axolithe ajoute, ses images', run: () => distribution.openSheet(member.id, { anchor }) },
      { label: 'Supprimer', title: 'Le retirer de la distribution du projet', danger: true, run: () => distribution.remove(member) },
    ]);
  }
  /**
   * One of our lists of glass against `anchor`: its entries ({ label, title, off, danger, className, run }), each closing
   * it as it runs; the arrows go through them, Échap or a press beside it closes it, the focus back on `focus`.
   */
  function glassMenu(anchor, focus, label, entries) {
    closeTakeMenu();
    // Les Archives sont refaites : leur menu est celui de l’interface neuve.
    if (anchor?.closest?.('.neuf')) return void menuDUnePrise(anchor, entries, { nom: label, retour: focus, classe: 'studio-take-menu' });
    const menu = node('div', 'glass-menu studio-take-menu');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', label);
    const back = () => {
      closeTakeMenu();
      focus?.focus?.({ preventScroll: true });
    };
    const items = entries.filter(Boolean).map(action => {
      const itemClass =
        'glass-menu-item' + (action.className ? ' ' + action.className : '') + (action.off ? ' is-off' : '') + (action.danger ? ' is-danger' : '');
      const entry = button(itemClass, action.label, () => {
        if (action.off) return;
        closeTakeMenu();
        action.run();
      });
      entry.setAttribute('role', 'menuitem');
      entry.dataset.tip = action.title;
      entry.dataset.tipSide = 'left';
      if (action.off) entry.setAttribute('aria-disabled', 'true');
      return entry;
    });
    menu.replaceChildren(...items);
    menu.onkeydown = event => {
      const at = items.indexOf(document.activeElement);
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation?.();
        back();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus?.();
      } else if (event.key === 'Tab') closeTakeMenu();
    };
    (anchor?.closest?.('.studio-block, section') ?? globalThis.document?.body)?.append?.(menu);
    takePopup = menu;
    openPopup(menu, anchor, { align: 'start' });
    items.find(item => !item.classList.contains('is-off'))?.focus?.();
  }
  function closeTakeMenu() {
    if (!takePopup) return;
    closePopup(takePopup);
    takePopup.remove?.();
    takePopup = null;
  }
  document.addEventListener?.(
    'pointerdown',
    event => {
      if (takePopup && !takePopup.contains?.(event.target)) closeTakeMenu();
    },
    true,
  );
  return { castSheet, castMark, takeMenu, castMenu, glassMenu };
}

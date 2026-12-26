/**
 * La barre de la fenêtre commande la fenêtre : son vide la déplace (un double-clic l'agrandit ou la rend), Réduire,
 * Agrandir ou Restaurer, Fermer.
 *
 * Seulement dans la fenêtre d'Axolithe (`html[data-fenetre]`, posé par rust/crates/axolithe-app/src/fenetre/cadre.js) :
 * la page y monte jusqu'en haut de la fenêtre et a cinq droits sur elle, et rien d'autre (mod.rs, droits_de_la_page).
 * Les trois boutons sont ceux de la barre du démarrage (dist/bar.html), au même dessin et à la même place : au relais,
 * rien ne change.
 */
import { donner } from '../ancien-nom.mjs';

/** Son vide : ni un bouton, ni les onglets, ni ce qui est ouvert. */
const dansLeVide = cible => !cible?.closest?.('button, a, input, textarea, select, [role="tab"], [data-no-drag], [popover]');
/** Ce qu'un appui dans la barre fait de la fenêtre : rien hors de son vide, agrandir au second clic, sinon la déplacer. */
export function dragFor(event) {
  if (event.button !== 0 || !dansLeVide(event.target)) return null;
  return event.detail === 2 ? 'agrandir' : 'deplacer';
}
/** Tirée d'autant de pixels, la barre n'est plus cliquée. */
const TIREE = 4;
/** « Fermer » accepté : la fenêtre redemande aussitôt à la page, qui ne repose pas la question. */
const ACCEPTEE = 5000;

/**
 * Les boutons branchés sur la fenêtre. Rien dans un navigateur : ils y restent cachés. Rend la fenêtre commandée, ou
 * null (le contrôle d'interface : un navigateur qui se dit la fenêtre).
 *
 * `clic` : `{attendu(), faire()}`, ce que fait un simple clic dans son vide quand il est attendu (fermer une prise
 * ouverte) ; la fenêtre ne part alors qu'une fois la barre tirée. `avantDeFermer()` : faux, « Fermer » ne la ferme pas ;
 * `questionOuverte()` : ce qu'il demande est déjà à l'écran, ou va l'être.
 */
export function setupWindowBar({
  doc = document,
  win = globalThis,
  clic = { attendu: () => false },
  avantDeFermer = async () => true,
  questionOuverte = () => false,
  maintenant = () => performance.now(),
} = {}) {
  const root = doc.documentElement,
    bar = doc.getElementById('window-bar'),
    fenetre = win.__TAURI__?.window?.getCurrentWindow?.();
  bar?.addEventListener?.('click', event => {
    if (event.detail < 2 && dansLeVide(event.target) && clic.attendu()) clic.faire();
  });
  if (!bar || !root.dataset.fenetre || !fenetre) return null;
  const agrandir = doc.getElementById('window-maximize');
  // Agrandie ou non : la fenêtre le dit à la page (cadre.js, `data-fenetre` « plein » ou « cadre »), et la page le
  // relit à son ouverture.
  const etat = () => {
    const grande = root.dataset.fenetre === 'plein';
    bar.dataset.etat = grande ? 'agrandie' : 'normale';
    agrandir.title = grande ? 'Restaurer' : 'Agrandir';
    agrandir.setAttribute('aria-label', agrandir.title);
  };
  new win.MutationObserver(etat).observe(root, { attributes: true, attributeFilter: ['data-fenetre'] });
  etat();
  fenetre
    .isMaximized?.()
    .then(grande => win.axolitheCadre?.(grande))
    .catch(() => {});
  doc.getElementById('window-minimize').onclick = () => fenetre.minimize();
  agrandir.onclick = () => fenetre.toggleMaximize();
  let acceptee = -Infinity;
  const fermer = async () => {
    // (La question en échec : la fenêtre se ferme quand même.)
    if (!(await Promise.resolve().then(avantDeFermer).catch(() => true))) return;
    acceptee = maintenant();
    fenetre.close();
  };
  doc.getElementById('window-close').onclick = fermer;
  // La croix, Alt+F4 et la barre des tâches font la même demande au système ; un programme ou un agent travaille encore, la
  // fenêtre demande ici où en est la question (rust/crates/axolithe-app/src/fenetre/fermeture.rs), et veut un mot tout de suite.
  donner(win, 'axolitheFermeture', () => {
    if (maintenant() - acceptee < ACCEPTEE) return 'acceptee';
    if (questionOuverte()) return 'ouverte';
    void fermer();
    return 'posee';
  });
  function unefoisTiree(depart) {
    const suivre = event => {
        if (Math.hypot(event.clientX - depart.clientX, event.clientY - depart.clientY) < TIREE) return;
        lacher();
        fenetre.startDragging();
      },
      lacher = () => {
        win.removeEventListener('mousemove', suivre);
        win.removeEventListener('mouseup', lacher);
      };
    win.addEventListener('mousemove', suivre);
    win.addEventListener('mouseup', lacher);
  }
  bar.addEventListener('mousedown', event => {
    const geste = dragFor(event);
    if (geste === 'agrandir') fenetre.toggleMaximize();
    else if (geste === 'deplacer') clic.attendu() ? unefoisTiree(event) : fenetre.startDragging();
  });
  // Grisés quand la fenêtre n'est pas devant, comme ceux de Windows.
  const devant = () => (bar.dataset.active = String(doc.hasFocus()));
  win.addEventListener('focus', devant);
  win.addEventListener('blur', devant);
  devant();
  return fenetre;
}

/**
 * Les chemins écrits dans une réponse : un clic (ou Entrée) ouvre leur dossier. `markdown.mjs` les marque (`.chemin`) ;
 * le serveur dit où chacun mène (`POST /api/chemins/dossier`), au premier survol ou focus, et la bulle le dit. Celui qui
 * ne mène nulle part redevient un texte ordinaire, la bulle dit pourquoi.
 */

/**
 * Ce texte est-il un chemin ? Un chemin Windows entier (`F:/…`, ou `/f/…` de Git Bash), ou relatif avec un
 * séparateur et une extension ou un `/` final. Jamais une adresse du web, ni `text/html`, ni `a/b`, ni le réseau.
 */
export function estUnChemin(texte) {
  let lu = String(texte ?? '')
    .trim()
    .replace(/^["«]\s*|\s*["»]$/g, '');
  if (!lu || lu.length > 1000 || /[\n\r<>|*?"]/.test(lu)) return false;
  lu = lu.replace(/(?:#L\d[\d\-L]*|(?::\d[\d-]*){1,2})$/, '');
  if (/^[a-z]:[\\/]/i.test(lu)) return !lu.slice(2).includes(':');
  if (/^\/[a-z]\//i.test(lu)) return !lu.includes(':');
  if (lu.includes(':') || /^[\\/]/.test(lu)) return false;
  const morceaux = lu.split(/[\\/]/);
  // (« node scripts/x.mjs » : une commande, pas un chemin.)
  if (morceaux.length < 2 || morceaux[0].includes(' ')) return false;
  // (« exemple.com/page.html » : une adresse, sans son https.)
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(morceaux[0])) return false;
  return morceaux.at(-1) === '' || /[^.]\.(?=[a-z0-9]{0,7}[a-z])[a-z0-9]{1,8}$/i.test(morceaux.at(-1));
}

/**
 * Un seul écouteur sur `root` (le document). `demander(chemin, ouvrir)` : la route, rend `{dossier}` ou rejette avec la
 * raison ; `lieu()` : la conversation montrée, d'où part un chemin relatif ; `montrer(element)` : la bulle de
 * l'élément, sous le pointeur ou au clavier ; `failed(message)` : sur la page.
 */
export function setupChemins({ root, demander, lieu = () => '', montrer = () => {}, failed = () => {} }) {
  const cible = event => event.target?.closest?.('.chemin') ?? null,
    ecrit = element => element.dataset.chemin || element.textContent;
  const vu = element => element.matches?.(':hover, :focus-visible') && montrer(element);
  // Une réponse qui s'écrit se redessine sans cesse sous le pointeur : le même chemin n'est demandé qu'une fois.
  const sus = new Map();
  function ouMene(chemin) {
    const cle = lieu() + '\n' + chemin;
    if (!sus.has(cle)) {
      sus.set(cle, demander(chemin, false));
      setTimeout(() => sus.delete(cle), 5000).unref?.();
    }
    return sus.get(cle);
  }

  /** Il ne mène nulle part : un texte ordinaire, dont la bulle dit pourquoi. */
  function ordinaire(element, raison) {
    element.classList.remove('chemin');
    element.removeAttribute('role');
    element.removeAttribute('tabindex');
    element.dataset.tip = raison;
    vu(element);
  }
  async function regarder(element) {
    if (element.dataset.demande) return;
    element.dataset.demande = '1';
    try {
      const { dossier } = await ouMene(ecrit(element));
      element.dataset.tip = `Ouvrir ${dossier}`;
      vu(element);
    } catch (error) {
      ordinaire(element, error.message);
    }
  }
  async function ouvrir(element) {
    try {
      await demander(ecrit(element), true);
    } catch (error) {
      failed(error.message);
      ordinaire(element, error.message);
    }
  }
  for (const type of ['pointerover', 'focusin'])
    root.addEventListener(type, event => {
      const element = cible(event);
      if (element) void regarder(element);
    });
  // Redessiné entre l'appui et le relâchement (la réponse s'écrit), le navigateur n'y voit pas un clic, et sélectionne
  // tout ce qui suit : le chemin pressé s'ouvre quand même, si la souris n'a pas bougé.
  let presse = null;
  root.addEventListener(
    'pointerdown',
    event => {
      const element = event.button === 0 ? cible(event) : null;
      presse = element && { element, x: event.clientX, y: event.clientY };
    },
    true,
  );
  root.addEventListener('pointerup', event => {
    const avant = presse;
    presse = null;
    if (!avant || avant.element.isConnected || Math.hypot(event.clientX - avant.x, event.clientY - avant.y) > 4) return;
    root.getSelection?.()?.removeAllRanges();
    void ouvrir(avant.element);
  });
  root.addEventListener('click', event => {
    const element = cible(event);
    // (Du texte sélectionné à la souris : on copie, on n'ouvre pas.)
    if (!element || event.defaultPrevented || String(root.getSelection?.() ?? '')) return;
    event.preventDefault();
    void ouvrir(element);
  });
  root.addEventListener('keydown', event => {
    const element = cible(event);
    if (!element || event.target !== element || event.key !== 'Enter' || event.defaultPrevented) return;
    event.preventDefault();
    void ouvrir(element);
  });
}

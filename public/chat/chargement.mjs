/**
 * Un message envoyé pendant que le modèle s'ouvre : « Le modèle se charge · 0:42 · 35 % » sur la ligne d'Axolithe ; dessous,
 * ce qui se passe. Quand le contexte réglé le ralentit, la ligne le dit et en propose un plus petit : un clic le prend, et
 * le modèle se rouvre ; sans clic, rien ne change.
 */
import { bouton } from '../composants/bouton.mjs';
import { eteindre, noeud } from '../composants/noeud.mjs';
import { enK } from './demandes/blocage.mjs';

const EN_ATTENDANT =
  'Votre message partira dès qu’Axolithe sera prêt. Le premier chargement peut prendre quelques minutes.';

const chaqueSeconde = faire => {
  const id = setInterval(faire, 1000);
  return () => clearInterval(id);
};

/**
 * `view` : la réponse en cours (sa trace, son corps) ; `etat()` : celui du modèle, tel que le serveur le dit ;
 * `accepter(contexte)` : garde ce contexte et rouvre le modèle ; `attente` : ce que dit la phrase en attendant (après une
 * création, Axolithe revient sur la carte pour répondre).
 */
export function chargementDuModele({
  view,
  etat,
  accepter,
  attente = EN_ATTENDANT,
  now = () => performance.now(),
  every = chaqueSeconde,
}) {
  const dit = noeud('span'),
    ligne = noeud('p', { classe: 'message-waiting' }, dit);
  let arreter = null,
    depuis = 0,
    propose = null,
    geste = null;
  /** Le bouton du contexte proposé, le même tant que la proposition ne change pas. */
  const proposer = contexte => {
    if (contexte === propose) return;
    propose = contexte;
    geste?.remove();
    geste =
      contexte &&
      bouton({
        mot: `Passer à ${enK(contexte)}`,
        sorte: 'doux',
        action: () => {
          const voulu = geste;
          eteindre(voulu, 'Le modèle se rouvre.');
          // Refusé (la raison est dite) : il se clique de nouveau.
          void accepter(contexte).then(pris => pris || eteindre(voulu));
        },
      });
    if (geste) ligne.append(' ', geste);
  };
  const battre = () => {
    // Où il en est, quand le moteur sait le dire ; ce qu'il dit d'un modèle qui sera lent ici, à la place de la phrase.
    const secondes = Math.floor((now() - depuis) / 1000),
      { progress, notice, suggestedContext } = etat() ?? {};
    view.trace.charge(
      `Le modèle se charge · ${Math.floor(secondes / 60)}:${String(secondes % 60).padStart(2, '0')}` +
        (Number.isInteger(progress) ? ` · ${progress} %` : ''),
    );
    dit.textContent = notice || attente;
    proposer(suggestedContext ?? null);
  };
  return {
    show() {
      if (arreter) return;
      depuis = now();
      battre();
      arreter = every(battre);
      view.body.replaceChildren(ligne);
    },
    stop() {
      arreter?.();
      arreter = null;
      view.trace.charge('');
      ligne.remove();
    },
  };
}

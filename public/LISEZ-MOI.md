# La page d'Axolithe : écrire un écran refait

La maquette validée commande. Une situation : `page/index.html?ecran=<nom>&seul=1` (`&fige=1` sans mouvement).

## Où est quoi

- `style/style.css` : l'ordre des couches et tous les fichiers. `ancien` < `valeurs` < `base` < `composants` < `lieux` <
  `calme`. Une couche gagne toujours sur celles d'avant, quelle que soit la précision du sélecteur : jamais de `!important`.
- `style/valeurs.css` : couleurs, trois polices, sept tailles, arrondis, durées. Aucune valeur en dur ailleurs.
- `style/base.css` : ce que `.neuf` et `.ancien` font ; `.icone`, `.mono`, `.coupe`, `.defile`.
- `composants/` : un composant, un `.css` et un `.mjs`. `vivant/` : ce qui bouge, et le fond.
- `axolithe.css` : la page elle-même (le fond, le cadre, le focus, les ascenseurs) et les couleurs des salles, dans la couche
  `ancien`. On n'y ajoute rien : la règle d'un lieu va dans la feuille de ce lieu.
- Un lieu a son dossier : `fenetre/`, `chat/`, `studio/`… (`<lieu>.css`, `<lieu>.mjs`, essais dans `tests/`).

## `.neuf` et `.ancien`

`.neuf` sur la racine d'un endroit : tout ce qu'il contient oublie `axolithe.css` d'un coup, sauf les dessins (svg) et ce qui est
devant et derrière (`::before`, `::after`). `.ancien` sur un bloc, à l'intérieur, ne l'oublie pas : il n'en reste qu'un, la
fiche d'un personnage dans la vue d'une prise (`prises/fiche.css`, reprise par `prises/personnage.css`). `.conversation` sur le chat : les arrondis deviennent 20 / 14 / 10 / 7 / 5 ; partout ailleurs,
angles vifs (2 px). Utilisez `--r-bloc`, `--r-bouton`, `--r-petit`, `--r-code` : l'endroit décide.

Rester léger (24/12, `tests/ecran-leger.mjs`) : jamais de `:has()` sur ce qui tient toute la conversation ou toute la page, il fait revoir
tout ce qu'il contient à chaque mot changé ; l'état se dit en attribut (`chat/vide.mjs`). Une valeur `--x` qui change à chaque image
ne s'hérite pas (`@property`, `inherits: false`). La bande de la bobine garde l'élément de chaque plan : ce qu'un plan montre de neuf
entre dans sa `cle` (`poserLesPlans`), sinon il ne se redessine pas. `all: revert` ne vaut que pour les éléments nommés dans `style/base.css`.

Un attribut `style="…"` est refusé par la page (règle de sécurité) : `element.style.x`, ou `noeud(…, { style })`.

## Les composants

```js
import { noeud, icone, eteindre } from '../composants/noeud.mjs';
noeud('div', { classe: 'ligne', data: { id }, onclick }, icone('dossier'), 'Mes images');   // icone(nom, 'petite' | 'grande')

bouton({ mot: 'Enregistrer', sorte: 'oui', action });      // oui (métal irisé, un seul par écran), creux, clair (Créer), doux
boutonIcone({ icone: 'corb', nom: 'Supprimer', action });  // `nom` : lu à voix haute et montré au survol
champ({ nom: 'Dossier', valeur, mono: true, bout: { mot: 'Localiser', action }, garde });   // ecrit : à chaque lettre
interrupteur({ nom: 'Grain', mis: true, change });         // change peut rendre une promesse ; refusée, il revient
glissiere({ nom: 'Dose', pas: 5, valeur: 70, dit: v => v + ' %', bouge, garde });
choix({ nom: 'Mouvement', choix: [{ id, mot }], choisi, change });          // cinq mots au plus ; au-delà, menuChoix
menuChoix({ nom: 'Autorisations', choix: [{ id, mot }], choisi, change });
ouvrirMenu(ancre, [{ mot, icone, note, action }, null, { mot, eteint: 'La raison' }, { intitule: 'Un groupe' }]);
const p = panneau({ nom, titre, parties: [bloc] });  bouton.onclick = () => basculer(p, bouton, { aligne: 'end' });
signe('en-cours');                                         // a-vous, a-venir, fait, non-vu, rate, arrete, refuse
poserLeTexte(element, texte);                              // chat/texte.mjs : un texte du modèle, mis en forme, ses formules dessinées
// Une question avant tout le reste (jamais celle du navigateur) : la suite attend, Entrée répond oui, Échap non.
if (!(await demander('Retirer la clé Exa ?', { mots: 'La recherche continue sans clé.', oui: 'Retirer' }))) return;
```

Chacun rend son élément ; `.mettre(valeur)` pour une valeur venue d'ailleurs. Une seule façon d'éteindre :
`eteindre(element, 'La raison')`, et `eteindre(element)` pour rallumer ; il reste visible et sa bulle dit pourquoi.
Une bulle : `data-tip="…"`, rien d'autre (`help-tips.mjs`). Un texte coupé : `.coupe` et `wholeWhenCut`.
Il vous manque un composant : dites-le à la coordination, n'en faites pas un second.

## Ce qui vit

```js
import { vif, avancer } from '../vivant/vif.mjs';
vif('goutte');                            // goutte, filet, boule : elles vivent, sans avancée ; lune : 1, elle bouge ; 0, l'image entière
const prise = vif('metal', { p: 0.4 }), astre = vif('eclipse');   // metal (une prise en cours), eclipse (la couronne) : une avancée de 0 à 1
avancer(prise, 0.6);                      // elle y va doucement ; à 1, tout le métal s'est ouvert
avancer(astre, null, { lumiere: 'attend' });   // l'éclipse entière, qui couve ; lumiere 0 : éteinte. Sa case fait sa taille
```

Un seul moteur dessine tout, à l'écran seulement, et s'arrête quand rien ne vit ou que la fenêtre est cachée. Retirez
l'élément : il est oublié. Sans WebGL ou avec « moins d'animations », une image fixe. Une forme de plus : `vivant/formes.mjs`.
La couronne a son dessin à elle, `vivant/eclipse.mjs`, le même dans l'installateur (`axolithe-setup/interface/couronne.mjs`).
Rien d'autre n'ouvre un WebGL, sauf le fond et le plateau 3D. Le fond suit la page tout seul (`vivant/fond.mjs`).

## Les parties de la page

Ce que la page fait elle-même (ouvrir une conversation, envoyer un message, changer de lieu…) est rangé par domaine, une fonction
par module, 400 lignes au plus : `conversations/`, `chat/fil/`, `chat/saisie/`, `parametres/`, `studio/gestes.mjs`, `bobine/`… `app.js` les pose
l'une après l'autre, chacune après celles dont elle se sert ; il ne garde que l'état et le branchement.

```js
export function corbeille(axolithe) {
  const { $, state, api, notice } = axolithe;      // ce qu'elle reçoit des parties posées avant elle
  async function putInBin(target) { … axolithe.libraryUI.refresh(); }   // `axolithe.nom` : ce qui n'existe qu'après elle
  return { putInBin };                           // ce qu'elle rend aux autres
}
```

Ce qui n'a besoin de rien de la page est exporté tel quel, à côté. Un essai donne à une partie ce qu'elle reçoit
(`assembler`, `tests/fixtures/axolithe.mjs`) ; il ne lit jamais son texte. `tests/parties.mjs` : rien n'est demandé qui n'existe pas.

Le Studio est rangé de la même manière : `studio.mjs` pose ses parties (`studio/`, un dossier par domaine : `ecran/`, `saisie/`,
`regler/`, `camera/`, `suite/`, `creation/`, `prises/`, `bobine/`, `axolithe/`), qui se donnent `studio`. Ce que plusieurs changent est
dans `etat` ; ce qu'une seule change reste chez elle. Ses mots sont dans `studio/mots.mjs`, ses calculs dans `studio/valeurs.mjs`.

## Ajouter un lieu

1. `lieu/lieu.mjs` et `lieu/lieu.css` ; la racine porte `.neuf` et une classe à lui, et tout son CSS part de cette classe
   (un nom habillé tout seul vaut dans la page entière : `tests/noms-de-classe.mjs` le refuse à deux endroits).
2. Une ligne à la fin de `style/style.css` : `@import url('../lieu/lieu.css') layer(lieux);` (`lieux.dessous` : une feuille
   que les autres du même endroit reprennent ensuite, quel que soit le poids de ses sélecteurs).
3. `app.js` : l'import et l'appel, rien de plus.
4. Une phrase du serveur vit dans `fr.toml` ; un mot de la page, dans la page. On dit « vous », et peu.

## Retirer ce qui ne sert plus

Dans le même enregistrement que ce qui le remplace : ses règles, son code, ses essais, ses icônes d'`index.html` (`k-…`, et
`i-…` pour celles d'avant). Avant d'enlever une classe ou une icône, cherchez-la dans tout `public/` et `scripts/check-ui.mjs`,
et les noms que le code compose (`'is-' + x`). Un essai qui décrit l'ancienne forme prend la nouvelle, avec la même exigence.

## Vérifier

```
node scripts/cote-a-cote.mjs <étape> [situation…]
```

La maquette à gauche, l'application à droite, dans `rust/target/captures-refonte/<étape>/`. Vos situations : un fichier
`scripts/scenes/<étape>.mjs`, une fonction par nom de la maquette (modèle : `fondations.mjs`, dont `composants`, la planche
de tout ce qui est ici). Regardez l'image, les erreurs de la console sont écrites dessous.
`node scripts/cote-a-cote.mjs ecarts` : ce que vos changements de style ont bougé ailleurs, élément par élément.

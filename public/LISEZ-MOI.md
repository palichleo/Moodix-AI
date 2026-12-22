# La page de Moodix : écrire un écran refait

La maquette validée commande. Une situation : `page/index.html?ecran=<nom>&seul=1` (`&fige=1` sans mouvement).

## Où est quoi

- `style/style.css` : l'ordre des couches et tous les fichiers. `ancien` < `valeurs` < `base` < `composants` < `lieux` <
  `calme`. Une couche gagne toujours sur celles d'avant, quelle que soit la précision du sélecteur : jamais de `!important`.
- `style/valeurs.css` : couleurs, trois polices, sept tailles, arrondis, durées. Aucune valeur en dur ailleurs.
- `style/base.css` : ce que `.neuf` et `.ancien` font ; `.icone`, `.mono`, `.coupe`, `.defile`.
- `composants/` : un composant, un `.css` et un `.mjs`. `vivant/` : ce qui bouge, et le fond.
- `moodix.css`, `distribution.css` : l'ancien style, dans la couche `ancien`. On n'y ajoute rien, on en retire.
- Un lieu a son dossier : `fenetre/`, `chat/`, `studio/`… (`<lieu>.css`, `<lieu>.mjs`, essais dans `tests/`).

## `.neuf` et `.ancien`

`.neuf` sur la racine d'un endroit refait : tout ce qu'il contient oublie l'ancien style d'un coup. `.ancien` sur un bloc
pas encore refait, à l'intérieur : lui garde l'ancien. Ne reprenez pas un nom de classe de `moodix.css` pour une pièce neuve
tant que l'ancienne règle existe. `.conversation` sur le chat : les arrondis deviennent 20 / 14 / 10 / 7 / 5 ; partout ailleurs,
angles vifs (2 px). Utilisez `--r-bloc`, `--r-bouton`, `--r-petit`, `--r-code` : l'endroit décide.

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
const prise = vif('metal', { p: 0.4 });   // metal (une prise en cours), eclipse (un anneau) : une avancée de 0 à 1
avancer(prise, 0.6);                      // elle y va doucement ; à 1, tout le métal s'est ouvert
```

Un seul moteur dessine tout, à l'écran seulement, et s'arrête quand rien ne vit ou que la fenêtre est cachée. Retirez
l'élément : il est oublié. Sans WebGL ou avec « moins d'animations », une image fixe. Une forme de plus : `nouvelleForme`.
Rien d'autre n'ouvre un WebGL, sauf le fond et le plateau 3D. Le fond suit la page tout seul (`vivant/fond.mjs`).

## Ajouter un lieu

1. `lieu/lieu.mjs` et `lieu/lieu.css` ; la racine porte `.neuf` et une classe à lui, et tout son CSS part de cette classe.
2. Une ligne à la fin de `style/style.css` : `@import url('../lieu/lieu.css') layer(lieux);`
3. `app.js` : l'import et l'appel, rien de plus.
4. Une phrase du serveur vit dans `fr.toml` ; un mot de la page, dans la page. On dit « vous », et peu.

## Retirer l'ancien

Dans le même enregistrement que l'écran qui le remplace : ses règles dans `moodix.css`, son code, ses essais, ses icônes
`i-…` d'`index.html` devenues inutiles (les neuves sont `k-…`). Avant d'enlever une classe, cherchez-la dans tout `public/` et
`scripts/check-ui.mjs`. Un essai qui décrit l'ancienne forme prend la nouvelle, avec la même exigence.

## Vérifier

```
node scripts/cote-a-cote.mjs <étape> [situation…]
```

La maquette à gauche, l'application à droite, dans `rust/target/captures-refonte/<étape>/`. Vos situations : un fichier
`scripts/scenes/<étape>.mjs`, une fonction par nom de la maquette (modèle : `fondations.mjs`, dont `composants`, la planche
de tout ce qui est ici). Regardez l'image, les erreurs de la console sont écrites dessous.
`node scripts/cote-a-cote.mjs ecarts` : ce que vos retraits de `moodix.css` ont bougé ailleurs, élément par élément.

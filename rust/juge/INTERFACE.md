# Le contrôle d'interface sur le serveur Rust

`scripts/check-ui.mjs` (441 étapes, un vrai navigateur sans fenêtre) avec `MOODIX_CHECK_SERVEUR=<moodix>` : la page
servie par `moodix serve`, sur un dossier de données neuf. Toujours sans la carte pour le navigateur
(`MOODIX_CHECK_NO_GPU=1`), jamais deux contrôles en même temps.

```sh
MOODIX_CHECK_NO_GPU=1 MOODIX_CHECK_SERVEUR="$PWD/rust/target/debug/moodix.exe" node scripts/check-ui.mjs
```

Une compilation de mise au point (`cargo build -p moodix`) : la reprise à chaud du contrôle (`/api/essai/reprendre`)
n'existe pas dans le programme livré (rust/ARCHITECTURE.md § 10).

## Ce que le contrôle prépare autrement pour le serveur Rust

L'ancien serveur lit les fichiers que les étapes écrivent dans son dossier (`config.json`, les fiches des prises sous
`history/`, `cloud-keys.json`, `cloud-spending.json`) ; le serveur Rust tient ses fiches dans sa base. Sous
`MOODIX_CHECK_SERVEUR` seulement :

- les mêmes fichiers sont écrits dans un ancien dossier à part (`former`) ; `config.json` est pris par
  `moodix reprendre` avant `serve`, le reste par `takeIn()` (la route de mise au point), aussitôt écrit ;
- les clés vont dans `cles.json` du dossier du contrôle (`MOODIX_COFFRE=fichier`), jamais dans le coffre du système ;
- la clé Runware retirée à la fin des étapes Cloud l'est par `POST /api/cloud/key` (ce que fait « Retirer ») : effacer
  `cloud-keys.json` ne retire rien d'un coffre.

Avec l'ancien serveur, rien ne change : `former` est vide, `takeIn()` ne fait rien.

## Premier passage (avant ce travail)

Le contrôle s'arrêtait en route sur une exception (« Compris : un réglage souligné… »). Passé jusqu'au bout
(une copie qui continue après une exception) : **137 étapes sur 436 vues**, 299 en échec. Deux causes en cascade :

1. `config.json` non lu : pas de LLM enregistré, « Choisissez votre LLM… » ; la Configuration ne s'ouvrait plus, tout le
   bloc Paramètres et Modèles tombait (environ 120 étapes).
2. Les prises posées par les étapes (huit groupes : clips, objet 3D, planche de 400 prises, pièces, sortes, retours du
   Studio, cadres vides, image agrandie) et le registre Cloud invisibles au serveur Rust (environ 130 étapes).

## Les échecs, un par un, et ce qui en a été fait

| Étape(s) | Cause | Cas | Fait |
|---|---|---|---|
| Tout ce qui demande un LLM enregistré (Dictée, Studio et Bobine, « première lettre tapée », Configuration, Moodix AI, Modèles, éditeur…) | `config.json` écrit dans le dossier des données, lu par l'ancien serveur seul | préparation | `moodix reprendre` d'un ancien dossier avant `serve` |
| Clips, objet 3D, Archives (planche, avis, piles, filtres), Prises du Studio, fenêtre d'une prise, pièces, retours du Studio, cadres vides, image agrandie | prises écrites en fiches de l'ancien serveur | préparation | `takeIn()` après chaque groupe : `POST /api/essai/reprendre` (reprise en ajout, jamais rien de remplacé) |
| Cloud : compte, montant, registre mis de côté, vidéo perdue | idem (`cloud-keys.json`, `cloud-spending.json`) | préparation | idem ; la clé retirée par sa route |
| Cloud : « J'ai vu » retire la vidéo perdue, sa dépense reste comptée | l'étape attendait 0,41 $ dans le mois : l'ancien serveur lit le registre dans un fichier que l'étape remplace en entier ; le serveur Rust ajoute la ligne à celles qu'il garde (0,37 + 0,41) et n'en retire jamais | imitation adaptée | le montant attendu est celui d'avant la vidéo perdue plus 0,41 $ (sur l'ancien serveur : 0 + 0,41, comme avant) |
| Ordinateur et moteurs : les quatre cases… ; une ligne dit un nom… | le serveur Rust n'a pas de ligne « Node.js » dans `/api/components` (rust/PORTAGE.md, lib/components.mjs : décidé) et sa version est `0.7.0-dev` ; l'étape exigeait « Node.js » dans la bulle et une version x.y.z | adapté sur ce que le serveur dit | l'étape lit `/api/components` : la version montrée est la sienne (x.y.z, ou x.y.z-pré), « Node.js <version> » dans la bulle s'il en dit une, sinon pas de « Node.js » |
| Paramètres : le bloc de la mise à jour garde sa taille… (3 tailles) | la page (`newerThanInstalled`) ne lisait qu'une version x.y.z : installée en `0.7.0-dev`, aucune mise à jour n'était jamais « disponible » | défaut de la page | `public/app.js` : x.y.z-pré est avant x.y.z ; essai dans tests/update-ui.mjs |
| Ordinateur et moteurs : « Libérer la mémoire »… | la ligne du LLM disait « Vérifier le moteur » avant, « Moteur arrêté » après : le serveur Rust avait essayé de démarrer le LLM (fichier absent) pour les messages du chat, que l'ancien serveur ne voyait jamais (réponses imitées) | suite des étapes du chat | passée avec le chat imité ; les mêmes demandes donnent les mêmes réponses aux deux serveurs (sondé : `/api/start`, `/api/status`, `/api/memory/free`) |
| Moodix AI : la page d'un LLM, sa mémoire et son calcul | « Arrêter » visible : l'état « prêt » que les étapes du chat imitent (`/api/status` réécrit) restait affiché ; la page servie par Rust suit l'état sur le fil et ne relit plus `/api/status` toutes les 1,2 s | imitation adaptée | à la fin de chaque imitation, `POST /api/essai/statut` : le serveur redit son propre état sur le fil |
| Génération : un interrupteur changé est gardé sans bouton | un enregistrement des Paramètres cache leur ligne d'erreur (« Moteur llama-server introuvable… », que l'état du serveur dit encore) ; l'ancienne page la remontrait à la relecture suivante de `/api/status`, qui n'existe plus avec le fil | défaut de la page | `settings-autosave.mjs` : `kept` après un enregistrement réussi, la page remontre ce que l'état dit (`updateControls`) ; essai dans tests/settings-autosave.mjs |

## Les étapes du chat : le tour imité par le fil

Sur le serveur Rust, `/api/bootstrap` dit `tours: true` : la page conduit un message par `POST /api/tours` et suit le
fil (`/api/events`). Les étapes qui imitent le modèle répondaient à `/api/chat`, que cette page n'appelle plus : le
serveur Rust conduisait alors un vrai tour, essayait de démarrer le LLM (absent ici) et échouait (30 étapes : la
proposition dans le Studio et son résumé, Compris, « Refuser », la question du Studio, le reçu du Chat, le film,
les remarques sur deux prises ; deux autres en cascade, le LLM tenté laissant son erreur dans les Paramètres).

Sous `MOODIX_CHECK_SERVEUR`, pendant ces étapes (`simulated`), le contrôle imite le tour (`imitateTour`) :
`POST /api/tours` reçoit l'id d'un tour imité ; chaque réponse de `simulated.replies` est dite sur le fil comme la
boucle la dit (`etat` recu, contexte, modele ; un `morceau` par morceau du modèle ; à l'appel `outil`, `appel` ; une
proposition : `effet`, `proposition`, `attente`, puis selon la page `refusee` ; un film : `film` ; des remarques :
`attente`, la réponse de la page, `suite`, la réponse suivante ; enfin `fin-de-reponse` et `fini`), chaque événement
lu par le serveur dans le type que sa boucle publie (`EvenementTour`, `POST /api/essai/fil` : un événement qu'elle ne
sait pas dire est refusé et l'étape échoue). La réponse de la page (`/api/tours/{id}/reponse`) est vérifiée dans la
forme que la route prend (`decision` execute, deny ou cancel avec son `requestId`, ou `said`). La conversation est
écrite comme le tour l'écrit (le message, l'appel, son résultat : `moodix_agent::creation::refusee` et sa question,
`notes::film_propose`, les remarques telles que la page les a dites), par `history/save`.

**Ces étapes vérifient ce que la page montre d'un tour ; le vrai tour (le modèle, ses appels, ce qu'il écrit) est
vérifié par le juge, `rust/juge/boucle.mjs`.**

## Instabilité vue

« Studio (retours du 05/12) : des prises de chaque sorte, une bobine de quatre prises » a échoué une fois sur
l'ancien serveur (au crochet d'un commit), puis est passée aux trois passages suivants sur l'ancien et à tous sur
Rust : sa condition attend 10 s, après un rechargement, que les tuiles des prises 951 et 954 soient dessinées.

Sur Rust, une fois chacune, puis passées aux passages suivants sans rien changer : « Archives : la tête reste en haut
quand la planche défile (1280 × 380) » (la planche pas encore remplie quand elle est mesurée : « rien à mesurer ») ;
« Compris : nouvelle conversation après lui » et « « # » dans la saisie », dans le même passage (le panneau des
conversations pas encore ouvert). Le passage suivant, en copie détaillée, les a passées toutes.

## Dernier passage

Trois passages de suite sur le serveur Rust (mise au point) : **441/441, 441/441, 441/441** ; puis l'ancien serveur :
**441/441**. Après la dernière fusion de moodix-rust (c0ab683f, la relecture de la boucle) : un passage sur Rust,
**441/441** (247,8 s, 77,7 Mo à la fin), et `rust/juge/coupures.mjs` : **46/46** (avec
`MOODIX_JUGE_MODELES` sur le dossier de modèles que les réglages de l'utilisateur nomment ; sans lui, 15/15, les
coupures des créations passées ; avec un dossier où le workflow ne trouve pas ses fichiers, le script s'arrête au cas
7, ligne 249, au lieu de le passer).

## Le programme livré

Un passage avec le programme de `cargo run -p moodix-livrer --release` (42,24 Mio ; `moodix-livrer` vérifie qu'il ne
contient ni `/api/essai` ni `MOODIX_FOURNISSEURS`), dans une copie du contrôle qui va au bout et laisse passer
l'absence des routes de mise au point (404, dites) : **282 étapes passées**. Les autres sont toutes de ce qui demande
ces routes : les prises posées par les étapes (Archives, Studio, fenêtre d'une prise, objet 3D, clips, pièces,
retours du Studio), le Cloud, les étapes du chat, et à leur suite celles des Paramètres qui voyaient encore l'état
« prêt » imité (Moodix AI, Ajouter un LLM, Application, Ordinateur et moteurs). Aucune autre étape n'a échoué :
l'optimisation ne change rien de ce que la page voit. Mémoire du serveur à la fin : 52,9 Mo (ensemble de travail),
31 Mo privée. Refait après la dernière fusion (42,41 Mio) : les mêmes 282 étapes passées, les mêmes 154 en échec, une
à une ; 53,5 Mo à la fin.

## Mesures

Sans carte graphique pour le navigateur, sur ce poste, les mêmes 441 étapes.

| | Ancien serveur (Node) | Serveur Rust (mise au point) |
|---|---|---|
| Temps total du contrôle | 258,7 s (275,6 s plus tôt) | 262,4 s, 253,3 s, 263,0 s |
| Mémoire du serveur à la fin (ensemble de travail / privée) | 115,8 Mo / 120,3 Mo | 78,2 / 40,9 Mo ; 77,6 / 39,3 Mo ; 77,8 / 40,2 Mo |

Le temps est celui du navigateur et de ses attentes : le serveur n'y pèse presque pas. La mémoire est lue toutes les
2 s jusqu'à l'arrêt du serveur (`Get-Process`).

Note : pour les films des prises, le serveur Rust encode avec l'encodeur de la carte quand il marche (`h264_nvenc` ici,
moodix-media) : le contrôle sans carte (`MOODIX_CHECK_NO_GPU=1`) ne le concerne que pour le navigateur.

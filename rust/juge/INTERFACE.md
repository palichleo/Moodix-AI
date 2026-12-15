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
| Ordinateur et moteurs : « Libérer la mémoire »… | la ligne du LLM disait « Vérifier le moteur » avant, « Moteur arrêté » après : le serveur Rust avait essayé de démarrer le LLM (fichier absent) pour les messages du chat, que l'ancien serveur ne voyait jamais (réponses imitées) | suite des étapes du chat | rien à part : les mêmes demandes donnent les mêmes réponses aux deux serveurs (sondé : `/api/start`, `/api/status`, `/api/memory/free`) |
| Génération : un interrupteur changé est gardé sans bouton | vu une fois sur trois passages, jamais depuis ; la ligne d'erreur des Paramètres (même cause que la précédente) | suite des étapes du chat | à revoir une fois le chat imité |

## Les étapes du chat (en attente de la boucle de l'agent)

Sur le serveur Rust, `/api/bootstrap` dit `tours: true` : la page conduit un message par `POST /api/tours` et suit le
fil (`/api/events`). Les étapes qui imitent le modèle répondent à `/api/chat`, que cette page n'appelle plus : le
serveur Rust conduit alors un vrai tour, essaie de démarrer le LLM (absent ici) et échoue. Ce sont :

- proposition de Moodix AI dans le Studio, résumé en tête de l'écran, Compris (dans la petite fenêtre ; un réglage
  souligné), prompt déplié, lumière, « Refuser » à sa place (3 tailles), refuser la proposition, Créer grisé cliqué,
  écran vide dans chaque format (1280 × 720, à la suite) ;
- Chat : une vidéo demandée ouvre le Studio, le reçu d'une ligne, il ramène au Studio ; Studio : la question au-dessus
  de « Générer », la réponse part comme un message, la nouvelle proposition refusée, nouvelle conversation depuis le
  Studio ;
- film (neuf étapes) ; Compris : des remarques sur deux prises, « Valider », la conversation rouverte.

Leur imitation passera par le fil quand la création sera branchée dans la boucle (`moodix-boucle`, `public/tours.mjs`) :
ce que le serveur y dit d'une proposition, d'un film, d'une question n'est pas encore fixé.

## Mesures

| | Ancien serveur (Node) | Serveur Rust (mise au point) |
|---|---|---|
| Temps total du contrôle | 275,6 s (441/441) | — (pas encore jusqu'au bout sans exception) |
| Mémoire du serveur à la fin | 116 Mo (ensemble de travail), 121 Mo privée | — |

# Axolithe en Rust : les décisions

Ce fichier fait foi pour tout le portage (avec `claude_design/reecriture-rust/PLAN.md` et la fiche des agents).
Une décision qui manque se demande au chef ; une décision changée s'écrit ici, dans le même commit.
Ce qui a été porté, et ce qui a été laissé de côté exprès : `rust/PORTAGE.md`. Les essais à convertir : `rust/juge/ESSAIS.md`.

## 1. Le workspace

`rust/` est un workspace Cargo (édition 2024, Rust 1.89 au moins). Une partie = une crate, dans `rust/crates/` :

| Crate | Ce qu'elle fait | Dépend de | Étapes |
|---|---|---|---|
| `axolithe-core` | erreurs et textes, dossiers, écritures sûres, signal d'arrêt, fil d'événements, file de travail | — | 1 |
| `axolithe-store` | la base SQLite, ses migrations, la reprise de l'ancien dossier, les fiches | core | 1, 2 |
| `axolithe-essais` | ce que les bancs d'essai partagent (le dossier temporaire effacé à la fin du fil, l'attente d'un état, des ports à eux) ; dépendance d'essai seulement, rien dans le programme | — | — |
| `axolithe-net` | le client HTTP partagé (reqwest, rustls avec ring, racines du système ; https seulement, http vers 127.0.0.1 pour les essais), les téléchargements qui reprennent (`.partie`, `Range` + `If-Range`) et se vérifient (SHA-256) | core | 3, 4 |
| `axolithe-machine` | cartes, mémoire, disque, processus liés à Axolithe, fichiers et dossiers du système, renommer sans jamais écraser (`renommer`), où mène un chemin écrit dans une réponse (`chemins` ; `POST /api/chemins/dossier` n’ouvre que des dossiers) | core | 3, 4 |
| `axolithe-models` | GGUF, safetensors, placement, bibliothèque, versions, téléchargements, builds llama.cpp | core, machine, net | 3 |
| `axolithe-engines` | llama.cpp du chat, moteur Python des créations, dictée, voix | core, machine, net, models | 4 |
| `axolithe-media` | vignettes, ondes, films des prises, export des bobines avec FFmpeg, ZIP | core, machine, net | 7 |
| `axolithe-agent` | en fonctions pures (les données entrent, le texte sort) : le texte envoyé aux modèles, les outils et leur catalogue (le workflow d'un appel, le Studio), les passages dédiés | core, store, models | 5, 6 |
| `axolithe-outils` | les outils d'agent, repris d'Agentix, donnés au chat quand la capacité Agent est allumée (allumée par défaut depuis le 21/12, réglage `agent`) : lire, écrire, modifier et chercher des fichiers, lancer une commande ; la frontière du Workspace (dedans, dehors, sans Workspace), la taille des résultats réglée sur la fenêtre du modèle, la réparation des arguments, l'accord demandé à une pièce donnée de l'extérieur (l'outil ne montre rien) | core, machine, net | agent |
| `axolithe-distants` | les modèles de chat distants (ChatGPT, Claude, OpenRouter, « Autre service ») : connexions, clés au coffre, demandes et flux, l'interface `Fournisseur` | core, net, store, agent | 6 |
| `axolithe-create` | propositions, créations, séries, reprises, Studio, maquette, cloud (§ 11) | core, store, machine, models, engines, media, net, agent | 5 |
| `axolithe-boucle` | la boucle d'une demande au serveur (le tour, ses états, ses effets), outils d'agent compris | core, store, engines, net, agent, create, outils | 6 |
| `axolithe-server` | HTTP, sécurité, page, événements, routes, assemblage | toutes | 1, puis chaque étape |
| `axolithe` | le programme : la fenêtre (sans argument), `axolithe serve`, `axolithe --navigateur`, `axolithe relancer`, `axolithe lire-pdf` | server, app | 1, 8 |
| `axolithe-app` | la fenêtre Tauri (trait `fenetre`, Rust 1.92 : GTK 0.19) et le lanceur (trouver, reprendre, remplacer, lancer le serveur ; le conduire) | core, machine | 8 |
| `axolithe-setup` | l'installeur (fenêtre wry ou terminal), le lanceur, les paquets, les manifestes signés, les mises à jour, réparer, désinstaller ; il configure l'Axolithe installé (sa base : moteur et modèle du chat, connexions en ligne) | core, machine, net, store, models, engines, media, distants | 9 |

Règles :
- Une dépendance (vers une autre crate ou une bibliothèque) s'ajoute dans le commit qui l'utilise : Cargo signale
  celles qui ne servent pas. Le tableau dit les dépendances prévues ; aucune flèche ne remonte (core ne dépend de
  rien, store ne connaît pas les moteurs, etc.).
- Les routes HTTP d'un domaine vivent dans `axolithe-server/src/routes/<domaine>.rs` (`donnees`, `machine`, `modeles`,
  `moteurs`, `creation`, `agent`, `distants`, `medias`, `installation`, `systeme`) : deux agents ne touchent jamais le même
  fichier. Une route appelle sa crate ; elle ne contient pas la logique du domaine.
- Les bibliothèques (`[workspace.dependencies]`) : connues, entretenues, MIT / Apache-2.0 / BSD / ISC / Zlib /
  domaine public. `cargo deny check` (fichier `rust/deny.toml`) le vérifie, jamais GPL.
- Lints du workspace (`Cargo.toml`, `clippy.toml`) : pas de `unwrap`, `expect`, `panic!` hors essais, pas de `_` sur
  une énumération, pas de `unsafe` (sauf `axolithe-machine/processus`, isolé et commenté). Avant chaque commit :
  `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`.
- Version du programme : celle du workspace (`0.7.0-dev`), dite par `/api/bootstrap`.

## 2. Décisions de base

- **tokio + axum**, HTTP/1.1 par hyper (comme Node) : 15 s pour recevoir les en-têtes, 10 min pour un corps entier.
- **SQLite par rusqlite** (`bundled` : rien à installer), une connexion sous un verrou, utilisée hors du fil des
  demandes (`Base::avec`). Assez tant que les écritures sont courtes ; un groupe de connexions de lecture
  s'ajoutera si une mesure le demande.
- **`serde_json` avec `preserve_order`** partout : un objet se relit et se réécrit avec ses clés dans leur ordre.
  Les textes envoyés aux modèles sont des fichiers à part (`axolithe-agent/textes/`), recopiés au caractère près.
- **127.0.0.1 seulement.** Jamais d'écoute sur le réseau.
- **Un seul programme, deux processus** : `axolithe` (la fenêtre) lance `axolithe serve --controle` à part
  (`lancer_detache` : hors de tout Job, son propre groupe, sans console ; sa sortie dans `journaux/serveur.log`, celle du lancement d'avant dans `serveur.precedent.log`) et le
  retrouve par `axolithe.instance` ; la fenêtre peut planter sans arrêter une création, le serveur n'est pas tué avec
  elle. Elle le conduit par `/api/lifecycle` (`axolithe-server/src/controle.rs`) : flux perdu, le serveur attend 2 s une
  reconnexion, finit ce qui tourne (la file, et une réponse pendant une commande de l’agent), puis s'arrête après 60 s sans travail ni fenêtre ; lancé pour une
  fenêtre (`--controle`), il s'arrête aussi si aucune ne le prend en 15 s, et démarre le modèle de chat local
  enregistré. Dernière ligne du flux : `restarting` pour une relance ou une mise à jour (`Controle::annoncer_relance`,
  la fenêtre attend alors 3 min le serveur suivant, même port), `stopped` sinon (la fenêtre se ferme). Flux coupé sans
  dernière ligne et plus rien sur le port : panne, dite par la fenêtre avec la fin du journal et « Relancer ». Un
  serveur lancé à la main (`axolithe serve`) n'est pas conduit : la fenêtre le surveille et le laisse ouvert en partant.
  Le programme livré sous Windows n'a pas de console ; lancé avec des arguments, il prend celle du terminal.
- **Les médias restent des fichiers** (sorties, pièces jointes, références, vignettes, sons), avec leurs réglages
  dedans comme aujourd'hui ; la base dit où ils sont.
- **Processus enfants liés à Axolithe** (`axolithe-machine::processus`) : sous Windows, chaque programme lancé
  (llama-server, Python, FFmpeg) entre dans un Job Object à lui avec « tuer à la fermeture » ; il est créé suspendu
  et relâché une fois dans son Job : le serveur mort, le système tue l'arbre entier (ffmpeg compris). Sous Linux et
  Mac : l'enfant est lancé par `axolithe garde <pid> -- programme …`, un petit processus du même programme, chef d'un
  groupe neuf, qui surveille le serveur (Linux : `pidfd_open` et `poll` ; Mac : kqueue, `NOTE_EXIT` ; à défaut, son
  parent regardé) et tue le groupe entier s'il disparaît, petits-enfants compris. Pas de `PR_SET_PDEATHSIG` : il suit
  la mort du fil qui a lancé, et laisse les petits-enfants. Partout, quand le programme (ou son gardien) finit, ce
  qu'il a lancé et qui tourne encore est tué. Une commande écrite par le modèle (`Commande::de_l_agent`) est en plus
  suivie, pour que le serveur ne lui réponde pas (§ 3) ; sous Linux, son gardien adopte ce qu'elle détache
  (`PR_SET_CHILD_SUBREAPER`) et le tue à sa fin et à celle du serveur (compilé, jamais essayé). L'arrêt propre arrête d'abord chaque moteur par son protocole, puis
  `SIGTERM` au groupe (que le gardien laisse au programme), puis la force.
- **Clés d'API** (OpenRouter, Claude, Runware, le jeton Hugging Face, le compte ChatGPT) : dans le coffre du système
  (Gestionnaire d'identification Windows, Trousseau Mac, Secret Service Linux), par la bibliothèque `keyring`, sous
  le service « Axolithe ». Sans coffre (un Linux sans Secret Service) : un fichier `cles.json` du dossier des données,
  lisible par l'utilisateur seul (0600), et Paramètres le dit en clair (« Coffre du système indisponible : vos clés
  sont dans un fichier de vos données »). La page n'apprend jamais une clé, seulement qu'il y en a une.
  Les outils de fichiers du modèle (`read`, `grep`, `write`, `edit`, tout ce qui passe par `Workspace::resoudre`)
  refusent `cles.json` et `media-secret` à tous les niveaux d'autorisation (`Dossiers::secrets`). **Une commande, elle,
  peut lire `cles.json` ; et le coffre du système ne l'arrête pas non plus** : sous Windows comme sous Linux, il s'ouvre à
  tout programme du même compte (c'est ainsi que `git` et `gh` y prennent leurs mots de passe). Seul un bac à sable des
  commandes le changerait ; il a été écarté.
  Le coffre de Windows perd des clés quand on y écrit à plusieurs, en répondant « fait » (mesuré le 26/12/2026 : jusqu'à six
  sur huit entre deux fils, une sur cent entre deux programmes). Axolithe y touche donc un seul à la fois, et une clé qui
  change de nom garde son ancienne place jusqu'à ce qu'une séance suivante la retrouve sous le nouveau.
  Le module : `axolithe_core::coffre` (`Coffre`, une entrée par `NomDeCle`), choisi au lancement (`Options::coffre`,
  `AXOLITHE_COFFRE` pour `serve` et `reprendre`) ; les essais prennent un coffre en mémoire (`memoire`), le juge
  `cles.json` de son dossier de travail (`fichier` : la reprise et le serveur sont deux processus), jamais celui
  de l'utilisateur. Les connexions du chat : une entrée pour Claude, une pour OpenRouter (un fournisseur de la liste
  n'a qu'une connexion), une par connexion d'un autre service (`NomDeCle::Connexion(id)`) ; le compte ChatGPT est un
  JSON dans l'entrée `chatgpt`.
- **Fournisseurs distants pour les essais** : le faux fournisseur de § 10 (`axolithe_net::service::faux_fournisseur`),
  le même pour le chat et les créations cloud : `axolithe_distants::adresses` y met Claude sous `/anthropic`, ChatGPT sous
  `/chatgpt`, OpenRouter sous `/openrouter` ; aucun navigateur ne s'ouvre alors.
- **Claude sans sa bibliothèque** : `@anthropic-ai/sdk` est remplacée par les mêmes appels HTTP (mêmes corps, en-têtes
  utiles, réessais) ; une demande qui a pu être comptée n'est jamais renvoyée (ni après une réponse commencée, ni
  après une erreur du réseau une fois la connexion ouverte).

## 3. Les routes

**Toutes les routes d'aujourd'hui gardent leur chemin, leur méthode et la forme de leur JSON** : la page n'en sait
rien. L'inventaire complet (191 routes de `server.mjs`, `lib/voice-routes.mjs`, `lib/model-routes.mjs`,
`lib/cloud/creations.mjs`) est porté en entier (le 15/12), moins les cinq du premier lancement de la page
(`/api/setup`, `/api/setup/python`, `/api/setup/folder`, `/api/shortcut`), parties avec lui : l'installeur le remplace,
et cinq que plus rien n'appelait (25/12 : `/api/gallery/analysis`, `review` et `read`, `/api/resources/read`, `/api/tools/series`) ; leur liste, méthode et chemin, est gardée dans
`axolithe-server/tests/anciennes-routes.txt`, et un essai du serveur vérifie que chacune répond autre chose que 404 (celles
qui agissent hors du dossier de données, une fenêtre, le navigateur, un téléchargement, la relance, et les médias,
dont un fichier absent répond 404 comme un chemin inconnu : leur route est cherchée dans le code). Ce qu'aucune route
ne prend : `ailleurs.rs` (un fichier de la page, ou ce que l'ancien serveur répondait).

| Domaine (fichier) | Crate | Étape | Routes |
|---|---|---|---|
| systeme | server | 1 (8 pour `/api/lifecycle`, `/api/relaunch`) | 5 |
| donnees | store | 2 | 47 |
| machine | machine | 3 | 6 |
| modeles | models | 3 | 20 |
| llama (llama.cpp, LLM conseillé) | models | 3 | 7 |
| moteurs | engines | 4 | 22 |
| creation | create | 5 | 20 |
| cloud (`routes/cloud.rs`, domaine creation) | create | 5 | 13 |
| agent | agent | 6 | 10 |
| distants (`/api/remote/*`) | agent | 6 | 15 |
| medias | media | 7 | 16 |
| installation | setup | 9 | 7 |

Portées à l'étape 1 : `GET /api/bootstrap` (et `?brief=1`), `GET /api/status`, `POST /api/shutdown`, la page.

Ce qui change, décidé :
- Une erreur dit aussi son code : `{"error": "<phrase d'origine>", "code": "<clé>"}` (et `busy`, `stale`, `held`
  comme avant). Le juge ignore `code`.
- Nouvelle route `GET /api/events` (le fil d'événements, § 6).
- Nouvelles routes `GET /api/changements/{conversation}`, `GET …/{reponse}?sens=`, `POST …/{reponse}/remettre` et `/retablir` (§ 7, « Revenir en arrière »).
- La page : toute la page de `public/` d'un type connu (html, js, mjs, css, svg, ico, png, woff2, ttf) est servie,
  `index.html` à `/` seulement, les licences (`.txt`, `.LICENSE`) non ; plus de liste à tenir dans le serveur. Les
  fichiers sont lus au lancement et gardés : la page reste celle du serveur jusqu'à son arrêt.
- `public/app.js` ne fait que brancher : l'état de la page, ses parties (un module par domaine, `axolithe`) et ce qu'elle donne à chaque
  lieu. `public/studio.mjs` fait de même pour le Studio (`studio`, son état dans `etat`). La règle est dans `public/LISEZ-MOI.md`,
  « Les parties de la page » ; `tests/parties.mjs` la tient.
- **Une demande reçue va au bout, même lâchée par sa page, comme avec Node.** hyper abandonne la future d'une demande
  dont la connexion se ferme (page rechargée, fermée), à n'importe quel `.await` : une création restait « checking »
  en tenant la carte, un export perdait son film. Chaque demande est donc traitée dans sa propre tâche
  (`serveur::service_jusqu_au_bout`), que la connexion attend ; l'arrêt du serveur attend ces tâches (au plus 30 s),
  après avoir arrêté le travail. Une réponse en flux (`/api/events`, `/api/lifecycle`, un média) rend la main dès ses
  en-têtes : son corps s'arrête avec la connexion. Seules les routes que l'ancien serveur arrêtait au départ de leur
  page (`res.once('close', …)`) s'arrêtent encore avec elle : `LACHEES_AVEC_LEUR_PAGE` (la fenêtre de choix d'un
  fichier, la dictée et son aperçu, le guide d'une maquette, `/api/chat`, `/api/context`, la baguette, les mots et le plan d'une
  bobine, « Animer »). Une nouvelle route de ce genre s'y ajoute.
- `GET` prend aussi `HEAD` (axum) : `HEAD /api/bootstrap` répond 200 là où Node répondait 401 ou 405.
- `installationId` : l'empreinte du dossier des données (et non plus du dossier du programme) ; `sourceRevision` :
  celle de la version et des fichiers de la page.
- `/api/bootstrap` sur une base neuve : les réglages par défaut d'aujourd'hui, `models: []`, `warning: ""`.
- Les mises à jour (`/api/updates*`, mêmes formes) : un manifeste de canal signé (Ed25519, clé publique dans
  `axolithe-setup/cle-publique.txt`) lu sur la branche `canal` du dépôt, plus `main` ; la version installée à côté pendant
  qu'Axolithe continue, le redémarrage quand plus rien ne tourne (`waiting`, puis `ready` : la page donne ce qui est
  ouvert), la bascule par le lanceur, retour à la précédente si elle ne répond pas avec sa version et son jeton
  (`updateNonce`), ou si rien n'a pu se faire. Un
  programme qui n'a pas été installé par l'installeur ne se met pas à jour (`available: false`).

**Une commande du modèle ne parle pas au serveur** (`axolithe-server/src/client.rs`, `axolithe-machine/src/processus/agent.rs`).
« Tout autoriser » vaut pour les commandes et les fichiers, ni pour les accords ni pour l'argent. Tant qu'une commande
tourne, chaque connexion qui demande quelque chose sous `/api/` (`bootstrap` compris) est rapportée à son programme par le
système, une fois par connexion : la table TCP et le Job de la commande (Windows), `/proc` et les descendants de son
gardien (Linux, compilé, jamais essayé). Dans l'arbre d'une commande, même détaché, même avec la clé : 403. Si le système
ne nomme personne deux fois de suite, seul ce qui donne la clé, un droit, un service ou une création est refusé. Un
en-tête n'y compte pas : une commande écrit ceux qu'elle veut. Aucune commande en cours : rien n'est cherché.
Un programme laissé en marche (§ 7) est une commande jusqu'à sa fin : la règle dure autant que lui. Mesuré le 24/12
(Windows, sans optimisation) : 0,17 ms par connexion, pour un programme ou huit ; 4 ms avec 4 000 connexions ouvertes ;
rien au repos.
- La table TCP nomme qui a ouvert la connexion, même fini : une commande ouvrait la sienne, la léguait à un autre de ses
  programmes et finissait ; l'héritier passait pour un inconnu et recevait la clé (essayé le 24/12). Un propriétaire ne
  compte donc que s'il vit et s'il est né avant la connexion ; sinon, elle est à la commande. Né « plus tard que maintenant »,
  c'est l'horloge du système qui a reculé : il compte. Un service dont le système ne laisse rien lire est dans le doute.
- La clé ne se donne qu'à `127.0.0.1`, d'où Axolithe ouvre toujours sa page ; `http://localhost:<port>/` y renvoie. Au nom de
  `localhost`, un programme peut écouter sur `[::1]` au port d'Axolithe, y servir sa page, puis se taire : pour le navigateur,
  c'est le même site, et cette page, restée ouverte même après lui, lirait la clé. (À `127.0.0.1`, Windows lui refuse ce port.)

Ce qu'un programme du même compte peut toujours faire, commande du modèle comprise :
- demander le travail à un programme qu'elle n'a pas lancé, donc hors de son arbre : WMI, une tâche planifiée,
  l'explorateur, `systemd-run --user`, un conteneur, un navigateur déjà ouvert et pilotable ; sous Linux, tuer son gardien ;
- lire la mémoire d'Axolithe ou de sa fenêtre, y simuler des clics, changer ses fichiers (sa base, sa page) ;
- lire les clés des services (§ 2) et dépenser chez eux sans passer par Axolithe.
Mac : non couvert, une commande y prend encore la clé de session. Rien ne remplace donc de relire une commande.

**La protection, portée telle quelle** (`axolithe-server/src/securite.rs`, même ordre) : `Host` est
`127.0.0.1:<port>` ou `localhost:<port>` (403 « Hôte refusé. » ; la clé, à la première seulement) ; une `Origin` donnée est l'une des deux adresses
(403) ; `Sec-Fetch-Site: cross-site` refusé (403) ; sous `/api/`, sauf `GET /api/bootstrap`, la clé de la page
`Authorization: Bearer <jeton>` (64 hexadécimaux tirés à chaque lancement, comparés en temps constant ; 401 « Accès
refusé. Rechargez la page. ») ; les adresses des médias signées `?key=` = HMAC-SHA256(`media-secret`, `id/partie`)
(`cle_media`, même formule, même fichier de secret, 401 « Accès refusé. »). En-têtes de toute réponse :
`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, la même `Content-Security-Policy`,
`Cache-Control: no-store` sauf si la route en dit un autre (les médias immuables : `private, max-age=31536000,
immutable`). Limites, reprises de server.mjs : JSON 20 Mo (40 Mo pour `/api/updates/install`), pièce jointe 64 Mo,
vignette 400 Ko, dictée `DICTATION_BYTES`, guide `GUIDE_MOST_BYTES`, référence 64 Mo par image et 512 Mo par vidéo.

## 4. La base

Un fichier, `axolithe.sqlite`, dans le dossier des données. WAL, `synchronous = FULL`, clés étrangères, attente de
5 s. `secure_delete`, et le journal vidé après ce qui s'efface (`effacement::finir`) : les mots effacés quittent
le fichier. Le format est `PRAGMA user_version` ; `axolithe-store/migrations/NNNN.sql`, une par format, chacune dans une
transaction (ratée : la base reste au format d'avant). **Avant toute migration d'une base qui a déjà un format, une
copie entière** (`axolithe.sqlite.format-<n>.sauvegarde`, API de sauvegarde de SQLite). Une base d'un format plus
récent que le programme est laissée telle quelle (erreur `base-trop-recente`). **Jusqu'à la première version livrée,
`0001.sql` se corrige sur place** (aucune base réelle n'existe) ; ensuite, tout changement est une nouvelle migration.

Le format 1 (`migrations/0001.sql`, commenté table par table) : `reglages` (un objet JSON par clé, un ancien
fichier de réglages = une ligne), `projets` (avec `inbox`), `conversations` (titre, nommée par qui, révision,
corbeille), `messages` (**chaque message dans sa forme JSON exacte**, par rang), `versions_conversation` (partie au
format 17), `journal` (history-journal), `creations` et `sorties` (un
« run » et ses sorties à leur rang, jamais redonné ; numéro de prise, favori, avis, corbeille des prises),
`compteurs_prises` et `prises_effacees`, `references_projet` et `compteurs_references` (un numéro n'est jamais redonné),
`bobines` (leur texte JSON exact, une ligne par copie mise de côté) et `distribution` (un membre par ligne, à son rang),
`vignettes` (version, couleurs), `tours` (§ 7), `reprises`, `depenses_cloud` (le registre des dépenses des créations cloud : une
ligne JSON par création, écrite avant l'envoi, réglée après). Dates : texte ISO 8601 UTC à la milliseconde.

Le format 2 (`migrations/0002.sql`, 20/12/2026) : `projets.workspace`, le dossier que l'agent lit et modifie pour toutes
les conversations du projet (NULL : tout l'ordinateur), repris du réglage `agent` (`workspaces`), qui ne le garde plus.
Le format 3 (`migrations/0003.sql`) : `accords`, ce qui est retenu pour un projet par « Toujours autoriser » (une commande
exacte, écrire hors du Workspace, écrire sur tout l'ordinateur sans Workspace), oublié quand son Workspace change ou
qu'il est retiré ; jamais repris d'un autre dossier.

Le format 4 (`migrations/0004.sql`, 21/12/2026) : `arrivees`, la boîte d'arrivée de chaque conversation (ci-dessous,
§ 7) ; jamais reprise d'un autre dossier, vidée avec sa conversation.

Le format 6 (`migrations/0006.sql`, 21/12/2026) : les Autorisations. `accords` prend trois genres de plus (lire hors du
Workspace, lire sur tout l'ordinateur, écrire dans le Workspace), ses lignes gardées ; l'ancien réglage général
`accords` du réglage `agent` devient, une fois, un niveau par fournisseur connu (`niveaux`, § 7, l'agent).

Le format 7 (`migrations/0007.sql`, 21/12/2026) : lire une page du web. `accords` prend le genre `site` (« Toujours
autoriser » un site pour le projet, son hôte gardé dans `commande`), ses lignes gardées.

Le format 8 (`migrations/0008.sql`, 21/12/2026) : chercher sur le web. `accords` prend le genre `recherche` (« Toujours
autoriser les recherches », demandé au niveau « Toujours demander » seulement), ses lignes gardées.

Le format 10 (`migrations/0010.sql`, 22/12/2026) : `traces`, une création lancée à la main (Studio, Bobine) du départ à sa
ligne dans la conversation (`trace` de `POST /api/tools/execute`, `routes/traces.rs`). Le serveur écrit lui-même la ligne,
l'appel et son résultat, réussie ou ratée, page fermée ou Axolithe relancé ; arrêtée par l'utilisateur, rien.

Le format 11 (`migrations/0011.sql`, 22/12/2026) : `file_creations` et `file_pause`, la file des créations de la carte
(`axolithe-store/src/file_creations.rs`, `routes/file.rs`). Une ligne par création : `attend`, `encours`, `echec` ; un film
prend une place. `routes/file/pompe.rs` les fait partir l'une après l'autre. Le départ est écrit AVANT de partir, avec
l'appel sous lequel la prise sera rangée : au lancement, cet appel retrouve la prise faite, sinon la création repart ;
coupée deux fois (`DEPARTS_COUPES`), elle est dite `echec`. Une création du Chat y tient un billet en mémoire
(`routes/file/billets.rs`), son tour l'attend. Jamais de création cloud. Rien ne part tant qu'une réponse du Chat a besoin
de la même carte (`Boucle::une_reponse_avance`) : un message n'attend que la création déjà commencée. Celle dont la
conversation reçoit un message en l'attendant devient une ligne de la file (`routes/file/chat.rs`) ; son résultat prend
dans la conversation la place de `queued`.

Le format 12 (`migrations/0012.sql`, 22/12/2026) : un accord retenu peut se limiter à un dossier hors du Workspace
(`lecture-dossier`, `ecriture-dossier`), son chemin réel gardé à la place de la commande. Ceux d'avant, valables partout,
sont gardés et honorés.
Le format 13 (`migrations/0013.sql`, 24/12/2026) : `programmes`, ceux que l'agent laisse tourner (§ 7) ; la boîte d'arrivée
prend l'origine `programme`, l'avis de leur fin.
Le format 14 (`migrations/0014.sql`, 24/12/2026) : `lectures` et `fichiers_lus`, la même question posée à chaque fichier (§ 7) ; parties
avec leur conversation.
Le format 15 (`migrations/0015.sql`, 25/12/2026) : la mémoire (§ 7). `souvenirs`, une ligne par chose dite ; `rappels`, ce que le
modèle en a lu dans une conversation, tel quel et avec quel message ; `a_retenir`, les messages où il reste à chercher. Rien n'en
est copié dans les messages.

Le format 16 (`migrations/0016.sql`, 25/12/2026) : retrouver une ancienne conversation (`axolithe-store/src/recherche.rs`, § 7). `passages` :
un par échange, au numéro qui ne change jamais ; `passages_mots` : leurs mots, un index FTS5 dont `rowid` est
`(fiche << 20) | echange`, pour compter les conversations d'un mot sans rien lire d'autre. `ecrire_messages` les suit dans sa
transaction ; des déclencheurs en retirent une conversation effacée ou un sous-agent, et `secure-delete` leurs mots du fichier. La
corbeille y reste, écartée à la recherche. `passages_a_faire` : celles d'avant, remplies en fond au lancement
(`routes/recherche.rs`). `indices` : celles dites au modèle avec un message. `accords` accepte `conversations`.
Le format 18 (`migrations/0018.sql`, 26/12/2026) : une bobine n'est à aucun projet. Son identifiant la dit seul ; deux de même
identifiant dans deux projets : la dernière changée le garde, l'autre en reçoit un, dit aussi dans son texte et dans la file
(`bobines/d_avant.rs`). Elle montre des prises de tous les projets, et rien de ce qui arrive à un projet ne la change. Ce qui se
crée depuis elle va dans la conversation et le projet où l'on est au clic, écrits dans la ligne de la file. Une prise d'un autre
projet que celui où l'on est dit son nom : « Prise 12 (Le renard) ». Le modèle la lit sous un numéro d'emprunt, au-dessus de
1 000, rendu avant tout ce que l'utilisateur lit (`axolithe-agent/src/passages/arrangeur/ailleurs.rs`) ; une bobine du seul projet
où l'on est lui est dite comme avant, octet pour octet.

Le format 17 (`migrations/0017.sql`, 26/12/2026) : `versions_conversation` part, un message modifié n'a jamais existé.
`programmes.orphelin` : la réponse qui l'avait lancé est partie pendant qu'il tournait, sa ligne part avec sa fin.

Un GGUF que le moteur ne lit pas se convertit à côté de l'original (`axolithe-models/src/conversion.rs`,
`routes/conversion.rs`) : `runner/convert.py` dans une commande à part, sur le processeur, écrit sous un nom de travail, relu,
puis nommé. `conversion.json` dit au lancement ce qu'un arrêt a laissé, pour l'effacer.

Un film du Chat (`film: true` dans `POST /api/tours`) est écrit par le serveur (`routes/film.rs`) : la réponse du passage
de l'arrangeur est lue au fil de l'eau (`arrangeur/au_fil.rs`), un plan écrit en entier est posé dans la bobine
(`axolithe-agent/src/film/plans.rs`) puis annoncé. Le serveur et la page écrivent dans la même bobine : `bobines::changer`
relit et écrit en une transaction, la page enregistre avec la `revision` lue (409 `bobine-changee-depuis`). Une bobine que la
page n'a pas pu garder reste à l'écran (24/12) ; changer de projet ne la quitte pas.

Ce que les transactions remplacent : les écritures en file (`pending`, `historySaves`), les fichiers réécrits en
entier, les copies `.prev`, les fichiers abîmés réparés à la lecture. Une conversation se lit et s'écrit en une
transaction ; la révision protège toujours contre l'onglet qui écrit sur une copie périmée (409 `stale`), et qui ne dit pas la
sienne peut ajouter des messages, jamais en retirer. Seuls ses messages changés s'écrivent (24/12) : une réponse l'enregistre à
chaque pas, et une longue se réécrivait en entier.

**La reprise de l'ancien dossier** : règles dans `axolithe-store/src/reprise/mod.rs` (jamais modifié, médias copiés et
non déplacés ni liés, AVANT la base et hors de sa transaction, place du disque vérifiée, nom temporaire puis
renommage ; puis les fiches en une transaction dans une base neuve ; messages au caractère près, rapport de ce qui est
écarté, numéros des prises gardés, clés vers le coffre). Chaque partie a `medias(ancien, cible, rapport)` et
`reprendre(transaction, ancien, cible, rapport)`. `axolithe reprendre <ancien> --data-dir <données>` la lance.

**Corbeilles** : une conversation à la corbeille garde ses pièces jointes à leur place (`history/<id>/`) et ses prises ;
seule sa ligne change. Les pièces jointes d'une conversation jamais enregistrée sont effacées 30 jours après leur
dernier fichier. Une prise de la corbeille des prises garde sa ligne de sortie, marquée de son lot (`corbeille_lot`).
Une page qui enregistre encore une conversation à la corbeille l'en sort, comme rendue (`corbeille::enregistrer`), même si sa
copie est périmée et qu'elle doit la relire : ses sous-agents, son projet, sa révision qui continue. Ce qui a attendu 30 jours, bobines comprises, part au lancement et toutes les
six heures (`passer_les_corbeilles`). Ce qu'elle attendait de la file attend avec elle (`file_creations::toutes`).
Effacée, elle n'est plus nommée dans aucune table (`corbeille/essais.rs` les regarde toutes ; une neuve s'y ajoute).

**Ce qui s'efface pour de bon** (26/12, `effacement.rs`) ne laisse rien. Une transaction marque ce qui est à faire hors de la base
(`pour_de_bon`, `messages_partis`), `finir` le fait une fois écrite, et chaque passage des corbeilles reprend ce que Windows tenait :
- Les copies de la base partent toutes (`effacement/copies.rs`), et d'elles-mêmes après 30 jours. Une seule attend : `avant-<version>`
  tant que cette version n'a pas été vue marcher (`update-status.json`) ; le serveur l'efface dès qu'elle l'est.
- Une autre conversation qui l'avait retrouvée (`recherche/citations.rs`) garde sa réponse ; le résultat de `recall` ne garde que
  les passages dont le numéro est celui d'une autre, avec une mention en anglais, et son étape dit « conversation effacée ». Sa
  révision monte : une page qui la tient la relit.
- Ses souvenirs partent tous quand l'utilisateur l'efface ; après ses 30 jours, ceux qui valent ailleurs restent, sans elle.
- « Modifier » et « Régénérer » effacent de même ce que les messages partis avaient laissé (`conversations/partis.rs`), copies de la
  base exceptées : souvenirs du message, sous-agents, programmes, lectures, versions de maquettes, contenus gardés pour revenir en
  arrière, pièces jointes, résultats entiers, étapes des tours. Un souvenir qu'ils avaient remplacé revient. Restent les créations
  et les fichiers de l'utilisateur. Le journal n'en dit que le nombre.
- La preuve (`effacement/mot_rare.rs`) : un mot posé partout, cherché octet par octet dans tout le dossier des données. Une table ou
  une entrée neuve y porte le mot, ou dit pourquoi elle ne le portera jamais.

## 5. La file de travail

`axolithe_core::file` : une seule pièce sait ce qui tourne et ce qui attend. Un travail (`Genre`) demande des lieux
(`Lieu` : `Carte(n)`, `Processeur`, `Encodage`, `ModeleChat`, `MoteurCreation`, `ChoixFichier`, `Application`), chacun en
partage ou seul. Deux travaux qui se gênent ne tournent pas ensemble ; ceux qui attendent sont servis par rang, puis dans
l'ordre d'arrivée (un travail qui attend n'est jamais doublé par un autre de son rang). `Politique::SiLibre` refuse aussitôt en nommant qui tient la place (les « en cours,
attendez » d'aujourd'hui, avec leur phrase d'origine choisie par la route) ; `Politique::Attendre` prend son tour.

**Le rang et les cases (24/12).** Une demande dit pour qui elle est (`Demande::de_rang`) : `Utilisateur`, ce qu'il attend (d'office) ;
`Agent`, un sous-agent, que la réponse qui l'a lancé dure encore ou non ; `Fond`, ce qui sait se refaire (un fichier lu, un titre, la question de la mémoire).
- Le modèle de chat a des cases numérotées, une par réponse qu'il écrit à la fois, et toute demande qui lui est faite en prend une
  (`tours::cases_du_chat`, `Acces::Parmi`). Celui de cet ordinateur en a `Moteur::places()` ; un modèle distant, autant que sa cadence.
  Dès qu'il y en a deux, une reste au rang `Utilisateur` : s'il n'en tient aucune, personne d'autre ne prend celle où il est passé en
  dernier (la 0 avant cela). Un message a toujours où se mettre, sa conversation ne se relit pas, et en ligne il ne fait pas payer deux
  fois le fichier qu'il aurait interrompu.
- Parmi les cases libres auxquelles son rang a droit, une demande prend celle qu'elle avait si personne n'y est passé (`Demande::de`),
  sinon une qui n'a servi à personne, sinon celle qui a servi il y a le plus longtemps. (Glimmer, 24/12 : sa place prise par une
  conversation neuve, une de 9 500 jetons attendait son premier mot 33,7 s.)
- Rien ne coupe une réponse commencée ; à une case comme à plusieurs, celle qui se libère va d'abord à ce que l'utilisateur attend.
- Le fond ne retient que le fond : dès qu'un autre veut sa place, il reçoit son signal d'arrêt et la rend, et l'autre l'attend même
  en `SiLibre`. Il n'en est pas rendu plus qu'il n'en est attendu.
- `Seul` (une création, un changement de modèle) attend toutes les cases.
- La case va jusqu'au moteur de cet ordinateur (`id_slot`, à deux places et plus) : ce qu'une conversation a déjà lu y est (mesuré
  avec b13689). Rouvert, ses places sont vides : la file l'oublie (`File::vider`), sauf celle de la conversation rendue après une
  création, où l'utilisateur a parlé en dernier (`File::derniere_conversation`, `llama/reprise.rs`).
- **La réserve commune se compte avant chaque départ (26/12, `llama/reserve`).** Les places se partagent une réserve de jetons.
  Pleine, llama.cpp jette une conversation au repos, ou met la demande la plus récente en pause et retient toutes les autres : ce qu'il
  avait lu est relu (le 25/12, une conversation et trois sous-agents : 840 000 jetons relus pour 390 000 utiles). Une demande
  part donc quand ce qu'elle lira et écrira tient (`Moteur::preparer_la_place`, qui rend un `Depart` à garder jusqu'à la fin).
  - Sinon, la conversation au repos depuis le plus longtemps est rangée en mémoire vive, celle de l'utilisateur en dernier : une
    demande d'un jeton à sa place, et le moteur garde ce qui y était (`--cache-ram`). Elle revient seule, à n'importe quelle place.
  - La mémoire vive : ce qui en est libre à l'ouverture, moins 4 Gio ou un huitième, la moitié de toute au plus. Le moteur en a un peu
    plus, de quoi échanger deux conversations. Ce qu'il y garde est mesuré, pas calculé : ses points de reprise pèsent autant que la conversation (Glimmer, 80 000 jetons : 2 080 Mio, dont 944).
  - Elle manque : les agents travaillent moins à la fois. Un sous-agent qui commence attend, avant de prendre une case, qu'elle tienne une
    conversation de plus (`Modeles::accueillir`). N'est effacé que ce que personne ne reprendra : un sous-agent qui a rendu son travail
    (`Modeles::congedier`), une conversation délaissée depuis une heure. Deux exceptions : l'utilisateur n'attend pas, un agent au repos
    s'en va pour lui ; et si rien n'avance depuis dix secondes, la plus ancienne au repos s'en va.
  - Les agents laissent à l'utilisateur de quoi dire son prochain message. Le fond ne range que ce qui dort depuis deux minutes ; une
    petite question (un titre, un souvenir : 8 192 jetons au plus) range qui se repose, et n'efface personne.
  - Une conversation rangée qui revient ne reçoit pas le début commun (`debut.rs`) : le moteur ne la reconnaîtrait plus.
- Ce qui se prépare pour toutes les conversations (`Genre::Debut`, en fond) ne prend qu'une case qui n'a servi à personne, et la laisse
  telle (`Acces::Neuve`) ; qui y serait allé la prend aussitôt, avec ce que le modèle y a déjà lu.

Une place est rendue quand elle est lâchée, ou quand la demande qui attendait est abandonnée. Un travail annulable
reçoit son signal (`Annulation`) ; un travail qui attend quitte la file. Tout travail tient `Application` en
partage : l'arrêt et la mise à jour la prennent seuls. Chaque changement est dit sur le fil (`file`). Les étapes
ajoutent les lieux et les genres dont elles ont besoin.

Les verrous de server.mjs et ce qu'ils deviennent :

| Aujourd'hui | Ce qu'il protège | Demain |
|---|---|---|
| `runtime.active`, `gpuBlocked` | la carte pendant une création (et rendue après) | `Creation` : `Carte(c)` seul + `MoteurCreation` seul, annulable ; la place est gardée jusqu'à la carte rendue |
| `chat.busy`, `activeRequest`, `holdChat` | une réponse à la fois du modèle de chat (et la baguette, un plan, une bobine) | `ReponseChat`, `DemandeChat` : une case de `ModeleChat` (ci-dessus). La cadence d'un modèle distant (21/12, `axolithe_distants::cadence`) : 4 au départ, une de moins par refus 429, une de plus après 20 réponses, entre 1 et 8 ; un 429 redemande la même réponse, trois fois au plus. Pendant une création (21/12) : une création qui décharge le modèle de chat local prend aussi `ModeleChat` (après la réponse en cours, jamais coupée) jusqu'au modèle rendu ; les réponses attendent avant leur passage (`conduite/pause.rs`, étape « Attend · la fin de la création ») et reprennent seules ; un modèle distant ou à part répond |
| `engine.state` loading/stopping, `modelOperation` | un modèle de chat qui change | `ChargementModeleChat` : `ModeleChat` seul |
| `exporting` | un film assemblé par le moteur | `ExportBobine` : `Encodage` seul, annulable. FFmpeg écrit en fond, à la plus basse priorité ; les fichiers des bobines attendent la fin d'une création et s'arrêtent quand une commence (comme `ReelExports`). Au-delà de quatre plans, un film est fait par morceaux versés dans un seul encodeur (`ffmpeg/relais.rs`, 24/12) : la même image à l'octet près, environ 1 Go pour 200 plans au lieu de 4 avec FFmpeg 8.1 et de 19 avec 7.0. Son fichier dit ses couleurs, celles qu'un lecteur devine pour sa hauteur |
| `filmTurn` | un film de prise lu à la fois | `LectureFilm` : `Processeur` seul. **Décidé à l'étape 7 : une lecture n'attend jamais derrière un export.** Elle dure quelques secondes et la piste de la Bobine l'attend pour se dessiner ; un export peut durer des minutes. Aujourd'hui déjà, `filmTurn` et le Python des exports (`cpuEncoder`) tournaient ensemble. D'où deux lieux : `Processeur` (les lectures) et `Encodage` (les exports) |
| `dictation.busy`, `voice.busy` | une dictée, une voix ; la carte pendant une création | `Dictee`, `Voix` : `Lieu::Dictee` ou `Lieu::Voix` seul (une à la fois, en attendant son tour), et `Carte(c)` seul **le temps de se charger sur la carte seulement**, demandé en `SiLibre` (voir plus bas) |
| `pickingFile` | une fenêtre de choix à la fois | `ChoixFichier` : `ChoixFichier` seul |
| `llamaInstalling`, `resources.busy` | une installation, une référence importée, que la relance ne coupe pas | leur genre, `Application` en partage (l'arrêt les attend) |
| `savingSettings`, `saving`, `savingGeneration`, `savingPreferences` | un fichier de réglages écrit par une demande à la fois | transactions ; plus de 409. Reste : changer les réglages du modèle pendant qu'il charge → `ModeleChat` |
| `clearingHistory`, `disablingHistory`, `persistingGallery`, `binTurns`, `historySaves` | l'historique écrit à moitié | transactions (une suppression de projet, une purge : une transaction) ; plus de 409 |
| `applyingUpdate`, `closing`, `relaunching`, `leaving` | rien ne commence pendant un arrêt | `Arret`, `MiseAJour`, `Relance` : `Application` seul, puis `File::fermer` |

Ce que l'étape 4 en a fait (moteurs) : `ChargementModeleChat` est un *changement* de modèle (`/api/config`, la mise en
service d'un build) ; un démarrage (`/api/start`) ne prend pas la file, l'état du moteur refuse un second démarrage
comme avant, et un arrêt ou une création peut le couper. Une réponse en cours se lit dans la file, jamais dans le moteur
(le `busy` de `/api/status` ne vaut que pour un modèle distant). Une création (`Creation`, `Carte(c)` seul) appelle
`Moteurs::ceder_la_carte` (le modèle de chat, la dictée et la voix qui y tournent s'arrêtent, dans les cas d'avant)
puis `reprendre_la_carte` ; la voix refuse de parler tant qu'une création tient la carte.

La dictée et la voix (étape 5, `axolithe-engines::place`) : une dictée ou une réplique prend son tour (`Lieu::Dictee`,
`Lieu::Voix` seuls, en attendant) ; se charger sur la carte demande `Carte(c)` seul en `SiLibre`, jamais en attente :
prise, la dictée tourne au processeur et la voix refuse avec sa phrase. Une création qui arrive pendant un tel chargement
l'attend (seul cas où elle prend sa place en `Attendre`), puis la dictée lui rend sa carte.

**La dictée trouve sa place seule, sans réglage** (Léo, 23/12 ; `axolithe_machine::affectation::dictee`,
`dictee/automatique.rs`, `dictee/ecart.rs`, `routes/cartes/dictee.rs`) : au premier clic, la carte la plus libre si le
modèle y tient avec sa marge (un gibioctet, ou le dixième d'une grande carte), hors celle d'une création et celle où le
modèle de chat s'ouvre ; sinon le processeur, sans un mot. Elle est l'invitée de cette carte : elle en part pour une
création, pour le modèle de chat qui s'ouvre (avant que sa place soit comptée) et quand la marge manque (regardée toutes
les 20 s). **Rien ne la garde au processeur** : chaque premier clic redemande, même quand elle y est prête ; au second, elle
s'écrit là où elle est. Une carte qui l'a refusée est redemandée cinq minutes après, ou dès que sa place libre a changé ; une
carte moins rapide que le processeur (celle d'un petit portable), une heure après. Sans dictée, elle garde sa carte 30
minutes, le processeur 5. nvidia-smi dit la place ; sans lui (AMD, Intel, Mac), `llama-server --list-devices`, et la carte
choisie passe par `LLAMA_ARG_DEVICE` ; cette place-là ne se relit pas pendant qu'elle y est : 5 minutes aussi.

Les mots pendant qu'on parle (`axolithe-engines::dictee::direct`, `POST /api/dictation/live`) ne se montrent que quand la
dictée tourne sur la carte : au processeur, le texte final les attendait. Ils ne passent pas par la file :
un passage ne part que si le moteur est prêt et libre, et il est lâché dès que le texte final, une création ou l'arrêt
demande le moteur (`allure::Priorite`). La page renvoie le son de la fenêtre et la suite reçue : rien n'est gardé ici.
Le texte écrit dans la case reste celui de `/api/dictation/transcribe`, sur tout le son.

Plusieurs cartes (Paramètres › Application › Cartes graphiques ; un ordinateur d'une carte ou sans se comporte comme
avant, à l'octet ; seule la carte d'un modèle de chat dense est lue, pour sa marge) :
- **Chaque création choisit sa carte** (23/12, `axolithe_machine::affectation::creation`, `routes/cartes/creation.rs`) : celle
  choisie à la main ; sinon, pour une image ou un son, une carte que le modèle de chat ouvert n'utilise pas, si elle garde
  au moins un tiers du modèle à côté de la place du calcul ; sinon la plus grande. Le moteur Python n'en voit qu'une : il
  en change en redémarrant (`MoteurPython::prendre_sa_carte`, 1,3 s mesuré), jamais sous un travail. Entre deux
  créations il attend là où une image se ferait : il y va dès que le modèle de chat s'ouvre ou se ferme
  (`suivre_le_chat`), et avant que celui-ci ne revienne d'une vidéo (`laisser_la_place`). Une création que cette carte
  ne tient pas est refaite d'elle-même sur la plus grande (`passer_sur_la_plus_grande`). Le moteur lancé sur la petite
  connaît la plus grande (`AXOLITHE_LARGEST_CARD`) : ce qu'il dit pouvoir faire se compte sur elle.
- **Le modèle de chat reste sur sa carte** pendant une création faite sur une autre (`chat_a_part`), quand il y est
  entier (`Pose::entier`), ou quand sa part en mémoire vive est à lui (`Pose::reserve`) et que ce qui en reste libre suffit
  à la création. Entier : par le compte d'Axolithe, ou, pour un modèle ordinaire seul sur une carte, quand ses fichiers
  (chaque morceau et le projecteur) tiennent dans la mémoire libre de sa carte lue à son lancement, et que son moteur
  le dit : « offloaded N/N layers to GPU » s'il l'écrit encore, sinon le compte fait par ce moteur avant l'ouverture
  (`llama/retenues.rs`). Le Studio qui s'ouvre le laisse alors (`/api/studio/release`), et son redémarrage ne vide
  pas la carte de la génération (`demarrer_le_chat`).
- **Les réponses pendant une création** (21/12) : `POST /api/tours` ne refuse plus (`boucle-generation-gpu` reste à
  `/api/chat`). `Modeles::creation_tient_le_chat` (`cartes::creation_tient_le_chat` : une création d'ici, pas une
  payante, un modèle local, pas à part) : vrai, la réponse attend sa fin au début et avant chaque passage, en le
  disant, puis attend le modèle rendu (`modele_rendu`, comme après sa propre création). La création, elle, prend `ModeleChat` avant de décharger
  le modèle (`place_du_chat`, `axolithe-create`) : la réponse qui s'écrit finit d'abord. Le résultat d'une création de la
  file finie pendant la réponse n'est écrit dans la conversation qu'à la fin de celle-ci ; dans la demande au modèle, il
  remplace déjà « elle attend son tour » (`Creations::resultats_arrives`, `routes/traces/arrives.rs`, 23/12). Un message écrit pendant
  la création de sa propre conversation a sa réponse tout de suite quand le modèle reste ouvert (`Modeles::repond_pendant_une_creation`) :
  son tour la laisse à la file en chemin (`PlaceEnFile::confier` avec son travail, une ligne `encours`), finit, et la `pompe` la suit
  jusqu'à sa fin. Sinon, ou si la file ne la prend pas, il attend dans la boîte ; toujours pour un personnage, un sous-agent et une
  création payante. Une seconde création
  demandée par `/api/tools/execute` reste refusée (`OperationGpuEnCours`) ; par la file ou le Chat, elle attend son tour.
- La mémoire qui manque est dite pour tout modèle (`moteur-memoire-carte`, « choisissez une autre carte » avec
  plusieurs) ; la relance avec plus de modèle sur le processeur reste pour les modèles qu'Axolithe compte.
- **La température d'un modèle local** (`axolithe-models/src/reglages.rs`, 24/12) : « Automatique », celle que ses auteurs conseillent
  (`profils::temperature_automatique`), sinon 0,7 ; ou celle de l'utilisateur, de 0 à 2. Elle vaut pour ce qu'il écrit dans une
  conversation (réponses, sous-agents, résumé) ; un titre, un prompt du Studio gardent la leur. Elle part avec chaque demande : la
  changer ne rouvre pas le modèle, et se fait pendant qu'il tourne.
- **Deviner les mots suivants (MTP), en Automatique** (`llama/devine.rs`) : essayé un lancement sur deux, sans lancement
  en plus et seulement quand le modèle reste entier sur ses cartes. Gardé si les réponses de cet ordinateur
  (`moteur-constats.json`) prouvent au moins 5 % de temps gagné, lecture comprise ; dès huit réponses quand il en fait gagner
  20 %. Retiré dès qu'il fait perdre du temps, que le moteur le refuse ou s'arrête. Rien n'en est dit.
- **Un fichier DFLASH posé à côté d'un modèle** (`gguf/dflash.rs`, 24/12) suit le même réglage, avant la tête MTP. Il est là
  exprès : en Automatique, il sert dès le premier lancement de chaque réglage (25/12), et se retire s'il devine presque
  toujours à côté, ou si le modèle a déjà été plus rapide sans lui. Reconnu à son en-tête (même largeur, couches lues que le
  modèle a), son nom départage. Sa place compte dans le placement ; le modèle n'y perd jamais d'être entier sur la carte. Il
  fait tomber le moteur : ce llama.cpp ne l'essaie plus, à aucun réglage, même sur « Toujours » (c'est alors dit) ; en pleine
  réponse, le modèle se rouvre sans lui et la même réponse se refait (`Modeles::tombe_en_devinant`).
- **Automatique suit les choix faits à la main** (`axolithe_machine::cartes::placement` et son jumeau
  `public/graphics-cards.mjs`) : le LLM se place par rapport à la génération en vigueur ; la génération passe d'abord (la plus grande carte qui peut générer).
- Un autre choix pour la génération pendant que son moteur démarre est appliqué une fois le démarrage fini.
- Le relevé des cartes réussi (ou nvidia-smi absent) est gardé pour la session ; raté (pas de réponse à temps), il
  est refait à la demande suivante, au plus une fois toutes les 30 s (`axolithe_machine::direct::Releve`).
- Un modèle d'un autre service (24/12) : `POST /api/remote/choice` avec son `id`, pris avec son service en une seule demande.
  Le service ne répond pas, ou ne le propose pas : le chat garde celui qu'il avait. De même un modèle de cet ordinateur pendant qu'un
  service répond : `POST /api/models/select` avec `chat: true`, les deux ou rien.
- Un modèle distant choisi : le modèle local ne démarre pas avec l'application, et une création ne le fait ni partir
  ni revenir (`ChatDuServeur::local`).

## 6. Le fil d'événements

`GET /api/events` (clé de la page, lu par `fetch` comme `/api/chat`) : un flux `text/event-stream`. D'abord
`event: bonjour` avec `{"lancement": "<uuid>", "dernier": <n>}`, puis chaque événement `id: <numéro>`,
`event: <genre>`, `data: <JSON>`. Les numéros se suivent depuis 1 à chaque lancement ; le fil garde les 1 024
derniers. La page qui revient donne le dernier vu (`Last-Event-ID` ou `?depuis=`) et reçoit ce qu'elle a manqué ;
trop ancien, d'un autre lancement (un `lancement` changé) ou perdu en route : `event: trou`, elle relit tout
(`/api/bootstrap`, les listes) puis suit. Un commentaire `: keepalive` toutes les 15 s. Le flux finit à l'arrêt.

Genres d'aujourd'hui : `etat` (ce que `/api/status` répond, au lancement puis à chaque changement). Chaque étape ajoute les siens (`conversation`, `prise`, `telechargement`, `tour`…), nommés en kebab-case.
`lecture` : une lecture (§ 7), telle que `GET /api/lectures` la dit, trois fois par seconde au plus.
`memoire` : ce qu'une réponse a retenu, quand cela change (`{conversation, rang, etapes}`, `rang` : celui du message de
l'utilisateur), ou la liste des souvenirs à relire (`{liste: true}`).
`programme` : un programme laissé en marche, tel que `GET /api/programmes` le dit, quand il part, change (une fois par
seconde au plus) et finit.
**`/api/status` reste, inchangé, jusqu'à l'étape 6** : la page continue de le demander ; l'étape 6 la fait passer au
fil, puis la route reste pour le lanceur et la fenêtre (étape 8).

## 7. La boucle de l'agent (dessin ; l'étape 6 la code)

Aujourd'hui `sendMessage` (public/chat/saisie/envoyer.mjs) conduit le tour : elle appelle `/api/chat`, lit les `local_tool_request`
(`proposal`, `output`, `outputs`, `resource`, `retry`, `invalid`, `remarks`, `choice`, `mark`, `film`,
`character`), lance les créations, enregistre la conversation. Demain le serveur conduit, la page envoie et montre.

- `POST /api/tours` (la demande : conversation, message, écran, `turnId`) crée un tour et répond aussitôt son id ;
  `POST /api/tours/{id}/arreter` ; `POST /api/tours/{id}/reponse` (« Générer », une réponse à une question, un
  choix) ; `GET /api/tours/{id}`. Tout le reste arrive par le fil (`tour`, `conversation`, `prise`).
- États : `recu` → `contexte` (le texte envoyé, construit comme `includeTools` et `chatPayload`) → `modele` (le flux
  du modèle, relayé) → `outil` (l'appel lu et vérifié) → `effet` (lecture, proposition, création) → `attente`
  (proposition ou question pour l'utilisateur) → … → `fini`, `interrompu` ou `echec`.
- **Enregistré avant chaque effet** : le message de l'assistant avec son appel est écrit (table `messages`) et le
  tour dit l'effet commencé (`tours.en_cours`) avant que l'effet ne parte ; son résultat est écrit avant l'étape
  suivante. Une proposition en attente est gardée dans le tour, avec son jeton d'accord.
- Après un arrêt ou un plantage : au lancement, chaque tour non fini passe `interrompu`. Un effet commencé est
  retrouvé s'il a laissé sa trace (une prise de ce `callId`, comme `#takenBy`) ; sinon son appel reçoit un résultat
  « interrompu ». Une proposition en attente reste proposée ; un accord ou « Continuer ? » en attente se remontre (§ 7,
  l'agent, « La demande après un arrêt »). Une ligne abîmée finit interrompue aussi. Fermer la page ne change rien : le tour continue.
- Une conversation n'a qu'un tour à la fois ; les tours prennent leur place dans la file (`ReponseChat`,
  `Creation`) comme tout travail.
- La boîte d'arrivée (21/12, `axolithe-store/src/arrivees.rs`, `axolithe-boucle/src/conduite/arrivees.rs`) : un message
  envoyé pendant qu'un tour tourne dans sa conversation n'est plus refusé (`boucle-tour-en-cours`, qui ne reste que
  pour « Régénérer ») ; `POST /api/tours` répond `{enAttente: {id, conversationId, message, deposeLe}}`, même pendant
  une création. Il part avant la prochaine réponse du modèle (`Conduite::livrer`, en tête de chaque passage, après
  « Continuer ? ») : écrit à la suite de la conversation, effacé de la boîte dans la même écriture, dit par le fil
  (`livres`). Un tour qui finit (`fini`) avec des messages en attente en lance un nouveau (`relancer`), le dernier
  comme son message ; arrêté, en échec ou après un redémarrage, rien n'est relancé : ils attendent et partent, avant
  lui, avec le message suivant. `GET /api/arrivees?conversation=`, `POST /api/arrivees/{id}/modifier`
  `{conversationId, message}` et `/retirer` `{conversationId}` ; parti : `arrivee-deja-partie` (409). Au lancement,
  un message pris mais jamais écrit redevient en attente ; une réponse qui ne commence pas, ou dont l'écriture échoue,
  l'y remet aussi. Un sous-agent a la sienne, pour vos messages. Celle d'une conversation reçoit aussi ce qu'Axolithe annonce au
  modèle sans le montrer, un avis (`origine` ; `est_un_avis`, `estUnAvis` dans la page) : la fin d'un programme, celle d'une lecture,
  le rapport d'un sous-agent en fond. Les avis passent devant vos messages, les rapports arrivés ensemble dans un seul message. Un avis
  qui rappelle le modèle (`rappelle`) ouvre un tour quand aucune réponse ne le lit : son message porte `suite: true`
  (`axolithe_store::suite`), et la page en fait une réponse à part (`ouvreUnTour`) qu'elle suit d'elle-même. Un message repris dans la
  saisie (« Modifier ») retient ce rappel : l'avis part avec lui.
  Après une création du tour, faite ou ratée (23/12), un message qui attend ouvre la réponse suivante : le tour finit sur
  sa prise (`silence`), et la question vient sous elle. Jamais dans le passage muet, dont les mots sont jetés.
  Ce qui devait suivre cette création (« une image, puis sa vidéo ») n'est pas perdu (23/12, `conduite/suite.rs`) : le tour
  coupé note `suiteDue` ; la création finie et le message répondu, un tour sans message demande au modèle si la suite tient
  encore, et la fait. Caché tant qu'il n'appelle rien : il n'en reste rien s'il n'y a pas de suite, ou si l'utilisateur y a
  renoncé. Une réponse arrêtée ou une création ratée l'annule. Un message le devance sans l'attendre (`ceder`) : il quitte
  les tours vivants, et la suite reste due. Conversation écrite ailleurs ou déplacée pendant lui : il recommence,
  cinq essais au plus, puis elle attend la réponse suivante ; effacée, rien ne la fait revenir.
  « Que se passe-t-il si j'envoie, et pourquoi est-ce grisé ? » (24/12) : `public/chat/envoi.mjs` seul le dit, au bouton, à sa bulle,
  à Entrée et à la dictée.
  La page (`public/chat/attente.mjs`, maquette du 22/12) : écrit pendant que le serveur répond dans la conversation
  montrée (texte seul, rien n'y étant proposé), le message part aussitôt et attend au bout du fil, en bulle estompée :
  Modifier le ramène dans la saisie, Retirer l'efface. `livres` : il rejoint la conversation, sous ce 
  qu'Axolithe avait montré et au-dessus de ce qu'il fait ensuite, dans un bloc neuf, comme elle sera relue (23/12,
  `blocsDuTour`, public/tours.mjs). Le bloc d'avant garde son bilan (`suite` : la réponse continue plus bas), dit avec
  `livres` ; le dernier garde le sien (`bloc` du tour), et le `bilan` du tour reste celui du tour entier. Rien n'est
  livré entre une proposition annoncée et les mots qui l'annoncent. Une réponse finie avec des messages en attente : la page suit celle qu'ils lancent
  (`suivreLaSuite`, `followServerTurn`) ; finie avant d'être trouvée, la conversation est redessinée. Une création qui s'y fait
  garde alors ses cadres, qui passent dans la nouvelle réponse (`rejoindre`, public/chat/creations). Contrôle d'interface : `messageEnAttente` (réponse imitée).
- Repartir du dernier message (24/12, `conduite/repartir.rs`) : le serveur seul décide de ce qui reste (`couper` : les notes de remise et
  les avis, le reste part), arrête les agents et les lectures partis, écrit et répond ; la page montre la `conversation` reçue.
  « Régénérer » est un tour (`regenerer`) : prise et écrite avec lui, la réponse d'avant ne se perd pas si la demande n'aboutit pas.
  « Modifier » : `POST /api/tours/modifier` `{conversationId, message, revision, messages}`. Un autre `message` que celui de la page, ou une
  autre révision : rien ne change (`perime`), la page relit. Elle garde ce qui se demande avant (prises, fichiers changés).
- Les sous-agents (21/12, sous-agents-plan.md, option A ; `axolithe-outils/src/sous_agent.rs`,
  `axolithe-boucle/src/conduite/sous_agents.rs`, base au format 5) : l'Agent allumé, la conversation principale reçoit
  l'outil `task` (texte de l'ancien `task` d'OpenCode, genres `explore` et `general`). Un appel lance un tour dans une
  conversation neuve, rattachée (`parent`, `appel`), cachée des listes ; Axolithe attend sa fin (la réponse
  principale reste ouverte, « Arrêter » l'arrête aussi), puis rend `<task id=… state=…><task_result>…` comme résultat.
  `task_id` reprend un sous-agent fini de la même conversation. Le sous-agent : les outils de son genre seulement
  (`explore` : lire, chercher, et une commande seulement si elle ne fait que lire, tout le reste refusé sans rien
  demander), jamais la création ni `task` (une profondeur), le même modèle, la même réflexion, les mêmes accords
  retenus ; le compte des réponses du message est partagé (« Continuer ? »). Un rapport de `task` n'est jamais effacé
  par l'allègement (le relire voudrait tout relancer). Les `task` d'une même réponse sont tous lancés avant que ses
  appels ne se suivent (ils travaillent ensemble, autant que les cases du modèle le permettent ; ce qui reste attendu quand la
  réponse s'arrête en route s'arrête avec elle, `ArretALaFin`). Attendu, les demandes d'accord d'un sous-agent passent par le
  canal de la réponse principale (`DemandeDAccord`) : posées dans sa zone, une à la fois, avec son nom (`qui`),
  répondues comme les autres ; `explore` refuse avant. « Continuer ? » passe par le même canal
  (`DemandeALaConduite`). Un sous-agent arrêté pendant sa question : elle s'efface, la suivante vient. Clé de cache :
  aucune n'est envoyée (Claude : `cache_control`
  sans clé ; les autres, rien), chaque sous-agent a son propre début de conversation. Après un redémarrage, rien
  n'est relancé : sous-agents et réponse principale finissent interrompus, comme tout tour ; l'appel d'un sous-agent
  rend alors son rapport s'il avait fini, sinon « interrompu », à reprendre par `task_id` (`rendre_les_coupes`). L'un
  d'eux attendait votre accord : la réponse principale demande « Continuer ? » avec son nom. Un
  sous-agent écrit en
  route à la conversation principale par `send_message` (texte d'Axolithe) : dit aussitôt sur le fil du tour principal
  (`message-du-sous-agent` : `qui`, `conversation`, `texte`) et rendu avec son rapport (`<task_messages>`). Vous
  écrivez à un sous-agent qui travaille : son message attend dans sa boîte et part avant sa réponse suivante ; à un
  sous-agent fini : refusé (`sous-agent-fini`), la conversation principale le reprend par `task_id`. Écrit pendant ses
  derniers mots, le message lui fait faire une réponse de plus (`Conduite::clore`) : ses rapports sont rendus
  ensemble. Chaque sous-agent
  qui démarre est annoncé sur le fil du tour principal (`sous-agent` : `appel`, `conversation`, `nom`, `genre`) : la
  page dessine son bloc et suit son tour par sa conversation ; `GET /api/sous-agents?conversation=` rend
  `{sousAgents: [{conversationId, appel, tour}]}` pour une page rechargée. La réponse principale arrêtée, l'appel
  de chaque sous-agent lancé reçoit son résultat : son rapport s'il avait fini, sinon « arrêté » (jamais rien).
  La page (maquette du 22/12) : `public/chat/sous-agents.mjs` (une ligne par appel `task` : son signe, son nom, ce
  qu'il fait, suivi par le tour de sa conversation ; dans le fil tant que la réponse avance, puis dans la trace ;
  redessinée à la relecture depuis les résultats et `/api/sous-agents`) et `public/chat/vue-sous-agent.mjs` (sa
  conversation à la place de la principale, sous une barre « le titre / son nom » ; sa saisie dépose dans sa boîte ;
  Échap revient à l'endroit quitté). Essais : `tests/sous-agents.mjs`.
- Parler pendant que des sous-agents travaillent (24/12, `conduite/sous_agents/fond.rs`, la règle à ce seul endroit). Vous écrivez :
  ceux que la réponse attendait passent en fond et n'en reviennent pas. Chaque `task` pas fini rend `state="running"`
  (`sous_agent::en_fond`), votre message part, et ni la fin de cette réponse ni « Interrompre » ne les arrêtent plus. Vous n'écrivez
  rien : rien ne change. `Donnees::fond` le dit dans la ligne du tour et dans sa vue (`fond: {principale, appel, reponse, nom, genre}`).
  - Le rapport est déposé dans l'écriture même de la fin du tour (`Conduite::ecrire`) : une fois, Axolithe coupé à cet instant ou non. Fini
    juste quand vous écrivez, il va à l'appel ou à la boîte, jamais aux deux. Le dernier fini rappelle le modèle une fois pour tous ;
    écrivez avant, et votre réponse lit ceux déjà finis.
  - Un accord et « Continuer ? », il les pose dans son propre tour, à son nom : la page les montre dans la conversation principale,
    même sans réponse en cours, et ils se retrouvent après un arrêt. Celui que la réponse posait pour lui garde son identifiant. Ce que
    vous écrivez alors est pour Axolithe et n'y répond pas.
  - Arrêté par vous (`POST /api/tours/{id}/arreter`), son rapport le dit ; tous arrêtés, le modèle n'est pas rappelé. Axolithe fermé :
    interrompus, dits au message suivant, et rien ne repart seul.
  - Son appel quitte la conversation (Régénérer, Modifier, une autre page) : il s'arrête, sans rapport. À la corbeille, ou son projet
    supprimé : il s'arrête d'abord, et ne retient pas la suppression (`Boucle::repond`) ; une autre conversation au modèle la retient,
    comme avant. « Redémarrer » les arrête une fois la question acceptée ; une mise à jour attend leur fin.
  - Ils ne retiennent ni une création, ni une lecture, ni un message.
  - La page : `public/chat/bande.mjs`, au-dessus de la saisie, une seule sorte de ligne pour deux sources, les agents en fond
    (`sous-agents.mjs`) et les programmes (`programmes.mjs`). `GET /api/tours` dit ceux de toutes les conversations : la page
    rechargée les y retrouve, et la question avant de fermer les nomme. Essais : `axolithe-boucle/tests/agent/fond.rs`,
    `axolithe-server/tests/agents_en_fond.rs`, `tests/agents-en-fond.mjs` ; contrôle d'interface : `agentsEnFond` (vrais tours, faux modèle).
- Les formules d'une réponse (24/12, `public/formules.mjs`, `public/composants/formule.mjs`, `public/chat/texte.mjs`) : `$…$`, `$$…$$`, `\(…\)`
  et `\[…\]` sont retirées du texte avant toute mise en forme, puis dessinées par KaTeX (`public/vendor/katex`, chargé à la première), par
  son arbre et non par `katex.render`, qui pose des attributs « style » que la page refuse. Jamais dans du code ni dans un message de
  l'utilisateur. Une réponse qui s'écrit ne refait que le bloc où elle en est, et ne relit pas ce qui le précède (`markdownAuFil`) ;
  page cachée, elle ne se dessine qu'une fois par seconde.
- Les programmes laissés en marche (24/12, `axolithe_outils::programmes`, `axolithe_store::programmes`, `routes/programmes.rs`).
  `shell` reçoit `background` (la commande part, Axolithe la regarde cinq secondes au plus,
  puis rend son numéro, ses premières lignes et le fichier de sa sortie, que `read` lit) ; une commande qui atteint son délai
  continue au lieu d'être arrêtée, et celle qui annonce un site ouvert ici puis se tait dix secondes n'attend pas ce délai (un petit
  modèle oublie parfois `background`) ; `stop_program` en arrête un par son numéro.
  - Un programme est fini quand sa commande l'est : ce qu'elle avait lancé s'arrête avec elle, comme pour toute commande. Il
    n'est offert que là où le serveur reconnaît ses demandes (`processus::agent::RECONNUES` : Windows ; Linux une fois
    essayé ; pas Mac, où une commande prend encore la clé).
  - Huit à la fois (`PLACES`). Sa sortie : `history/<conversation>/programmes/<numéro>.log`, du texte sans couleurs, 8 Mo au
    plus (les 2 premiers restent, le milieu part, une ligne le dit) ; elle part avec la conversation. Elle est lue à 20 Mo/s
    au plus, et le disque n'en reçoit que quelques Mo par seconde, dix fois moins une fois passé 100 Mo.
  - Sa fin est un avis dans la boîte d'arrivée (`Origine::Programme`), écrit avec sa ligne : le modèle le lit avant sa réponse
    suivante ; la page ne le voit pas, et il ne lance aucune réponse. Rappeler le modèle pour la dire est écrit et éteint
    (`Modeles::repond_a_la_fin_d_un_programme`, `conduite/programmes.rs`). Pas d'avis quand l'appel la dit déjà.
  - Il ne retient ni une fermeture, ni une relance, ni une mise à jour, ni un serveur que sa fenêtre a perdu : il s'arrête
    avec Axolithe. `GET /api/programmes` dit ce qui tourne, à demander avant. Encore `en-cours` dans la base au lancement, il
    était à un Axolithe qui a planté : dit arrêté avant la première demande. Sa conversation à la corbeille l'arrête aussi.
  - La croix, Alt+F4 et la barre des tâches posent la même question, une fois, si un programme tourne ou si un agent travaille en
    fond : la fenêtre demande à la
    page où elle en est (`fenetre/fermeture.rs`, `window.axolitheFermeture`). Au moindre doute ou si l'on insiste, elle se ferme.
    Pareil pour une bobine que le serveur a refusée (disque plein) : la page seule le sait (`window.axolitheAGarder`).
  - Arrêté (par vous, par le modèle, sa conversation supprimée), il a trois secondes pour finir ce qu'il écrit, avec tout ce qu'il a
    lancé : un film arrêté se lit. Puis il est coupé. Windows n'a pas de `SIGTERM` : `axolithe prier <pid>` (`processus::messager`), un
    petit processus dans le Job du programme, entre dans sa console invisible, vérifie que personne d'autre n'y est, et lui
    envoie Ctrl+Pause ; il échoue ou se bloque, l'arrêt est net. Axolithe se ferme : deux secondes, tous ensemble, trois en tout au
    plus. Une commande ordinaire arrêtée l'est toujours net : arrêter une réponse ne doit pas attendre.
  - Un sous-agent n'en a pas (`Boite::sans_programmes`). « Arrêter » une réponse n'arrête pas ceux qu'elle a laissés.
  - Dans la trace, `stop_program` est une étape `arrete` : la commande arrêtée, jamais son numéro. `POST /api/essai/programme`
    (mise au point seulement) lance un vrai programme sans modèle, pour essayer la page.
- La même question à chaque fichier (24/12, `axolithe_outils::chaque_fichier`, `axolithe_agent::chaque_fichier`, `axolithe_store::lectures`,
  `routes/lectures.rs`) : l'outil `ask_each_file`. Une ligne des consignes le dit aussi : sans elle, « search first » l'emporte, et le modèle
  fouille par mots des dizaines de fichiers (choisi 4 fois sur 8 quand il le faut, 15 sur 16 avec elle). Il liste et compte les fichiers (règles de `glob` et de
  `read`), écarte et nomme ce qui ne se lira pas, puis rend la main. Une demande au modèle par fichier, sans outil ni réflexion ni
  conversation. Rien n'y connaît un genre de fichier : tout ce qui est propre à une demande est dans la question du modèle.
  - Une réponse est écrite dans la base dès qu'elle est là ; la vue et le tableau (`history/<conversation>/lectures/<numéro>.csv`) s'en
    refont. Arrêt, plantage ou pause : seuls les fichiers en cours se relisent. Au lancement, tout est en pause : un clic reprend.
  - L'appel qui l'a lancée quitte la conversation (« Régénérer », « Modifier ») : elle s'arrête dans la même écriture, sans avis.
    La réponse refaite recommence une lecture entière.
  - Le tableau que l'utilisateur ouvre est un autre fichier (`<numéro>-tableur.csv`), en français (une `Raison` ne se fait que
    dans ses deux langues) et écrit pour le tableur de son ordinateur : le
    séparateur de liste et la décimale de Windows (`axolithe_machine::tableur`), la marque de l'UTF-8. Celui du modèle ne change jamais.
  - Un fichier trop long pour la fenêtre du modèle : son début seul est lu, et c'est dit (tableau, avis de fin).
  - Elle est de fond (§ 5) et lit autant de fichiers à la fois que la file lui donne de cases. Si le modèle de cet ordinateur n'en a
    qu'une, elle n'avance pas tant qu'une réponse avance (elle prendrait la place entre deux passages, et le moteur relirait la
    conversation).
  - Elle n'ouvre jamais le modèle d'elle-même. Une exception : il tombe sous elle à plusieurs places, ou en devinant les mots suivants
    (`tombe_en_devinant`). Il se rouvre sans, comme pour une réponse, et aucun fichier n'est dit refusé. Tombé en n'en lisant qu'un,
    c'est ce fichier, et elle attend.
  - Trois refus de suite (elle se met en pause) se comptent dans l'ordre des fichiers, pas dans celui où ils finissent. Son temps est
    celui où un fichier au moins est lu. Un service qui en reçoit trop (429) a une minute pour se reprendre, moins de fichiers à la fois.
  - Chaque valeur est cherchée dans son fichier (`est_ecrite` : ses chiffres, son jour et son année, ses lettres) ; introuvable, elle est
    marquée, jamais corrigée.
  - Le programme compte (`chaque_fichier/comptes.rs`) : la somme de chaque colonne de nombres, combien de fichiers pour chaque mot des autres,
    et la somme pour chacun. Un modèle additionne mal cinquante montants, et relit tout pour vérifier.
  - Sa fin est un avis qui rappelle le modèle (`Arrivee::rappelle`), même après une autre réponse arrêtée ; arrêtée par l'utilisateur, il
    attend le message suivant. L'historique éteint, elle ne commence pas : rien ne s'écrirait.
  - Un modèle en ligne : une seule demande, qui dit combien de fichiers partent (`Genre::Envoi`), jamais retenue. Un autre service choisi
    en route ne reçoit rien : la lecture attend. Un sous-agent n'a pas cet outil. Essais : `axolithe-server/tests/lectures.rs`.
  - La page (`chat/lectures.mjs`) : un bloc au bout de la réponse, un carré par fichier ; au-delà de huit rangées, un carré en vaut
    plusieurs et montre le plus préoccupant. La réponse à la fin d'une lecture est la sienne (`transcript.mjs`, `ouvreUnTour`).
- Lire un document (24/12, `axolithe-outils/src/document/`) : `read` rend en texte `.docx`, `.xlsx`, `.pptx`, `.odt`, `.ods`
  et `.odp`, reconnus à leur contenu ; `edit` et `write` les refusent, et `write` n'en fait pas un neuf avec du texte (son nom le dit). Aucune macro ni entité n'est ouverte, aucun lien
  suivi. Bornes d'une lecture : 256 Mo décompressés, 64 Mo gardés en plus du texte, 10 Mo de texte, une minute ; ce qu'un
  document fait répéter ou garder se compte (`Lecteur::garder`). D'un Word, les en-têtes et les pieds de page que Word montre
  (`word/bords.rs`) : une ligne `[Header] …` ou `[Footer] …` autour du texte de leur section, un même texte une seule fois
  (`bords.rs`). De LibreOffice de même (`libre/pages.rs`) : ceux des styles de page d'un texte et de chaque feuille d'un
  classeur, ceux que les diapositives d'une présentation affichent. Essais : `axolithe-outils/tests/documents.rs`.
- Lire un PDF (24/12, `axolithe-outils/src/document/pdf.rs`) : reconnu à `%PDF-`, son texte est tiré par `pdf-inspector` dans
  un programme à part, Axolithe relancé (`axolithe lire-pdf <fichier>`, caché), qui répond sur sa sortie : cette bibliothèque
  peut planter ou épuiser la mémoire sur un fichier piégé. Bornes : un quart de la mémoire vive, entre 384 Mio et 1 Gio
  (`processus::borner_ma_memoire`), 60 s, 256 Mio de fichier, 10 Mo de texte, un fil, deux lectures à la fois. Les derniers
  textes (24 Mio) restent en mémoire tant que leur fichier ne change pas ; rien sur le disque. Son Markdown n'est pas pris :
  il mélangeait les lignes d'une facture. La mise en page est la nôtre (`pdf/disposition`), à partir de la place de chaque
  mot : des colonnes alignées par des espaces, et deux colonnes d'article lues l'une après l'autre. Une page numérisée se
  dit, sans être lue. Essais : `axolithe-outils/tests/pdf.rs`.
- Lire une page du web (21/12, recherche-web-plan.md, étape 1) : l'outil `webfetch` (`axolithe-outils/src/web/`, texte
  d'OpenCode) passe par `axolithe_net::toile`, le seul client qui joint un site choisi par le modèle : http(s) sans
  identifiants, jamais cet ordinateur ni la maison (l'adresse écrite, puis les adresses du nom résolu, dans le
  résolveur donné à reqwest, à chaque redirection suivie à la main), sans proxy, 5 Mio, 30 s. La page devient du
  markdown par `dom_query` (déjà dans le programme), sur un fil à elle : le délai et l'arrêt valent aussi pour sa lecture. L'accord (genre `Web`) : « Dans le Workspace » lit seule une
  adresse déjà dans la conversation (`axolithe-boucle/src/vues.rs` : écrite par vous, trouvée sur le web ou dans un de vos
  fichiers) et demande une adresse écrite par le modèle, même répétée ensuite par un outil, confiée à un sous-agent ou
  recomposée de morceaux (une commande, un fichier qu'il a écrit) ;
  « Toujours autoriser » retient le site (`accords`, genre `site`, format 7). L'étape « Lit » garde la page lue
  (`axolithe-store/src/web.rs` : adresse, site, titre, début du texte, erreur) ; l'icône du site est gardée par l'outil
  (`tmp/icones`, dit une fois : `routes::web::dossier_des_icones`) et rendue par `GET /api/web/icone/{site}`, jamais demandée au site par la page. La page :
  `public/chat/trace/web.mjs` (les sites d'une recherche et le texte d'une page, dans le puits de leur ligne). Essais :
  `axolithe-net/tests/toile.rs`, `axolithe-outils/tests/web.rs`, `tests/trace-contenu.mjs`, l'étape « pages du web » du
  contrôle d'interface.
- La trace d'une réponse (maquette du 22/12, `public/chat/trace/`) : `trace.mjs` tient la ligne d'AXOLITHE (`tete.mjs` :
  sa goutte, `frise.mjs`, la durée, les mots par seconde), les lignes de ses étapes (`etapes.mjs` : ce que chacune dit ;
  `ligne.mjs` : son dessin) et ce qu'elles ouvrent (`contenu.mjs`, `puits.mjs`, `appels.mjs`, `web.mjs`). Repliée, une
  seule ligne : l'étape en cours ; un clic sur la ligne d'AXOLITHE l'ouvre. Relue, elle vient des `etapes` gardées avec
  les messages du tour. Dès qu'un outil de l'agent s'écrit, son étape se montre et la réflexion finit (`conduite/appel_ecrit.rs`) ; elle
  n'est jamais gardée : seule l'est celle de l'appel qui se fait. Essais : `tests/trace.mjs`, `tests/trace-etapes.mjs`, `tests/trace-contenu.mjs`.

Ce que l'étape 6 a décidé en le codant (`axolithe-boucle`, `routes/tours.rs`) :
- L'arbre de `conduite/` (24/12) : `registre.rs` (les tours vivants, ce que les routes en demandent), `debut.rs` (ce qui commence un
  tour), `passages.rs` (ce qui le mène), `demandes.rs` (ce que chaque appel du modèle fait faire), `ecriture.rs` et `fin.rs` ;
  `au_lancement.rs` décide une fois ce qu'un tour coupé reprend, un module par cas. « Une réponse est en cours » se demande à
  `vivant::une_reponse_en_cours` ; dans la page, à `answering`.
- `POST /api/tours` reçoit `{conversationId, project, message, copies, screen, lookedBefore, inStudio, thinking,
  instructions, revision, regenerer}` (`regenerer` : « Repartir du dernier message », plus haut) ; `message` est celui que la page faisait (`userContent`), ses images avec leur
  fichier ; `copies` : les copies réduites des images jointes de la conversation, par nom de fichier, faites par la
  page comme avant (`fillCopies`, son canevas) : le modèle lit les mêmes octets qu'avant. `GET /api/tours?conversation=`
  rend le tour qui tourne dans une conversation (une page qui l'ouvre le suit). `POST /api/tours/{id}/reponse`
  `{said}` : la réponse d'un bloc « Compris ».
- Historique éteint (22/12), une conversation n'est écrite nulle part : la page donne ses `messages` avec chaque
  demande, et le dernier tour tient la sienne en mémoire (`Vivant::gardee`), que lisent `GET /api/history/{id}` et un
  message qui attendait dans la boîte.
- Le fil dit `tour` (`{id, conversationId, quoi, …}` : `etat` avec la vue du tour, `morceau` (chaque morceau du modèle,
  tel que `/api/chat` le relayait), `attend-modele`, `texte`, `note`, `suite` (un nouveau bloc de la réponse),
  `redemande`, `fin-de-reponse`, `silence`, `appel`, `film`, `references-retirees`, `etape` (le modèle écrit l'appel d'un outil : la vue
  du tour, sans toucher à ses mots)), `conversation` (`{id, revision,
  title}` après chaque écriture ; `projet` en plus quand elle est renommée, déplacée ou rendue : les autres fenêtres la suivent) et `prise` (un avis posé).
- La conversation est écrite par le serveur seul pendant un tour : la page qui le suit ne l'enregistre pas
  (`serverTurns`). Écrite quand même ailleurs entre-temps (un autre onglet), le tour la récrit à sa révision du moment ;
  effacée pendant ce temps, elle ne revient pas. Un tour finit toujours : sa fin
  impossible à écrire, il finit en échec, sa raison dite sur le fil et dans sa ligne.
- Une page garde la révision qu'elle a lue (22/12), jamais celle d'un événement dont elle n'a pas pris les messages : ce
  qu'une autre fenêtre a écrit est relu à la fin de sa réponse, et ne s'écrase pas.
- `/api/chat` reste : un passage seul (une demande au modèle et ce que son appel demande), pour le juge et l'ancienne
  page ; la page de ce serveur ne s'en sert plus.
- Historique désactivé : le tour garde la conversation en mémoire le temps du tour ; rien n'est écrit, rien n'est
  repris après un arrêt (comme avant : rien n'était gardé).
- `/api/bootstrap` dit `tours: true` : la page prend le chemin des tours (`public/tours.mjs`).

La capacité Agent dans la boucle (20/12/2026 ; réglage `agent` : allumée sauf `{"allume": false}`, écrit quand
l'utilisateur l'éteint, allumée par défaut depuis le 21/12 ; le Workspace est celui du projet, `projets.workspace`, choisi par `POST /api/agent/workspace`) :
- Éteinte, rien ne change : `Modeles::agent` ne donne aucune boîte, ce qui part au modèle est le même au caractère près.
- Allumée (`axolithe-boucle/src/agent.rs`, `conduite/agent.rs`, `axolithe-server/src/routes/tours/outils_d_agent.rs`) : les
  outils d'`axolithe-outils` partent avec ceux de la création, leurs consignes (dossier, système, shell) à la suite du
  message système, `parallel_tool_calls` permis. Des appels d'agent en tête d'une réponse sont faits dans l'ordre (32
  au plus, `messages::APPELS_MAX`) ; ceux de trop, un autre outil après eux et la suite ne sont pas faits : le modèle le
  lit dans une note interne (`agent::pas_faits`). Une création reste seule.
- En ligne aussi (22/12, `axolithe-distants`) : `parallel_tool_calls: true` dans la demande fait demander plusieurs appels
  à chaque service et les fait tous passer, chacun à son rang (`compatible::EtatDesAppels`, `EtatClaude`,
  `EtatResponses`) ; sans lui (la création seule), un seul est demandé et passé. Avant, les autres étaient jetés sans un
  mot : deux `task` d'une réponse ne faisaient partir qu'un sous-agent. Un service peut mettre tous ses appels au même
  indice, ou les donner sans indice ni identifiant. Les résultats d'une réponse repartent à la suite, avant toute image
  lue : Claude l'exige. Essais : `axolithe-boucle/tests/services.rs` (les trois services, par un faux service HTTP).
- Les anciennes conversations (25/12, `anciennes.rs`) : l'outil `recall`, dernier de la liste, dans toute conversation de
  l'utilisateur, l'Agent allumé ou non, quand la mémoire est allumée et qu'il y a une autre conversation ; jamais à un sous-agent.
  L'indice, une ligne à la fin du message qui reprend les mots rares d'une ancienne conversation (`recherche/rarete.rs`), cherché
  une fois au départ du message, gardé dans `indices`, posé dans la demande seulement : chaque demande commence par la précédente, à
  l'octet près. En ligne au niveau « Toujours demander », `recall` se demande une fois par réponse et l'indice ne part pas.
- Les lectures qui se suivent dans une réponse (`read`, `glob`, `grep`, `webfetch`, `websearch`) partent ensemble, 8 à
  la fois (22/12, `conduite/agent.rs`, `lire_ensemble`), comme les sous-agents ; chacune est attendue à son tour, donc
  étapes et résultats restent dans l'ordre des appels. Une écriture, une commande ou le plan attend ce qui le précède et
  se fait seul. Un accord que la règle donne l'est aussitôt ; celui qui vous est demandé l'est au tour de son appel, une
  question à la fois. Arrêtée au milieu, une lecture finie garde son résultat.
- Chaque appel est noté comme l'effet en cours (`Effet::Agent`), la conversation écrite, avant de partir : après un
  arrêt du serveur il n'est jamais refait (sauf s'il attendait encore votre accord : il n'avait rien fait), son appel reçoit « resté sans suite » ; pour une commande ou une écriture, le
  modèle lit que le résultat est inconnu et qu'il vérifie avant de refaire (`transcription::sans_suite`). Son résultat est rendu tel que
  l'outil le donne, erreur exacte comprise ; une image lue part ensuite dans un message à part (`imageLue`), jamais
  gardé, comme une prise lue.
- La taille des résultats suit la fenêtre du modèle choisi (un distant : 32 768). Sans Workspace : tout l'ordinateur,
  depuis le dossier de l'utilisateur ; un Workspace qui n'existe plus n'est jamais remplacé en silence.
- Un fichier changé depuis que la conversation l'a lu ou écrit ne s'écrase pas (`axolithe_outils::empreintes`) : `write` et
  `edit` le refusent, le modèle relit puis refait. Le contenu est comparé, jamais la date, sans les fins de ligne ; chaque
  conversation et chaque sous-agent a ses lectures, en mémoire seulement : Axolithe relancé, rien n'est refusé.
- Les consignes d'un projet (`axolithe_outils::projet`, 23/12) : l'`AGENTS.md` à la racine de son Workspace (`CLAUDE.md` sans lui,
  32 Kio au plus) suit celles de l'agent, sous-agents compris ; ceux des sous-dossiers sont nommés. Relu à chaque message, en
  consignes système : inchangé, le modèle ne relit rien. Jamais dans le projet par défaut ; aucun accord n'en dépend.
- Le projet par défaut sans Workspace (`axolithe_outils::dossiers`, 22/12) : l'agent part de `<données>/travaux`, un dossier
  par travail, chacun avec un `AGENTS.md`. Ses consignes finissent par la liste de ces dossiers, faite par Axolithe : le modèle
  voit ce qui existe sans chercher. Un dossier laissé sans fiche en reçoit une à la fin du tour (`Boite::finir_le_tour`) ; un
  fichier écrit hors de tout dossier est posé dans le sien, sans rien remplacer (`dossiers::Rangement`). La
  liste lue par une conversation ne change pas pour les dossiers qu'elle fait elle-même : le modèle relirait tout. Les accords
  sont ceux d'un projet sans Workspace. Un autre projet, ou un Workspace choisi : pas un mot de cela n'est envoyé.
  `GET /api/agent/travaux`, `POST /api/agent/travaux/projet` (en faire un projet : le dossier devient son Workspace, sur place).
- Axolithe reste ouvert des jours (25/12) : le résultat d'outil trop long pour le modèle est gardé entier dans
  `history/<conversation>/resultats/`, parti avec elle ; ceux d'avant (`tmp/agent`) partent 30 jours après leur écriture, au passage des corbeilles. Les copies réduites des prises que le
  modèle regarde tiennent en mémoire dans 32 Mo ; au-delà, les plus anciennes se refont d'après leur fichier.
- Revenir en arrière (24/12, `axolithe_outils::changements` et `remettre`, `axolithe_store::changements`, `axolithe_boucle::changements`,
  `conduite/remise.rs`) : ce que `write`, `edit` et `move` changent est annoncé AVANT, avec l'ancien contenu, puis confirmé ; une
  annonce sans suite se lit sur le disque, jamais supposée. Toute écriture passe par `octets::ecrire`, donc par là. Gardé dans
  `history/<conversation>/changements/` (`journal.jsonl`, `objets/<sha256>`), parti avec elle : 10 Mo par contenu, 256 Mo en tout,
  les plus anciens d'abord. Ce qui ne se garde pas n'arrête pas le travail : le fichier « ne pourra pas revenir ». Une réponse est
  un tour ; ce qu'écrit un sous-agent compte pour celle qui l'a lancé. Une commande n'est pas suivie,
  seulement notée ; à sa fin, Axolithe regarde ce qu'elle a laissé de ce que la même réponse avait déjà changé (taille et date
  d'abord). Ce qui avait changé avant qu'elle parte n'est pas d'elle.
- Remettre défait les changements d'une réponse, le dernier d'abord : un fichier seulement s'il a encore le contenu qu'Axolithe, ou
  une commande d'après, y a laissé, une place seulement si elle est libre, et rien de ce qui en dépend sinon. Ce qui disparaît du disque est gardé d'abord,
  faute de quoi rien n'est fait. Une remise est un changement comme un autre : « Rétablir » la défait. Refusé pendant qu'une réponse
  de la conversation travaille ou attend ; un message envoyé pendant une remise part après elle. Le modèle l'apprend par une note
  interne au bout de la conversation (`changements/note.rs`), gardée quand on régénère.
  Régénérer et Modifier emportent la réponse, et avec elle l'icône qui remettrait ses fichiers : la page demande d'abord qu'en faire
  (`avantDePartir`, public/chat/remettre.mjs). Annulés, ils sont remis avant que rien ne parte ; une ligne du fil le dit, à la place de
  la note.
  `GET …/{reponse}?sens=` prévoit la même remise sans rien toucher : le même code, sur un disque imaginé (`axolithe_outils::couche`).
- `move` (24/12, `axolithe_outils::deplacer`) : une liste de déplacements, un seul accord, jamais d'écrasement (le système le garantit).
  L'accord doit valoir pour chaque endroit de la liste (`Demande::deplacements`) ; c'est le nom qui bouge, donc son dossier qui
  compte, pas ce qu'un lien désigne. La liste est jouée d'abord sur un disque imaginé : la demande dit ce qui ne bougera pas,
  et chaque endroit s'y juge tel que la liste le trouvera (un lien qu'elle vient de déplacer mène ailleurs). « Toujours »
  y retient le dossier à retenir qui contient tous les autres, s'il y en a un. « Arrêter » agit pendant la copie d'un disque à
  l'autre (`axolithe_machine::renommer::copier`) : l'original n'a pas bougé.
- Les maquettes (23/12, `axolithe_store::apercus`, `routes/apercus.rs`) : une maquette est un fichier HTML. Chaque version montrée est
  gardée dans le dossier de sa conversation (`apercus/`), et part avec elle ; une version gardée ne change jamais et se rend à
  l'octet près. Une version ne garde souvent que ce qui la distingue d'une copie entière du même fichier (`apercus/copies.rs`,
  `N.ecart`) : retirer une version seule passerait par le magasin, d'autres peuvent en partir.
  Une fois montrée, son fichier est suivi : après un outil qui a pu écrire, une commande ou une remise, ce qu'il est devenu est une
  version de plus (`axolithe_boucle::maquettes`, origine `ecrite`), et l'événement `maquettes` du fil dit aux pages de relire. `GET /apercu/{conversation}/{numero}?key=` en ouvre une, dans un cadre seulement, sous sa propre politique
  (`sandbox allow-scripts`, rien du réseau ; `Connection-Allowlist: ()` arrête ce qu'elle laissait passer, 25/12) ; toute autre réponse garde celle d'Axolithe. La copie servie, pas le fichier gardé, porte
  la ligne de chaque balise et le script `sonde.js`.
  Les fichiers qu'elle nomme à côté d'elle (24/12, `apercu::voisins`) sont gardés avec sa version, une fois par contenu, et mis dans la
  page même à l'ouverture (`apercu::integrer`) : la politique ne change pas. Rien n'est lu hors de son dossier, liens suivis ; hors du
  Workspace, seulement ce que la conversation connaît, ou après l'accord de lire ce dossier. Une autre de ses pages s'ouvre par
  `&page=`, à la demande de la page d'Axolithe ; revenir remet aussi les voisins.
  `POST /api/apercus/{conversation}/{numero}/revenir` remet le fichier
  d'origine comme cette version ; ce qui y était, changé hors d'Axolithe, devient d'abord une version. Le
  modèle l'apprend par une note, comme après une remise, et peut retoucher sans relire (`Empreintes::redevenu`). La maquette ouverte
  devant l'utilisateur est dite avec son message (`screen.maquette`, `formulation::maquette_a_l_ecran`), avec sa version.
- L'outil `preview` (`axolithe_outils::apercu`, ajouté par le serveur, offert avec les autres outils d'agent) garde une version, puis rend ce qui n'y va pas, avec la ligne du fichier. Le serveur n'a pas de navigateur : il le demande
  par le fil (`Genre::Apercu`), une page ouverte prend la demande une seule fois, ouvre la maquette dans un cadre invisible
  (`public/chat/apercu/dessin.mjs`) et rend le relevé et l'image (`apercus/dessins.rs`, 15 s au plus). Sans page, elle est montrée
  sans être vérifiée, et le modèle le lit. Il n'en reçoit l'image qu'avec `look`. Le relevé vient d'une page où tourne le script de la
  maquette : seuls les champs attendus sont lus, chaque texte tenu sur une ligne et coupé ; rien n'y accorde quoi que ce soit.
- À l'écran, le fil n'a que l'image fixe de la dernière version, un bloc par fichier et par réponse (`public/chat/apercu/bloc.mjs`). La
  maquette vivante s'ouvre dans la vue des prises (`public/prises/maquette.mjs`), une seule à la fois : ce n'est pas une prise, elle
  n'entre ni dans les Archives ni dans ce que le modèle sait de la vue, et se ferme avec sa conversation. Une nouvelle version arrive, ou
  le fichier en redevient une autre : la vue suit si l'on regardait la plus récente, ou celle du fichier ; sinon elle reste où elle est
  (`public/prises/maquette-suite.mjs`). La taille choisie, la place, ce qui est écrit (jamais un mot de passe) et le code ouvert passent
  d'une version à l'autre (`maquette-reprise.mjs`) ; la maquette dit sa place, et la relit dans le nom de son cadre, sans que la page
  d'Axolithe la lise. `GET …/{numero}/code` rend le
  fichier gardé, `POST …/{numero}/dossier` ouvre le dossier que la version a noté, jamais un chemin donné par la page.
- Un formulaire de maquette (24/12) : l'enfermement n'a pas `allow-forms`, et le navigateur arrête l'envoi sans prévenir la page.
  `sonde.js` fait le reste : champ réclamé, événement `submit`, fenêtre `method="dialog"` fermée. Rien ne sort. Avec `allow-forms`, une
  maquette qui boucle après un clic sur « Envoyer » tournait encore neuf secondes après sa fermeture (mesuré, Brave et Edge 159).
- Une maquette qui tourne sans fin (`public/chat/apercu/cadre.mjs`) : le navigateur fait tourner toutes les maquettes ensemble, à part
  de la page. Muette cinq secondes, elle est fermée et notée : elle ne se rouvre pas seule. Un cadre vide (`/apercu/vide`) ouvert puis
  fermé fait lâcher au navigateur celle qui boucle ; attendre sans lui ne suffit pas (mesuré avec Chromium 159). Il ne la lâche pas,
  dix secondes et plus, si une maquette a ajouté une page à l'historique (un lien `#ancre`, `pushState`) : `sonde.js` les remplace.
- Ce que les outils demandent (`axolithe_outils::accord`) : une lecture (`read`, `glob`, `grep`) hors du Workspace ou
  sans Workspace (`Genre::Lecture`) ; toute écriture, dans le Workspace compris ; toute commande. L'outil ne décide
  jamais : la conduite applique la règle. Lire dans le Workspace ne se demande jamais. Un serveur du réseau
  (`Lieu::Reseau`, `\\serveur\partage`) n'est pas joint avant l'accord : le suivre enverrait déjà son nom, écrit par le modèle.
  `edit` sur un fichier du dehors que la conversation n'a pas lu se demande avant de l'ouvrir : dire si un texte s'y trouve, c'est
  déjà le lire.
- Où mène un chemin et ce que cela demande : une seule pièce (`axolithe_outils::workspace`, `situer`), que chaque outil emploie par
  `Contexte::obtenir_a`. Accordé, le chemin est regardé de nouveau juste avant le geste : un dossier devenu un lien pendant que la
  question était à l'écran se redemande, là où il mène. Dans une liste de `move`, ce déplacement-là seul ne se fait pas.
- Un projet dont une conversation attend l'utilisateur ne se supprime pas (`Boucle::pas_fini_dans`), comme elle ne se déplace pas :
  la commande acceptée ensuite partirait dans le dossier du projet d'avant.
- Écrire là où un autre programme lance de lui-même ce qu'il trouve (`axolithe_outils::lances`, `Lieu::SeLance` : `.git`,
  `.husky`, `.vscode`, `.idea`, les fichiers de démarrage du terminal et de la session, les dossiers de ses commandes), ou dans le
  programme d'Axolithe, ses moteurs et sa base (`Dossiers::d_axolithe`, 25/12), se demande, dans le Workspace compris,
  quel que soit le dossier déjà accordé ; « Toujours autoriser » ne vaut que pour ce fichier. La liste ne tient que ce qu'un
  travail ordinaire ne touche presque jamais ; les commandes git gardent la règle des commandes.
- Une commande qui ne fait que lire (`commande::ne_fait_que_lire`, 22/12) : la ligne est lue comme l'interprète la
  lira (`lecture/jetons`), chaque mot remplacé par tout ce qu'il peut devenir (`mots`, `boucles`), puis jugé (`options`) ; le
  dossier compte aussi : un fichier nommé comme une option, un dépôt git dont la configuration lance un programme
  (`dossiers`, `depot`). Au moindre doute, elle se demande. Lancée ailleurs que dans le dossier du projet, la demande et
  « Toujours autoriser » disent ce dossier.
- L'accord suit une règle pure (`axolithe-boucle/src/accords.rs`) : le niveau du fournisseur qui répond, puis ce qui
  est retenu pour le projet (`axolithe_store::accords`). Le fournisseur (`accords::Fournisseur`, dans `VueDuModele`) est
  le compte par lequel la demande part : `local` (vos LLM locaux), `chatgpt`, `claude`, `openrouter` (même quand il
  sert le modèle d'un autre), ou `service:hôte[:port]` pour un autre service (`Connexion::autorisation`) ; « proche »
  sur cette machine ou la maison. Son niveau (`niveaux` du réglage `agent`, écrit seulement quand l'utilisateur le
  règle, gardé quand le compte se déconnecte) : « Toujours demander » (lire dans le Workspace seul est libre),
  « Dans le Workspace » (lire partout sur cet ordinateur ou un serveur que vous avez nommé, écrire dans le Workspace, une
  commande qui ne fait que lire sont libres),
  « Tout autoriser » (rien ne se demande) ; par défaut, Dans le Workspace si proche, sinon Toujours demander. Un
  sous-agent prend le niveau du fournisseur de la conversation principale, où sa demande est décidée. Chaque question
  dit sa raison (`dehors`, `sans-workspace`, `commande`, `niveau`, `adresse`, `se-lance`) ; « Toujours autoriser » retient une commande exacte,
  lire ou écrire hors du Workspace, ou écrire dans le Workspace ; sans Workspace, lire ou écrire se demande une fois par
  projet. Rien de ce que le modèle écrit ou qu'un outil lit ne peut accorder : seule la réponse de l'utilisateur
  retient un accord. Le format 6 de la base (`migrations/0006.sql`) a repris l'ancien réglage général une fois :
  « tout » à tous les fournisseurs connus en « Tout autoriser », « rien » en « Toujours demander ».
- La demande en direct (`conduite/agent.rs`) : l'outil demande par `Contexte::obtenir`, la conduite reçoit la demande
  pendant que l'appel attend (un canal, l'appel et la demande dans un même `select!`), applique la règle, puis met le
  tour en `Attente::Accord` (`kind: accord`, un identifiant par demande ; l'effet `Agent` toujours noté) et lit
  `Reponse::Accord` sur `reponses` (`POST /api/tours/{id}/reponse`, `{accord: {id, choix: allow | deny | always}}`).
  Une réponse à une autre demande est refusée (409). L'étape en cours devient « attend » (la commande, ou le
  fichier), puis reprend. Arrêté : rien n'est lancé.
- La demande après un arrêt (24/12, `conduite/reprise.rs`) : au lancement, la même question se remontre, sans limite de
  durée ; rien n'est écrit, lancé ni demandé au modèle avant le clic. La ligne du tour garde pour cela la réponse en cours
  (`EnCours`, dans `Attente::Accord` ; jamais dite à la page ni au modèle). Au clic, l'appel se refait depuis le début et
  sa demande est jugée de nouveau : l'accord ne vaut que si elle est exactement celle qui était montrée (chemin réel,
  Workspace, projet, texte à écrire) ; sinon elle est reposée, même si les réglages la permettent. Refuser n'appelle pas
  l'outil. Un fichier lu puis changé entre-temps n'est pas écrasé (les empreintes sont rendues). Ce qui était parti (un
  sous-agent, une page) n'est jamais refait ; les autres appels de la réponse suivent, dans l'ordre. Au moindre manque
  (une version d'avant, une ligne abîmée, l'historique éteint), le tour finit interrompu.
- Les deux capacités (réglage `agent` : `allume`, `creation`, au moins une à vrai ; `POST /api/agent/settings`) :
  toujours actives par défaut, sans interrupteur ; l'option cachée de Léo (un clic droit sur la carte Création ou
  Agent des Autorisations) en désactive une, sa carte grisée. La Création éteinte, aucun outil de création n'est offert
  au chat (`catalogue_du_chat`, `offertes`) ; le Studio reste.
- Les Autorisations dans Paramètres › Axolithe (`public/autorisations.mjs`, maquette du 21/12) : deux cartes-onglets
  (Création, Agent) et une pastille par fournisseur connecté, dans l'ordre de l'onglet Cloud, puis les serveurs de cet
  ordinateur ; la clé de chaque fournisseur vient du serveur (`fournisseur`, `proche` de chaque connexion dans
  `GET /api/remote`), jamais recalculée par la page. Le bloc suit les comptes en direct (`remote-llm-ui.mjs`,
  `cloud-settings.mjs`). Ses vidéos (CSS) ne tournent que l'onglet Axolithe montré, celle de la carte choisie
  seulement, aucune quand moins d'animations est demandé. Trop de fournisseurs pour la fenêtre : la zone des pastilles
  défile dans son bloc, par lignes entières, « Vos LLM » déjà à son minimum ; la page jamais.
  Ses coins suivent `--autorisations-arrondi` (0 : le rayon de toute la page), une exception à « un seul rayon ».
- Les créations qu'Axolithe lance (les Autorisations, onglet Création) : un niveau par fournisseur,
  `niveauxCreation.local` de la génération, `demander` (le défaut) ou `tout-autoriser`. Le serveur décide
  (`demande_de_creation`, `part_seule`). « Tout autoriser » : image, vidéo, son, objet 3D partent seuls. L'ancien choix ne
  valait pas pour une vidéo nouvelle ni un son : il devient « demander » (`axolithe_create::reglages::verifier`), et
  `autoAllow`, `autoAllowVideos` n'en sont plus que la copie, pour la page. Réglé par `POST /api/auto-launch`
  (`{fournisseur, niveau}`), « Toujours autoriser » d'une proposition, « Lancer directement » du bloc Compris ; `POST /api/settings`
  ne l'envoie plus et garde ce qui est gardé. La fenêtre « Autoriser la génération ? » ne lance seule une vidéo après
  30 s qu'en « Tout autoriser ». Une création cloud demande toujours, avec son prix.
- La page (`public/chat/demandes/`, `public/workspace.mjs`, `tours.mjs`) : une seule file (`file.mjs`), une demande à la fois. Ce 
  qu'Axolithe veut faire (une autorisation, une création) s'ouvre au bout du fil ; ce qu'il vous demande (« Continuer ? », vos prises,
  remettre les fichiers) prend la place de la saisie, qui garde ce que vous écriviez (`question.mjs`, `saisie.mjs`). Celle d'un
  tour suit son attente (`etat`, `attente.kind === 'accord'`) ; la puce Workspace n'est montrée qu'Agent allumé, jamais
  grisée ; Agent seul, le petit chat du Studio le dit (`body[data-agent-only]`).
- Un modèle distant (`remote.leaves`) : avant le premier message pour un dossier et un service, la page dit que ce que
  l'agent lit part chez ce service, et une copie réduite des créations s'il voit les images (`annonceDistante`), puis le
  retient (`POST /api/agent/averti`, `avertis` du réglage `agent`, 200 au plus) ; une petite marque reste sur la puce,
  l'annonce dans sa bulle. Tant que les copies n'ont pas été dites pour ce service, le serveur ne lui en joint aucune
  (`reglage_agent::copies_dites`) : il n'a que les mots. S'il refuse les images de la conversation et que le dernier
  message n'en a pas, la requête repart une fois sans elles (`passage.rs`).
- Les étapes d'un appel d'agent : `lit`, `cherche`, `ecrit`, `commande` (`axolithe-store/src/etapes.rs`).
- L'historique garde jusqu'à 8 appels par message et les noms des outils d'agent (`messages::OUTILS_D_AGENT`).

Les refus (20/12/2026, création comprise ; remplace « deux refus, plus d'outil ») :
- Un appel refusé rend son erreur exacte au modèle (pour un outil d'Axolithe : `{status: error, message, note}`, la note
  d'avant) ; ses outils ne lui sont plus retirés.
- Un outil qui n'est pas offert dans la demande (un nom inventé, une création retirée après un échec ; 21/12) n'est
  pas fait et ne finit plus le tour en échec : le modèle lit l'erreur exacte, avec ses outils, dans une note interne
  (`Demande::Inconnu`, `passage::inconnu`), et la réponse continue. L'appel n'est pas gardé comme un appel :
  l'historique ne nomme que ses outils (`axolithe_store::messages`). La frise n'a pas d'étape pour lui
  (`agent::genre`). Sans aucun outil offert, un appel finit encore le tour (`agent-outil-indisponible`).
- Avant tout refus, les arguments d'un outil d'Axolithe sont réparés comme ceux de l'agent (`axolithe_outils::arguments`)
  quand le schéma ne laisse aucun doute ; sinon il part tel quel.
- Le troisième appel identique de suite (même outil, mêmes arguments, clés dans n'importe quel ordre ; un autre appel
  entre deux remet le compte à un) n'est pas fait, sous-agents compris ; le modèle lit le texte d'Agentix, mot pour mot
  (`axolithe-boucle/src/repete.rs`).
- Le garde-fou (21/12) : après chaque bloc de 400 réponses du modèle dans un message (`PASSAGES_MAX`,
  `Modeles::passages_max`), le tour demande « Continuer ? » (`kind: continuer`, une question à la place de la saisie, répondue comme
  un accord : `Attente::Accord` sans appel, même réponse `{accord: {id, choix}}`) : Continuer ouvre un nouveau bloc,
  Arrêter finit le tour comme « Arrêter », sans erreur. Le compte (`conduite/reponses.rs`) est fait pour être partagé
  par toute la famille d'un tour (les sous-agents) : un seul membre fait poser la question, toujours dans la
  conversation principale, les autres attendent sa réponse. Après un redémarrage, la question se remontre ; le compte
  repart de zéro.
- Restent retirés, exprès : le temps d'un passage qui ne doit qu'écrire (les mots au-dessus d'une vidéo, le regard
  sur une création), après une création ratée ou arrêtée (sa consigne dit au modèle qu'il n'a plus d'outil, et la
  relancer seule pourrait coûter), à la limite des créations du message, et les lectures d'images après une lecture
  ratée (`Compteurs::lectures_coupees`). Sinon (21/12), le modèle va chercher autant d'images de prises et de
  références que la place sous le seuil de l'allègement en laisse (`Budget::images_en_place`, une image à 1 500 jetons
  corrigés par le compte du modèle) : la boucle met ce plafond dans la demande (`resourcesMax`), au plus 8 par appel.
  Au plafond, l'outil reste offert et l'appel est refusé (25/12) : retiré du début de la demande, il faisait relire toute la
  conversation, et la payer chez un service.
  Fenêtre inconnue : 8 par message, comme avant. Les images jointes par l'utilisateur ne comptent pas (64 par message,
  limite d'envoi). L'Agent allumé, après une création ratée ou arrêtée et à la limite des
  créations, seuls les outils de création partent (`Compteurs::creations`, `agentTools` dans la demande) : ceux de
  l'agent restent. Le résultat d'une création qui n'a rien produit le dit au modèle : `echec` (« Aucun outil n'est
  disponible… ») l'Agent éteint, `echec_agent` (les outils de création partis, les autres restent) l'Agent allumé ;
  les deux deviennent `echec_passe` après un nouveau message. `echec_agent` n'est pas passé par le banc : Léo
  l'essaie lui-même.
- Une conversation résumée (25/12, `axolithe_agent::compaction`) : le résumé n'est lu que par le modèle ; ce que l'application comprend
  des mots de l'utilisateur se lit dans la conversation entière (`corps::conversation`). Rien n'est allégé avant lui. Le cadre a une
  taille bornée, quelle que soit la conversation : le dernier message de l'utilisateur y est toujours entier, les plus vieux y sont
  comptés (« 2-57. […] »), les plus vieilles images ne sont que nommées quand leur place manque. Arrêté pendant qu'il s'écrit, il
  n'est pas posé. Ce que le modèle a lu et pensé depuis sa dernière réponse finie ne part qu'une fois recopié dans un résumé (retiré sans
  l'être, il était relu, et le reste partait à son tour) ; sans résumé, il part comme le reste.
  On allège quand une demande, pesée juste avant de partir, ne laisserait plus sa place au résumé, jamais plus tôt (25/12 : le seuil
  reculait aussi du plus gros ajout déjà vu, jusque sous la cible ; une seule grosse lecture faisait alléger à moitié plein).
  Essai : `axolithe-boucle/tests/agent/longue.rs`, des conversations au hasard et les règles que tient chaque demande.
- La plus longue réponse (23/12, `axolithe_models::sortie`, `maxOutputTokens`) : `null`, « Automatique », est le défaut ; un nombre est
  celui de l'utilisateur, et ne change jamais. Automatique demande au modèle local toute sa fenêtre, 32 000 jetons au plus (le plafond
  d'OpenCode 1.x) : le moteur s'arrête seul quand elle est pleine. La conversation est allégée quand il en reste moins de 15 %
  (`gardee`, 4 096 au moins), et la réflexion entière ne prend que la moitié de la place (`reflexion::borner_l_entiere`). Un service
  en ligne ne reçoit aucune limite : la sienne vaut. Coupée quand même, la réponse dit par quoi (`conduite/coupee.rs`) ; un appel
  d'outil coupé n'est jamais lancé, et quand c'est le contexte qui manquait, la conversation est allégée et l'appel redemandé une
  fois. Avant l'erreur, le modèle local apprend où ça s'est coupé et quoi faire, deux fois par tour au plus. L'ancien défaut, 4 096, ne se distingue d'un choix que pour un LLM jamais réglé (`bibliotheque::origine`, au lancement).
- Un appel d'outil écrit en texte, ou que le moteur n'a pas su relire (24/12, `axolithe_agent::appel_en_texte`, le seul endroit qui
  connaît ces formes) : lisible, il se fait comme les autres ; tous ceux de la réponse, ou aucun. Illisible (`passage::Manque`), la
  réponse est jetée et redemandée au modèle local, trois fois de suite au plus (`conduite/manque.rs`). Ce qu'il lit alors n'est ni
  montré ni gardé, et sert une fois. Pas pour un service en ligne (une réponse se paie), un exemple dans du code, un texte coupé, ni
  un passage dont aucun appel n'est attendu (annonce, résumé, suite muette d'une création).
- Une réflexion qui tourne en rond (23/12, `conduite/en_rond.rs`) : le modèle local réécrit le même passage, mot pour mot, trois fois de
  suite et sur 4 000 octets au moins. Le passage est arrêté et la réponse redemandée sans réflexion, comme après une réflexion trop
  longue ; la trace garde le temps qu'elle a pris. Seule l'identité compte. La réponse, elle, peut avoir raison de se répéter (un
  tableau, une page) : elle n'est arrêtée, et gardée, que si ses 4 000 derniers octets ne sont qu'un motif de 16 au plus (24/12,
  « //// » d'un calcul qui déraille), d'où que vienne le modèle ; de même dans les paramètres d'un appel d'outil, qui ne part alors pas.
- La mémoire (25/12, `axolithe_store::souvenirs`) : ce que l'utilisateur dit de lui ou de son projet sert dans les conversations
  suivantes.
  - Retenir : la fin d'une réponse inscrit, dans la même écriture (`conduite/ecriture.rs`), les messages qu'il a écrits dans ce tour ;
    jamais ceux d'un sous-agent, d'un « Régénérer », d'une conversation hors de l'historique. Un seul veilleur
    (`routes/memoire/veilleur.rs`), au rang `Fond`, pose au modèle de petites questions (`axolithe_agent::passages::memoire`), une seule
    chose à la fois : ce qui est neuf ; puis, s'il y a des souvenirs, quelle ligne est touchée, si elle est dite changée, si elle tient
    encore, s'il y a autre chose à sa place, ce qu'elle devient. Demander autre chose cette fois, ou pour quelqu'un d'autre, ne change
    aucun souvenir. Leurs textes sont mesurés : ils ne changent pas sans une mesure avant et après.
  - Un message n'est lu que par un modèle de la maison, ou par le service en ligne qui y a déjà répondu (`a_retenir.dehors`) : en
    choisir un autre ne lui envoie rien de ce qui attendait.
  - Le modèle propose, le programme décide (`passages/memoire/verifier.rs`) : les mots viennent du message, collages et citations
    cachés ; un secret ne passe pas ; un souvenir ne tombe que si plusieurs réponses le disent, et un changement qui ne se tient pas
    ne remplace rien. Ni une page ni un résultat d'outil n'écrit un souvenir.
  - Rappeler (`conduite/memoire.rs`, `axolithe_agent::rappels`) : à la fin du premier message, 2 % de la fenêtre au plus ;
    ensuite, à la fin de chaque nouveau message, ce qui a changé ailleurs. Donné une fois, au même endroit et avec les mêmes mots à
    chaque passage : le moteur n'a rien à relire. Jamais dans les consignes : un modèle qui les lit avant ses outils (Glimmer) relisait
    tout à la conversation suivante, à chaque souvenir de plus. Un résumé du début redit tout avec lui. Tout ce qui refait la demande d'une
    conversation (`/api/context`, la demande d'un résumé) passe par ces fonctions. Un sous-agent n'en reçoit rien.
  - Un souvenir n'est jamais une permission : aucun accord n'en lit.
  - Les étapes `rappelle` et `retient` sont posées quand la page lit une conversation ou un tour, jamais écrites dans un message.
    Essais : `axolithe-server/tests/memoire.rs`, `axolithe-boucle/tests/{boucle,agent}/memoire.rs`.

## 8. Erreurs, journal, arrêt, instance

- **Erreurs** : `axolithe_core::Probleme` = un `Code` (liste fermée, `erreur.rs`), un statut, des valeurs. La phrase est
  dans `axolithe-core/textes/fr.toml`, recopiée de l'ancien serveur ; un essai vérifie que chaque code a sa phrase.
  Une erreur imprévue dit « Erreur locale inattendue… » et sa cause va au journal, jamais à la page.
- **Journal** (`tracing`) : à l'écran et dans `journaux/axolithe.<date>.log` du dossier des données, un fichier par
  jour, les 14 derniers, écrit aussitôt (sans fil à part : la ligne d'un plantage y est avant que le processus parte) ;
  `RUST_LOG` en règle le détail. La fenêtre y écrit aussi : ses échecs, pourquoi elle se ferme, l'écran de panne, et
  ses plantages (le serveur et la fenêtre ont chacun leur crochet de panique). Une erreur dite à la page est notée en
  `info` par son code, son statut et sa route (`reponse::noter_l_erreur_dite`), une fois par minute et par route, sauf
  l'accès refusé (401), ce que la page redemande d'elle-même (`busy`) et le contrôle déjà tenu ; à partir de 500, en
  `error`. Jamais le contenu d'une conversation ni d'un prompt, ni une clé, ni la question d'une adresse. L'écran de
  panne montre la fin du journal du jour le plus récent (sinon celle de `serveur.log`).
- **Arrêt propre** (Ctrl+C, SIGTERM/SIGHUP, `POST /api/shutdown`, la fenêtre) : plus d'écoute ; signal d'arrêt à ce
  qui peut s'arrêter, les programmes de l'agent d'abord (aucun ne tourne encore quand le serveur suivant, qui ne le
  reconnaîtrait pas, prend la place) ; attente du reste (30 s au plus) en prenant `Application` seul ; la file fermée ; puis la
  fermeture de chaque partie (moteurs, base : `wal_checkpoint`), les connexions (10 s), `axolithe.instance` retiré.
- **Une seule instance par dossier de données** : `axolithe.verrou` tenu (verrou du système, rendu même si le serveur
  plante) ; une seconde instance s'arrête sur `instance-deja-ouverte`, aussitôt si le serveur d'`axolithe.instance`
  répond, sinon après l'avoir attendu 10 s (un serveur qui s'arrête ferme son port d'abord et rend le verrou en dernier :
  Axolithe fermé puis rouvert aussitôt le trouvait encore là). `axolithe.instance` dit `{pid, port, version, controle}`
  à la fenêtre et au lanceur.
- **Le port et une seule fenêtre** (`lanceur::port`, seul à en décider) : `--port`, sinon celui du serveur qui tient ce
  dossier (`axolithe.verrou` dit qu'il vit, `axolithe.instance` où il écoute), puis `AXOLITHE_PORT` : un port donné ne change
  jamais, pris, il est dit. Sinon le premier libre de `PORTS` (8787, puis cinq autres), sans rien demander à ce qui tient
  les autres : un autre programme, une plage réservée par Windows ou un Axolithe d'un autre dossier n'empêchent plus
  d'ouvrir. Toujours le même ordre, 8787 dès qu'il est libre : la page garde son stockage par port. Pris entre le choix et
  l'écoute, `axolithe serve` sort avec `PORT_PRIS` et est relancé sur un autre (`lancer_et_attendre`) ; une relance et une
  mise à jour gardent le port. Une seule fenêtre par dossier de données : elle tient le port du serveur moins un
  (`lanceur::une_fenetre`), libre lui aussi pour que la paire soit choisie ; relancée, elle remet la première devant et
  s'arrête, celle d'un autre dossier (la demande dit l'empreinte du sien) s'ouvre à côté.

## 9. Les données

- **Le programme** : là où l'installeur le met (Windows `%LOCALAPPDATA%\Programs\Axolithe`, Mac `/Applications`,
  Linux `~/.local/opt/axolithe`). Dedans (Mac : `Axolithe.app/Contents/Resources`) : `versions/<version>/` (le programme
  `axolithe`, sa page `public/`, `runner/`, `outils/`, `manifeste.json`), `actuelle.json` (la version lancée et la
  précédente : la réécrire d'un renommage est la bascule d'une mise à jour), le lanceur (`Axolithe.exe`, `axolithe`,
  `Contents/MacOS/Axolithe`, ce que visent les raccourcis), l'installeur (réparer, désinstaller) et `installation.json`
  (données, modèles, ce que l'installeur a créé et posé dans le système). `AXOLITHE_CONFIGURATION` remplace le dossier
  de configuration (une installation d'essai : le lanceur la donne). `--public-dir` la donne ; sinon le premier `public/`
  avec `index.html` à côté du programme ou au-dessus (le programme de travail trouve celle du dépôt).
- **Une mise à jour coupée** (le courant) ne laisse jamais une version qui n'a pas répondu : au double clic suivant, le lanceur la finit,
  ou remet la version d'avant et sa base (`mise_a_jour::finir_la_coupee`, d'après `update-status.json`). La base revient d'un
  renommage : un disque plein ne l'empêche pas. Un Axolithe qui s'ouvre dit la fin (`dire_la_fin`) : une version qui a servi n'est
  plus défaite, et l'installeur rouvert ne défait pas non plus celle qui est déjà en place. Celle que l'installeur pose par-dessus une
  autre s'essaie de même au premier lancement (`a_confirmer`, 24/12).
- **Un Axolithe qui ne se ferme pas** pour sa mise à jour : passé cinq minutes (un serveur sain met deux au plus), le lanceur
  l'arrête de force, lui seul (le numéro d'`axolithe.instance`, un programme de `versions/` de cette installation,
  `processus::arreter_de_force`), puis continue. Personne d'autre n'est arrêté : il est attendu. Aucun serveur n'est lancé
  tant qu'`axolithe.verrou` est tenu. La fenêtre, passée en panne entre-temps, reprend d'elle-même le serveur revenu
  (`lanceur::revenu`).
- **Les données** : `--data-dir`, sinon `AXOLITHE_DONNEES`, sinon le choix de l'installeur pour CETTE installation
  (`donnees` d'`installation.json`, à la racine au-dessus de `versions/<version>/axolithe`), sinon `dossiers.json` du
  dossier de configuration (`%APPDATA%\Axolithe`, `~/Library/Application Support/Axolithe`, `$XDG_CONFIG_HOME/axolithe`) :
  commun à la machine et réécrit par chaque installation, il ne sert plus qu'aux installations d'avant et à l'installeur,
  et une désinstallation ne le retire que s'il désigne la sienne ; sinon `%LOCALAPPDATA%\Axolithe`, `~/Library/Application Support/Axolithe/donnees`, `$XDG_DATA_HOME/axolithe`.
  Dedans : `axolithe.sqlite`, `history/` (pièces jointes, versions des maquettes, changements de l'agent), `output/` (créations, et `output/bobines/` : les fichiers que les
  bobines gardent d'elles-mêmes, comme avant), `output-manifests/` (les fiches du moteur), `thumbnails/` (vignettes,
  films des prises), `montages/sons/` (les sons apportés pour les bobines ; ceux que chaque projet avait à lui y sont renommés au lancement),
  `engines/ffmpeg/<version>/` (FFmpeg téléchargé, étape 7), `tmp/` (ce qui passe le temps d'un travail), `workflow/`, `journaux/`,
  `media-secret`, `axolithe.verrou`, `axolithe.instance`, `demarrage.json` (les temps des derniers lancements, pour la
  scène du démarrage), `fenetre/` (le profil des vues de la fenêtre : WebView2 et WebKitGTK ; un par dossier de
  données, deux dossiers ouverts à la fois ne se gênent pas ; Mac : celui du système, WKWebView n'en prend pas).
- **Le moteur Python** (`runner/`) est à côté de la page (`public/`), dans le dossier du programme ; son environnement
  dans `runtime/` des données. Celui d'une ancienne version reprise (`<ancien dossier>/data/runtime`) sert tel quel, à
  sa place, s'il a été vérifié pour les mêmes bibliothèques (même empreinte) : jamais déplacé, lié ni recopié. Une carte
  NVIDIA d'avant les RTX 20, ou un pilote d'avant CUDA 13, est refusée d'avance, avec quoi faire (`python/materiel.rs`).
- **Les modèles** : `--models-dir`, sinon `modeles` du même fichier (`installation.json`, sinon `dossiers.json`), sinon `models/` des données ; le dossier choisi
  dans les réglages de la génération (`modelsDir`) passe avant, comme aujourd'hui.
- Un dossier choisi par l'utilisateur est pris tel quel : jamais déplacé, jamais vidé par Axolithe.
- **Un dossier choisi qui manque** (disque débranché) : rien n'y est téléchargé, et l'état le dit
  (`modelsFolderMissing`, `routes/dossier_modeles.rs` : vérifié à part, jamais par `statut`, rien au repos).
- **Le moteur Python** (`runner/` : familles, workflows livrés, `downloads.json`, lus et jamais écrits) : à côté de la
  page, `<dossier parent de public/>/runner`, comme dans le dépôt ; l'installeur (étape 9) les pose ensemble.

## 10. Les services distants

- **Les demandes** passent par `axolithe_net::service::appeler` : aucune redirection suivie d'elle-même (chez le même
  service, la même demande ; ailleurs, seulement une lecture sans clé ni corps vers une adresse publique en https),
  le délai de la demande entière, l'arrêt par une `Annulation`, un fichier écrit à mesure (512 Mio au plus). Une
  erreur qui n'est pas une réponse du service, une fois la demande partie, dit qu'elle « a pu partir » : seule une
  connexion jamais établie dit le contraire. La clé ne va jamais au journal (en-tête marqué sensible).
- **Un service choisi dans les Paramètres** lit d'abord ses modèles (dix secondes au plus) : s'il refuse sa clé, il le dit là et le
  chat garde son modèle. Éteint ou sans liste, il est choisi quand même (`utiliser_si_sa_cle_vaut`).
- **La session ChatGPT** se renouvelle dans sa propre tâche : son jeton ne sert qu'une fois, et une demande arrêtée ne doit
  pas perdre le nouveau. Renouveler, se connecter et se déconnecter se passent un à la fois.
- **Une connexion inactive** ne ressert pas après quatre secondes, dans tous les clients d'`axolithe-net`
  (`CONNEXION_GARDEE`) : des serveurs ferment la leur à cinq secondes (Node, par défaut), et une demande partie au même
  instant se perd sans pouvoir être renvoyée d'elle-même (elle a pu être faite). La suite d'une création s'y perdait, sans
  rien dire.
- **Le faux fournisseur** : `AXOLITHE_FOURNISSEURS=http://127.0.0.1:<port>`, lu seulement par une compilation de mise
  au point (`axolithe_net::service::faux_fournisseur`, qu'`axolithe_distants::adresses` lit aussi),
  rien d'autre que cette forme. Chaque service sous son chemin : `/anthropic`, `/chatgpt`, `/openrouter` (le site, et
  l'API sous `/openrouter/api/v1`, chat et créations), `/runware` (`/runware/v1`, le catalogue sous
  `/runware/docs/models`). Le juge et les essais visent ainsi leurs faux services ; un programme livré ne parle qu'aux
  vrais.
- **La reprise à chaud, pour le contrôle d'interface** : `POST /api/essai/reprendre` `{dossier}` (`routes/essai.rs`,
  compilée seulement sous `debug_assertions`, derrière la même protection que toute route). Les étapes de
  `scripts/check-ui.mjs` posent des prises, un registre des dépenses, des clés en écrivant les fichiers de l'ancien
  serveur ; sous `AXOLITHE_CHECK_SERVEUR`, elles les écrivent dans un ancien dossier à part, et cette route les prend
  dans la base vivante (`axolithe_store::reprise::ajout`, lui aussi de la mise au point seulement) : la reprise elle-même
  dans une base neuve à part, puis ajoutée **sans jamais remplacer une fiche** (une conversation, une création, une
  bobine, une Distribution déjà là gardent leurs lignes ; un compteur n'est que remonté ; un média ou une clé déjà là
  restent). Les réglages du départ (`config.json`) passent, eux, par `axolithe reprendre` avant `serve`, comme ceux d'un
  utilisateur. Les clés du contrôle vont dans `cles.json` de son dossier (`AXOLITHE_COFFRE=fichier`), jamais dans le
  coffre du système. `axolithe-livrer` refuse un programme qui contient `/api/essai` ou `AXOLITHE_FOURNISSEURS`.
  Les étapes du chat imitent la réponse du modèle : sous `AXOLITHE_CHECK_SERVEUR`, le contrôle répond lui-même à
  `POST /api/tours` et à ses réponses (`/reponse` vérifiée dans la forme que la route prend), et fait dire au fil ce que
  le vrai tour dirait par `POST /api/essai/fil` `{tour, conversationId, evenement}` (même fichier, mêmes conditions),
  lu dans `axolithe_boucle::evenement::EvenementTour`, le type que la boucle publie : un événement qu'elle ne sait pas
  dire est refusé (400). Ces étapes vérifient ce que la page montre ; le vrai tour, les essais d'`axolithe-boucle`.
  Quand une étape cesse d'imiter un modèle prêt, `POST /api/essai/statut` fait redire au serveur son propre état sur le
  fil : la page servie par Rust ne relit pas `/api/status` d'elle-même.
- **Une création cloud** (`axolithe_create::distant`) : l'accord de cette demande à ce prix, à chaque fois ; la ligne du
  registre écrite AVANT l'envoi, son issue après ; une coupure entre les deux laisse la ligne « sent » (comptée), dite
  perdue de vue au lancement suivant quand son travail est connu, et « Retrouver » la relit d'une seule demande de suivi :
  jamais un second envoi automatique. Arrêtée pendant son envoi (ou Axolithe fermé), une création attend encore 15 s
  la réponse du service : une image ou un son, qui n'y est qu'une fois, est rangé quand même. Une tâche de Runware a son identifiant dans sa
  ligne dès avant l'envoi. Un fichier payé que le disque refuse reste en mémoire ; écrit sans sa prise, sa ligne dit où : « Retrouver » le
  range sans rien redemander au service. Sans rien à relire, il dit ce qui est perdu. Un service qui répond ne pas la connaître (404, 410) ne la rend pas ratée : comptée, à retrouver (24/12). Une création à la fois, cloud compris : `Genre::Creation`, `MoteurCreation` seul.

## 11. Vérifier

- `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`,
  `cargo deny check` (dans `rust/`).
- Linux : `rust/outils/linux.sh` (Docker, image `rust` officielle) : `axolithe` sans la fenêtre compilé sans aucune
  bibliothèque graphique, puis, avec `libwebkit2gtk-4.1-dev libxdo-dev libayatana-appindicator3-dev`, fmt, clippy et
  les essais de tout le workspace.
- Le programme livré : `cargo run -p axolithe-livrer --release` (`rust/outils/livrer`) : aucun chemin de ce poste
  dedans, sa taille, la liste de ses bibliothèques et licences (`BIBLIOTHEQUES.txt`, celle de Windows gardée dans
  `crates/axolithe/`), aucune GPL seule. Elle est installée avec la licence d'Axolithe et `THIRD_PARTY_NOTICES.md` : une bibliothèque de
  plus, dans le programme ou dans la page, y est nommée dans le même enregistrement (24/12). La fenêtre sous Mac n'a pas pu être vérifiée depuis Windows
  (objc2-exception-helper se compile en C).
- Mac, sans Mac : `cargo clippy --target aarch64-apple-darwin --all-targets -p <crate>` vérifie les crates sans code C
  (toutes sauf `axolithe-store`, `axolithe-net` et ce qui en dépend : SQLite et ring se compilent en C et demandent le
  SDK d'Apple ; de Windows vers Linux, `rust/outils/linux.sh`). Rien n'est
  lancé ni essayé sur Mac tant qu'aucun Mac (ou machine d'intégration Mac) n'est disponible.
- L'installeur : `rust/outils/linux-installeur.sh` (Docker, sans fenêtre : fabriquer, installer, ouvrir,
  désinstaller) ; sous Windows, `installer-axolithe --racine-essai <dossier>` redirige tout, registre compris.
  `rust/outils/essai-installeur.mjs` conduit le vrai, voilé : chaque écran, la souris et le clavier, un parcours entier, le temps d'ouverture.
  `rust/outils/essai-publication.mjs` : de la clé (jetable) à la copie installée qui se met à jour.
- Ce que l'installeur sait d'une fois sur l'autre : `installation-en-cours.json` (le programme, coupé), puis
  `installation-suite.json` (ce qui reste à télécharger) dans l'installation ; `en-cours.json` (où une première
  installation a commencé) et `gardes.json` (où sont les créations laissées par une désinstallation) dans la configuration.
- Le juge (`rust/juge/`) pose les mêmes demandes à l'ancien et au nouveau serveur et compare les réponses.
- La page servie par Rust : `axolithe serve --port 0 --data-dir <vide> --public-dir public`, puis le contrôle
  d'interface (`AXOLITHE_CHECK_SERVEUR`, voir `scripts/check-ui.mjs`).

## 11. La création (étape 5, `axolithe-create`)

Aujourd'hui `ToolRuntime` (lib/tool-runtime.mjs) est une seule classe à états implicites : `pending`, `ran`, `series`,
`turns`, `job`, `active`, `gpuBlocked`, `kept`, `owed`, posés et lus partout. Demain, des types ; le comportement, les
routes et les phrases ne changent pas.

- **`Proposition`** (`proposition.rs`) : ce qu'un appel demande (du modèle ou de la main de l'utilisateur), résolu une
  fois : le workflow lu et son empreinte, les arguments et ceux de l'accord, le travail préparé pour le moteur, les
  entrées résolues (`Entree` : sa place, son rôle, son nom, d'où elle vient), celles tenues et grisées, les notes, ce que
  l'utilisateur a choisi (LoRA, caméra, distribution, maquette, caméra d'un clip refilmé), son départ (`Depart` : seule
  si les réglages le disent, attend « Générer », suit sa série) et sa place dans une série. Elle vit dans
  `Propositions` ; ses états sont fermés (`Vie` : proposée, dans la file, attend un téléchargement) et elle en sort de
  quatre façons, chacune sous le verrou : **acceptée** (retirée, elle devient un travail : deux acceptations n'en lancent
  qu'une), **refusée** (`cancel`), **remplacée** (une révision rend une nouvelle proposition, nouvel identifiant et nouveau
  jeton) ou **écartée** (32 au plus : la plus ancienne qui n'attend ni la file ni un téléchargement). Le temps n'en fait
  partir aucune, d'ici ou payante (24/12) : ce qui a pu changer est relu à l'accord (workflow, références, fichiers ;
  compte, plafond, prix et ce que le modèle fait).
- **`Travail`** (`travail.rs`) : une création acceptée, ses états fermés (`EtatTravail` : vérification, libération,
  génération, rendu, relance, faite, échouée, arrêtée ; écrits `checking`… comme avant). Il prend sa place dans la file
  (`Genre::Creation` : `Carte(c)` seul et `MoteurCreation` seul, annulable) à l'accord et la garde jusqu'à la carte
  rendue : c'est `active`. La carte pas rendue (libération ratée), la place reste tenue jusqu'à « Reprendre »
  (`recover`) : c'est `gpuBlocked`. Le moteur génère sous cette place (`MoteurPython::generer`), il n'en reprend pas
  une seconde. Le dernier travail reste lisible (`/api/tools/job`) jusqu'au suivant. Arrêté, il retient où il en était à cet
  instant (`part`, 23/12) : ceux qui le suivent (le tour, la file, la trace, la page) ne le regardent que de temps en temps.
- **La veille attend** (`axolithe-machine::eveil`) : de son accord à sa fin, une création (d'ici ou payante) retient la veille de
  l'ordinateur, pas celle de l'écran ; la file la retient aussi tant qu'elle partira seule. Rendue 60 s après la dernière
  garde (la création suivante), jamais tenue pour « Générer », un téléchargement, « Reprendre » ni une file en pause.
  Windows : `PowerCreateRequest` ; Linux et Mac : la garde ne fait rien.
- **Une prise n'est jamais perdue** : avant que le moteur ne reçoive le travail, une ligne `creations_en_cours` de la
  base garde la fiche de la prise à venir (sans ses sorties), le nom du fichier que le moteur écrira (`outputName`) et
  son `callId`. La prise rangée (`prises::mettre`), la ligne part dans la même transaction. Au lancement, chaque ligne
  restante est reprise : le fichier du moteur trouvé sous son nom, la prise est rangée (même identifiant : rangée deux
  fois, c'est la même) ; sinon les fichiers à moitié écrits sont effacés et la ligne retirée. De même quand le moteur
  répond une erreur, ou que « Arrêter » arrive, après avoir écrit le fichier ENTIER et sa fiche : la prise est rangée
  (`reponse_ecrite` : chaque fichier à sa place et non vide) ; sinon rien. La base la refuse (un disque plein) : montrée dans
  cette session, sa ligne reste, et le lancement suivant la range ; payante, sa ligne du registre reste à retrouver (24/12). La page fermée ou la
  conversation supprimée n'y changent rien : le serveur range, pas la page.
- **Les séries** (`Series`) : les prompts qui restent, le contexte de l'appel, 16 au plus (une commencée part la dernière). Le modèle
  de chat local laissé hors de la carte entre deux images (« dû ») : un minuteur de la série, pas un verrou. La série
  reste du modèle de sa dernière image, même si le modèle par défaut change pendant qu'elle avance.
- **Le modèle de chat**, vu de la création : le trait `ModeleDeChat` (local ou non, prêt, arrêter, démarrer, ce qu'il
  pèse). Sans modèle local, après une création, les modèles restent sur la carte cinq minutes.
- **Le catalogue des outils** (le workflow d'un appel, ses notes, le Studio, les modèles d'une carte) : des fonctions
  pures d'`axolithe-agent::catalogue`, sur la liste des workflows que la création lui donne.
- **`Createur`** (`createur.rs`) est ce que les routes et la boucle de l'agent (étape 6) appellent : `proposer`,
  `reviser`, `accepter`, `refuser`, `arreter`, `etat` (suivre), `relancer`, `refaire`, `suivante`, `finir_serie`,
  `reprendre_au_lancement`. Il ne dépend que de ses traits (`Monde` : la base, les fichiers, le moteur, la liste des
  workflows), que le serveur implémente et que les essais remplacent.

## 12. Compiler et essayer

Il faut un Rust stable récent (1.89 au moins) et, sous Windows, les outils C++ de Visual Studio. Node 22 sert aux essais
et à la fabrication de l'installeur ; le programme s'en passe. Après un clone : `git config core.hooksPath .githooks`,
sans quoi les contrôles d'avant enregistrement ne tournent pas.

```
cd rust
cargo run -p axolithe -- serve --port 8797 --data-dir <dossier d'essai> --public-dir ../public   # le serveur seul
cargo run -p axolithe                                                                          # avec sa fenêtre
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo deny check                                                                             # licences et failles
cd ..
node --test tests/*.mjs                              # la page
AXOLITHE_CHECK_NO_GPU=1 node scripts/check-ui.mjs      # le navigateur invisible, données à part
node scripts/check-ui.mjs --part=2                   # une seule de ses parts, pour travailler (scripts/check-ui-parts.mjs)
```

- Dans les essais, jamais le vrai coffre de clés : `AXOLITHE_COFFRE=memoire`.
- L'installeur : `node rust/outils/fabriquer.mjs`, résultat dans `rust/target/paquet/` (avec `CARGO_TARGET_DIR`,
  dans son `paquet/`). La version avance d'un cran par enregistrement : enregistrer avant de fabriquer. Son dessin est
  dans `rust/crates/axolithe-setup/interface/`, à part de la logique ; il reprend les valeurs, les polices et les
  composants de `public/`, servis par `src/fenetre/page.rs` (une pièce de plus y est à ajouter, un essai le rappelle).
- Les programmes livrés tiennent Visual C++ en eux (`+crt-static`) : un Windows neuf ne l'a pas, et ne les ouvrirait pas ;
  `fabriquer.mjs` refuse d'emballer un programme qui le demande. llama.cpp et PyTorch en ont besoin quand même : il est
  posé quand il manque (`axolithe-models/src/visual_cpp.rs` : le fichier officiel de Microsoft, sa signature vérifiée avant de
  le lancer), par l'installeur (sa ligne) et par le programme au moment où un moteur en a besoin. Rien sous Linux ni Mac.
- Essayer l'installeur sans rien écrire chez soi : `--racine-essai <dossier>`.
- Essayer la fenêtre sans la montrer : compiler avec `--features pilotage`, `AXOLITHE_FENETRE_VOILEE=1` (l'installeur :
  compilation de mise au point et `AXOLITHE_INSTALLEUR_VOILE=1`), et lancer sans console (`CreateNoWindow`).
- Coupures du chat avec de faux moteurs : compiler `axolithe` et `axolithe-juge-relais` en mise au point, puis
  `node rust/juge/coupures.mjs` depuis la racine.
- Un essai asynchrone prend son dossier avec `axolithe_essais::dossier()`, pas `tempfile::tempdir()` : ce qui tourne
  encore à la fin tient la base, et Windows garderait le dossier sans rien dire.
- Un essai attend l'état qu'il vérifie (`axolithe_essais::attendre_que`, une minute et demie au plus), jamais une durée :
  Axolithe est fabriqué sur quatre cœurs. Ses ports viennent de `port_libre` et `PortMuet`. Rien n'y dépend de l'ordinateur :
  chez GitHub, le dossier temporaire a un nom raccourci (`RUNNER~1`) et il n'y a pas de FFmpeg.
- La branche `main`, la page d'accueil chez GitHub, ne bouge que par `rust/outils/publier.mjs signer` : elle suit chaque
  version signée. Les anciennes installations Node y lisent `package.json`, qui n'a pas de `version` : elles ne s'y mettent
  pas à jour, et il ne doit pas en reprendre une.

### Le modèle de chat sur la carte

- Un modèle trop gros pour la carte s'ouvre (`axolithe-engines/src/llama/`) : ceux qu'Axolithe compte sont placés d'après
  leurs tenseurs, les autres laissés à `--fit` avec la marge d'Axolithe ; à un manque de mémoire, un cran plus bas, deux
  fois au plus (des couches choisies à la main sont suivies telles quelles). Ce qu'un moteur sait faire lui est demandé
  (`sonde.rs`), jamais déduit de sa version. La dictée et la voix comptent au contraire sur le refus de la carte.
- Le contexte de tout modèle ouvert par llama.cpp est en 8 bits, sur la carte ou en mémoire vive (`llama/arguments.rs`, 26/12) : avec Glimmer INT4 et 80 000 jetons, autant de réponses
  justes qu'en 16 bits, une lecture aussi rapide, l'écriture 5 % plus lente, et deux fois plus de conversations dans la même place.
  Aucun réglage ne le change. La dictée aussi : 314 mots faux au lieu de 318, sur 6 590 ; la voix garde ses 16 bits, ce qu'elle dit en 8 n'a pas été
  mesuré (`Lancement::seize`). Le petit contexte de ce qui devine les mots reste en 16 bits : en 8, MTP prend plus de place (son
  tampon de calcul grossit) et DFLASH n'en gagne que 0,17 Go, sans écrire plus vite. Si llama.cpp le refuse pour un modèle (des têtes qui ne se rangent pas par blocs de 32 valeurs, pas
  d'attention rapide : `profils::refuse_les_8_bits`), il se rouvre sans l'option, et c'est retenu pour les deux (`llama/retenues.rs`).
- Le contexte réglé n'est jamais changé au lancement. Quand la place manque sur la carte, dans l'ordre (`moe/conversation.rs`) :
  les experts en mémoire vive, le projecteur au processeur, la conversation en mémoire vive (`--no-kv-offload`, et c'est dit), le
  processeur seul.
- Un contexte réglé qui ralentit nettement le modèle est dit avec le plus grand qui lèverait ce frein (`propose.rs`). La
  page le propose d'un bouton sous « Le modèle se charge » ; seul ce clic change le réglage (`/api/llm/context`).
- llama.cpp réserve ses poids sur les cartes, les lit, puis demande la conversation, ses tampons, le cache d'experts et le
  projecteur. Pendant la lecture, la place est relue chaque seconde ; partie, l'ouverture est arrêtée et recommence avec
  celle qui reste (`llama/veille.rs`), deux fois au plus. Au moindre doute, elle va au bout.
- Une création qui prend la carte du modèle de chat : ce qu'il a lu est gardé dans `conversation-gardee`, puis repris à
  son retour (`llama/reprise.rs`, `/slots` de llama-server), quand cela va plus vite que de relire. Une seule à la fois,
  effacée dès la reprise, avec toute conversation supprimée, à la fermeture et au lancement ; rien sans historique.
- **Le début commun** (`llama/debut.rs`, 24/12) : les outils que toute conversation lit avant son premier mot (les consignes avec, quand
  le gabarit les écrit devant : Glimmer, Mistral) sont lus une seule fois. llama.cpp ne les partage qu'avec une place qui répond, et
  les oublie en se fermant ; Axolithe les garde donc dans le même dossier et les rend à chaque place vide avant qu'elle serve, et à la
  première dès l'ouverture. Absents, le modèle les lit quand personne ne lui demande rien, et lâche dès que quelqu'un arrive. Trois
  fichiers au plus, le plus ancien part ; leur somme est vérifiée pendant l'ouverture (llama.cpp accepte un fichier abîmé et n'écrit
  plus que des « G »). Coupés à un multiple de 512 jetons, là où le moteur coupe ses calculs : la réponse ne change pas d'un mot. Ceux
  qui tiennent des consignes ne sont pas gardés sans historique, et partent avec toute conversation supprimée.
- Dès qu'une part d'un modèle de chat va sur une carte, il est ouvert sans copie en mémoire vive (`--load-mode none`,
  `leger.rs`) : 19 Go rendus avec Qwen 4. Pas quand le moteur ne sait pas le faire, que `LLAMA_ARG_LOAD_MODE` est donnée,
  que la mémoire vive ne tient pas ce qui y reste avec 4 Go de plus, ou après deux manques de mémoire.
- Son fichier est alors lu par le cache du système, ou directement du disque (`dio`) : après deux ouvertures, l'autre façon est
  essayée une fois et la plus rapide reste, par modèle et par moteur (`llama/lecture.rs`). Un disque lent garde donc le cache.
- Les experts laissés au processeur sont alors dans une mémoire réservée, et la carte garde aussi les plus demandés
  (`moe/cache.rs`), à une ou plusieurs cartes ; jamais sans elle à plusieurs : la vitesse serait divisée par deux.
- Un modèle est ouvert depuis son fichier, jamais depuis une copie. Refusé pendant sa lecture, il est relancé une fois
  avec les valeurs gênantes de son en-tête remplacées (`--override-kv`). Ce qu'est un GGUF se lit dans son en-tête
  (`gguf/nature.rs`), pas dans son nom.
- Sous Windows, une carte NVIDIA qui déborde ne le dit pas : elle ralentit. Une fois le modèle prêt, sa carte est relue ;
  presque pleine, c'est dit, et le lancement suivant lui laisse une marge (`llama/constats.rs`).
- Ralenti par un autre programme qui tient une carte, le modèle le dit (`llama/occupee.rs`) : seulement s'il serait mieux
  placé sur cette carte vide, et jamais de ce qu'Axolithe y tient lui-même. La page garde l'avis une fois le modèle ouvert.
- Une erreur de la carte pendant l'ouverture (« CUDA error ») vaut un seul nouvel essai, un cran plus bas ; puis l'erreur
  telle que le moteur la dit.
- **Plusieurs réponses à la fois** (`llama/places.rs`, 24/12) : une à onze places (`Moteur::places`), qui ne prennent que ce qui reste
  sur les cartes. Le modèle entier est placé de nouveau avec une réserve de plus (par place, un huitième du contexte choisi, au moins
  8 192 jetons ; rien à partir de 196 608, qu'une conversation n'emplit pas d'ordinaire) ; si autre chose que le partage des couches entre
  les cartes en change, ou si la dictée ou la voix installées y perdaient la leur (`llama/invites.rs`), une de moins est essayée. `contexte()` reste
  celui qui est choisi, le plafond de chaque réponse (`--kv-unified-per-slot`). Sur une carte, il lit par 512 jetons. Une seule, et la
  ligne de lancement de toujours : moteur sans `--kv-unified-preempt`, part au processeur, carte pas mesurée ou qui a débordé, dictée, voix.
  Un échec les retire les premières, avant le DFLASH et les couches (`constats.rs`), une carte pleine dès la première fois. Les vitesses ne s'apprennent que d'une réponse
  écrite seule, d'après le journal du moteur.
- Un modèle de chat arrêté l'écrit dans `journaux/moteur.log` avec sa raison (`llama/arret.rs`) : sans cela, une ouverture
  arrêtée s'y lit comme une ouverture bloquée.
- La mémoire d'un modèle est comptée par son moteur (`llama-fit-params`, `besoin.rs`) ; nos formules ne servent que
  s'il se tait. Ce qu'un moteur a déjà dit est retenu (`llama/retenues.rs`). À plusieurs places, ses tampons de calcul sont ceux
  d'une seule, au même contexte (`llama/comptes.rs`). Les cartes sont lues au calme : relues tant qu'elles rendent de la place, une
  seconde au plus (`llama/carte.rs`).
- En Automatique : le plus petit groupe de cartes qui suffit, une carte seule plutôt que deux, celle des créations en dernier.
  À un réglage neuf (contexte, llama.cpp, modèle), sa place n'est encore qu'estimée d'après son fichier, parfois de loin (une
  fenêtre glissante n'y compte pas : Glimmer) : une fois comptée par son moteur, pendant l'ouverture, ses cartes sont choisies
  de nouveau, d'après elle, avant le lancement (`preparation.rs`, 25/12). Jusqu'à 25 % des experts hors d'une carte seule,
  elle reste plus rapide que deux : c'est la règle de départ. Entre 12 et 50 %, chaque ordinateur mesure la sienne pendant
  l'usage ordinaire (`llama/part.rs`, `moteur-cartes.json`) : l'autre façon est essayée une fois, et la plus rapide reste. Une
  carte qu'un autre programme remplit à l'ouverture n'en est plus (`a_l_ouverture`, `profils::suffisent`) ; la réponse vaut
  jusqu'à la suivante.
- Sur les cartes qu'il reçoit, un modèle est compté avec toutes, puis sans la moins libre, jusqu'à la meilleure seule ; le
  meilleur compte est gardé (`moe/cartes.rs`), le processeur seul en dernier. Un modèle dense laisse une carte qui n'en
  tiendrait pas une couche. Une carte laissée ne reçoit rien (`CUDA_VISIBLE_DEVICES`), et n'est plus la sienne pour les
  créations (`Pose::cartes`).

### Les pièges déjà payés

- Les textes envoyés aux modèles se recopient au caractère près : une description d'outil « améliorée » a déjà fait
  baisser les bonnes réponses. Mesurer avec `rust/juge/banc/`, au moins huit tirages par cas.
- Le début d'une demande ne change pas d'un passage à l'autre, sinon le moteur relit toute la conversation. Le gabarit de
  Qwen4 y écrit la réflexion : un passage muet d'un tour qui réfléchit garde `enable_thinking` et envoie un budget nul
  (`conduite/muet.rs`), jamais `enable_thinking: false`.
  Un gabarit qui ne lit que `reasoning_effort` (Muse Glimmer, NemoChonk) refuse un mot qui n'est pas à lui : ses mots sont
  demandés au moteur à l'ouverture (`/apply-template`, `llama/ecoute.rs`, `axolithe_models::effort`), sans table par modèle. Chaque
  passage d'un tour dit celui de son niveau, le plus proche accepté (le plus faible entre deux) ; se taire est un budget nul,
  ou `none`/`off` s'il les a. Ces modèles seuls prennent le tirage de leur fichier, et ce qu'il n'en dit pas d'une fiche
  connue (`profils::tirage_conseille` : NemoChonk). Les autres reçoivent la requête d'avant.
- Une demande lâchée par la page va au bout : sans la couche du § 3, fermer la page au mauvais moment laissait la carte
  « occupée » pour toujours.
- Écrire avant d'annoncer : un tour qui se dit fini avant d'être écrit peut perdre une réponse.
- Le JSON venu de l'extérieur se lit par `axolithe_core::json::lire` : la moitié d'un emoji coupé faisait refuser tout un
  fichier.
- Un essai qui échoue une fois sur dix a montré deux fois un vrai défaut : le comprendre avant de le dire fragile.
- Ne pas juger une vitesse sur deux passages, surtout pendant une compilation.
- Une création payante se note avant l'envoi et n'est jamais renvoyée toute seule.
- Windows refuse parfois un renommage un court instant (antivirus) : les écritures réessaient.

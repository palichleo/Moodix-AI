# Le portage, module par module

Une ligne par ancien module lu : où il est passé, et ce qui a été laissé de côté exprès, avec la raison. Un oubli
non écrit est une faute ; un abandon écrit est une décision. Les décisions générales : `rust/ARCHITECTURE.md`.

## Lus et portés (en tout ou en partie)

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `server.mjs` — en-têtes, `Host`, `Origin`, `Sec-Fetch-Site`, clé de la page | `moodix-server/src/securite.rs` | rien |
| `server.mjs` — `mediaKey`, `checkKey` | `securite.rs` (`cle_media`, `cle_media_valide`) | utilisés par les routes des médias, à l'étape 2 |
| `server.mjs` — `keptSecret` (`media-secret`) | `moodix-server/src/serveur.rs` (`secret_medias`) | rien ; écrit par `ecrire_entier` au lieu de `writeFile` |
| `server.mjs` — `staticFiles`, `frontend` | `moodix-server/src/page.rs` | la liste fichier par fichier : remplacée par une règle (types connus, licences exclues) |
| `server.mjs` — `jsonBody` | `moodix-server/src/corps.rs` | rien |
| `server.mjs` — `GET /api/bootstrap`, `GET /api/status` | `routes/systeme.rs` | `models` vide et état « arrêté » tant que les étapes 3 à 5 ne sont pas portées ; `controlled` toujours faux (étape 8) |
| `server.mjs` — `POST /api/shutdown` | `routes/systeme.rs` | `llamaFirst` (étape 3) ; « occupé » = un travail dans la file |
| `server.mjs` — routage restant, 404/405 | `moodix-server/src/inventaire.rs`, `routes/*.rs` (`NON_PORTEES`) | chaque route pas portée répond 501 |
| `server.mjs` — `closeApplication`, `stopApplication`, écoute, `requestTimeout`, `headersTimeout` | `serveur.rs` (`servir`, `arreter_le_travail`) | les fermetures des moteurs, de l'historique et des index : ajoutées par leurs étapes |
| `server.mjs` — fin du fichier (`--port`, signaux, `EADDRINUSE`) | `crates/moodix/src/main.rs` | `--open` (le navigateur) : la fenêtre s'ouvre elle-même à l'étape 8 ; `ATELIER_MANAGED_LAUNCH` : idem |
| `server.mjs` — verrous (`busy`, `clearingHistory`…) | `moodix-core/src/file.rs` | voir ARCHITECTURE.md § 5 : ceux des fichiers deviennent des transactions |
| `lib/update-files.mjs` — `atomicFile`, `renameWithRetry`, `atomicJson` | `moodix-core/src/fichiers.rs` | le refus de `nlink != 1` sous Windows (la bibliothèque standard ne le lit pas) ; le reste (sources des mises à jour) : étape 9 |
| `lib/engine.mjs` — `problem` | `moodix-core/src/erreur.rs` (`Probleme`) | le texte en dur : rangé dans `textes/fr.toml` |
| `lib/engine.mjs` — `defaults`, `status()` | `moodix-engines` (`reglages::ConfigLlm`, `etat::EtatModeleChat`) | le lancement, `normalizeConfig` : étape 4 |
| `lib/generation-service.mjs` — `defaults` | `moodix-create/src/reglages.rs` | `generationConfig` et le reste : étape 5 |
| `lib/generation-worker.mjs` — `status()` | `moodix-create/src/etat.rs` | le protocole et le moteur : étape 4 |
| `lib/app-sources.mjs` | `serveur.rs` (`installation`, `revision`) | le sens change : l'instance est celle du dossier des données, la révision celle du programme et de sa page |
| `lib/models.mjs` — `modelFolderName` | `routes/systeme.rs` (`dossier_du_modele`) | le reste : étape 3 |
| `lib/global-context.mjs` | `moodix-store/src/conversations.rs` (`consignes`) | rien ; `/api/settings` (étape 4) l'appellera pour les consignes globales |

## Lus pour les décisions, à porter par leur étape

| Ancien module | Étape, crate | Ce qu'il faut savoir |
|---|---|---|
| `lib/generation-service.mjs`, `lib/generation-worker.mjs` | 4-5, engines et create | une demande à la fois au moteur Python, file d'attente côté serveur, délai compté dès l'écriture, arrêt de l'arbre (`taskkill /T`) remplacé par le Job Object |
| `lib/engine.mjs` | 4, engines | `--offline`, `LLAMA_ARG_FIT=off`, relance avec plus de modèle sur le processeur en cas de mémoire manquante |
| `lib/tool-runtime.mjs` (survol) | 5, create | `active`, `gpuBlocked`, `writes`, `seen`/`left` (l'onglet propriétaire disparaît avec la boucle au serveur, étape 6), séries, `#keep`/`yieldGpu` |
| `public/app.js` — `sendMessage`, `refreshStatus` | 6, agent | les dix genres de `local_tool_request`, l'attente du modèle après une création (`backAfterCreation`), les lectures (huit par tour) |
| `scripts/launch.mjs` | 8, app | remplacé par le programme unique : la fenêtre trouve le serveur par `moodix.instance` |
| `desktop/src/main.rs` | 8, app | une seule fenêtre (port − 1), titre de la page comme canal, fermeture pendant une création, écran de démarrage |
| `tests/fixtures/fake-*.mjs` | juge | repris par `rust/juge/` |

## Étape 2, première partie : conversations, projets, prises, corbeilles, reprise

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/history.mjs` | `moodix-store/src/conversations.rs` (et `messages.rs`, `journal.rs`, `texte.rs`) | la copie `.prev`, la réparation d'un fichier abîmé (`#mend`, `#mendInTurn`, `recovered`), les copies laissées par Windows (`#found`), la file `pending`, l'index des résumés (`summaries`, `#marked`) : la base écrit en entier ou pas du tout, et la liste se lit d'une requête (4 ms à 1 000 conversations). La reprise fait une fois la réparation et `#found` sur l'ancien dossier. `/api/history` dit toujours `"recovered": []`. Une conversation à la corbeille garde ses pièces jointes dans `history/<id>/` (rien ne bouge) ; enregistrée de nouveau par un onglet qui l'avait encore, elle sort de la corbeille avec ses prises (avant : une seconde copie, la première restait 30 jours, « rendre » était refusé) ; le refus 409 « Une conversation de même identifiant… » ne peut donc plus arriver. `pruneUnsaved` : les dossiers de pièces jointes jamais enregistrés ne passent plus par la corbeille, ils sont effacés 30 jours après leur dernier fichier (`elaguer_jamais_enregistrees`) ; même délai, rien de montré entre-temps comme avant. `readGeneration` de `preview` : `couverture.rs`. |
| `lib/history-journal.mjs` | `moodix-store/src/journal.rs` (table `journal`) | la limite reste 512 Kio, comptée sur les lignes de la table ; la ligne écrite dans la transaction de ce qu'elle dit |
| `lib/projects.mjs` | `moodix-store/src/projets.rs` | un fichier de projets illisible ne bloque plus tout (il n'y a plus de fichier) ; la reprise écarte une liste que l'ancien refusait |
| `lib/gallery.mjs` | `moodix-store/src/prises.rs`, `corbeille.rs` | l'index (`#disk`, `#written`, `indexes`, `#settle`, `frozen`) : une requête lit 10 000 créations en 50 ms ; `eachAtOnce` ; les manifestes, leurs dossiers et `nlink` (plus de fichiers) ; `namedSources` des fichiers illisibles (la base n'en a pas). Une création dont plus aucune sortie n'est vivante ni à la corbeille est retirée de la base (avant : son dossier). `keepCopies` (copies d'une prise de la corbeille pour le modèle) : avec l'agent, étape 6 |
| `lib/takes.mjs` — `Takes`, `numbered` | `moodix-store/src/prises.rs` (`numeros_suivants`, `dernier_numero`, `numeros_effaces`, `numerotees`), table `compteurs_prises`, `prises_effacees` | `ready()`/`raise()` et `numberEarlierTakes` au lancement : faits une fois par la reprise. La reprise remonte un compteur resté sous le plus grand numéro de son projet (un numéro ne doit jamais être redonné) et le compte dans son rapport. `takesToOutputs`, `callsByNumber` : l'agent, étape 6 |
| `lib/erase-media.mjs` | `moodix-store/src/effacement.rs`, `corbeille.rs` | la file `effacements.json` devient la clé `effacements` des réglages, écrite dans la transaction qui retire les prises ; `texts` (fichiers illisibles) et `doubt` : sans objet avec la base. Sous Windows, « un seul nom » (`nlink`) n'est pas vérifiable par la bibliothèque standard (déjà noté pour `update-files`) |
| `lib/output-presence.mjs` | `moodix-store/src/medias.rs` (`Presence`) | rien |
| `lib/output-names.mjs` | `medias.rs` (`DOSSIERS`, `dossier_de_sortie`) | `creationName`, `modelSlug`, `outputName` : ils nomment une création, étape 5 |
| `lib/generated-media.mjs` | `medias.rs` (`fichier_genere`, `media_genere`, `Source::image_d_objet`) | `realpath` remplacé par `canonicalize` ; le reste à l'identique |
| `lib/resource-media.mjs` | `moodix-server/src/medias_servis.rs` | rien ; l'autre partie de l'étape 2 s'en servira pour `/media/resources` |
| `lib/output-manifests.mjs` | `moodix-store/src/reprise/prises.rs` (`medias`) | fait une fois par la reprise : les fiches du moteur laissées à côté des créations vont dans `output-manifests/` |
| `lib/native-messages.mjs` | `moodix-store/src/messages.rs` (`champs_natifs`, `appels_uniques`) | la liste des outils est écrite en clair (`OUTILS`) ; elle suivra lib/tasks.json avec l'étape 6 |
| `lib/global-context.mjs` | `conversations.rs` (`consignes`) | rien |
| `lib/relocate.mjs` | — | pas porté : il recolle un chemin de l'ancien dossier du programme ; avec des données séparées du programme, les chemins des modèles et de Python sont ceux de l'étape 3-4, et la reprise garde ceux de `config.json` tels quels (l'ancien dossier reste à sa place) |
| `lib/thumbnails.mjs` — `key`, `has`, `version`, `colors`, `forget`, `read` | `moodix-store/src/vignettes.rs`, `couverture.rs` | l'écriture des vignettes et des couleurs, les films et les bandes : étape 7 (table `vignettes`, fichiers dans `thumbnails/`) |
| `public/transcript.mjs` — `STUDIO_LINE`, `STUDIO_NOTE`, `BOBINE_NOTE`, `withoutStudioNote`, `conversationTitle` | `moodix-store/src/texte.rs` | le reste du module sert la page et l'agent (étape 6) |
| `public/chat-videos.mjs` — `splitVideos` | `texte.rs` (`separer_videos`) | `videoLine`, `withVideos`, `isVideo` : la page |
| `public/reference-tokens.mjs` — `imageReference`, `RESOURCE_ID`, `REFERENCE_LABEL` | `messages.rs` (`reference_d_image`), `texte.rs` | `withReference`, `withoutReference` : la page |
| `public/layout-boxes.mjs` — `layoutCaption`, `layoutTitle` | `texte.rs` (`legende`, `titre_de_conversation`) | le reste : la page et le Studio |
| `public/room.mjs` — `roomSettings` ; `public/watermark.mjs` — `WATERMARKS` ; `public/graphics-cards.mjs` — `gpuChoices` | `moodix-store/src/preferences.rs` | `applyGpuChoices` après `/api/preferences` : étape 3 |
| `server.mjs` — routes `history`, `projects`, `gallery` (GET, `persist`, `mark`), `project-gallery`, `library`, `takes/preview`, `takes/conversations`, `takes/restore`, `takes/erase`, `studio/delete`, `preferences`, `attachments`, `/media/previews`, `/media/attachments`, `/media/generated`, `/media/pictures` | `moodix-server/src/routes/donnees.rs` | `historyView`, `galleryView`, `marked`, `shown`, `coverOf`, `sendOriginal`, `eraseConversation`, `eraseTake`, `purgeBins`, `renumber`, `projectFor` portés. Laissés : `withMontages` et les bobines des Archives (`bobines: []`) viennent avec la partie bobines ; les références tirées d'une prise effacée (`eraseAround`) et ce que suivent un projet supprimé (références, bobines, Distribution) : points d'appel `AUTOUR_D_UN_EFFACEMENT` et `SUIVENT_LE_PROJET` de `corbeille.rs`, vides en attendant cette partie ; `forgetReadings`, `runtime.forgetConversation`, `runtime.writes` (la conversation dont la prise se fait) : étapes 5-6 ; `applyGpuChoices` : étape 3 ; `sessionView` (session d'une mise à jour) : étape 9. Les verrous `clearingHistory`, `persistingGallery`, `binTurns`, `historySaves`, `savingPreferences` deviennent des transactions ; « occupé » se lit dans la file (`Creation`, `ReponseChat`, `DemandeChat`, `ChargementModeleChat`) |
| `server.mjs` — `numberEarlierTakes`, `pruneUnsaved`, `purgeBins` au lancement | `routes/donnees.rs` (`au_lancement`), la reprise | `numberEarlierTakes` : la reprise ; les deux autres à chaque lancement |

### Les essais de ce domaine

Convertis (en Rust, ce qui est encore vrai) : `tests/history.mjs`, `history-guards.mjs`, `history-delete.mjs`,
`history-clear.mjs`, `global-context.mjs` (`moodix-store/src/conversations/essais.rs`) ; `gallery.mjs`, `takes.mjs`,
`erase-media.mjs`, `output-presence.mjs` (`prises/essais.rs`, `medias.rs`, `effacement.rs`) ; `projects.mjs`
(`projets.rs`, `prises/essais.rs`) ; `generated-media.mjs` (`medias.rs`) ; `chat-videos.mjs`, `reference-tokens.mjs`
(`texte.rs`, `messages.rs`), `call-ids.mjs` (première partie, `messages.rs`) ; `library-index.mjs` (le temps et le
cache des originaux : `moodix-server/tests/donnees.rs`) ; `settings-validation.mjs` pour les préférences
(`preferences.rs`). La reprise a ses essais (`reprise/essais.rs`) et un essai sur les vraies données (rapport).

Pas repris, et pourquoi :
- Ce qui vérifie les fichiers JSON de l'ancien serveur et leurs pannes : les écritures réessayées quand Windows refuse
  (`data-writes.mjs`, deux essais de `history.mjs`), les copies `.prev`, les fichiers abîmés réparés à la lecture et
  la réparation faite une seule fois à plusieurs lectures (`history-guards.mjs`), les manifestes liés ou trafiqués et
  les liens dans les dossiers de l'historique (`gallery.mjs`, `history-delete.mjs`, `history-clear.mjs`), l'index
  relu après l'écriture d'un autre objet (`library-index.mjs`), les compteurs illisibles un instant (`takes.mjs`) :
  la base n'a plus ces fichiers. Ce qui en reste dans l'ancien dossier est vérifié par la reprise.
- Ce que vérifie la page (`history-list.mjs`, la plus grande part de `library.mjs`, `detached-takes.mjs`,
  `output-presence.mjs` dans le Chat) : passent par le contrôle d'interface quand la page est servie par Rust.
- Ce qui appartient à d'autres étapes : la vignette et ses couleurs (`library-index.mjs`, `thumbnails.mjs`, étape 7),
  les bobines suivies par un projet supprimé (`projects.mjs`, partie bobines), les appels relus par leurs numéros
  (`takes.mjs` 0.6.946, étape 6), les copies du modèle d'une prise de la corbeille et la lecture par le modèle
  (`erase-media.mjs`, étape 6), la session d'une mise à jour (`history.mjs`, `history-guards.mjs`, étape 9), le
  chemin des modèles déplacés (`relocation.mjs`, étapes 3-4), les fiches du moteur à côté des créations
  (`output-manifests.mjs` : fait par la reprise, sans essai dédié), le titre demandé au modèle (`history.mjs`
  POST `/api/history/title`, étape 6), les deux suppressions de la corbeille l'une après l'autre (`erase-media.mjs` :
  les transactions s'enchaînent d'elles-mêmes, plus de file à attendre).

## La machine et les modèles (étape 3, `moodix-machine`, `moodix-models`)

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/generation-worker.mjs` et `lib/reel-export.mjs` — `endTree` (`taskkill /T /F`, `process.kill(-pid)`) | `moodix-machine/src/processus` (`Enfant::arreter`, `tuer`, `Drop`) | `taskkill` : remplacé par le Job Object (l'arbre est tué même si le serveur plante) ; l'emploi par les moteurs : étapes 4 et 7 |
| `spawn(…, { windowsHide: true })` partout | `processus::Commande` | `windowsHide` devient `CREATE_NO_WINDOW` ; `detached` (le groupe sous Linux et Mac) est toujours donné |
| `lib/model-downloads.mjs` — `#fetchOnce` (reprise par `Range`, 206 attendu, `Content-Range`, empreinte, renommage réessayé), `cut`, et ses phrases | `moodix-net` (`telecharger`) | `.part` devient `.partie` ; la reprise demande aussi `If-Range` (l'`ETag` fort ou la date gardés dans `.partie.reprise`) : sans eux, une coupure repart de zéro au lieu de compléter un fichier peut-être changé ; les pauses entre les essais, le jeton de Hugging Face et les fichiers d'un modèle restent à l'étape 3 |
| `lib/first-launch.mjs` — `diskSpace` | `moodix-core/src/disque.rs` (`place`) | `disk` (« D: », « / ») : se déduit du chemin là où la page le demande (étape 4, `/api/setup`) |

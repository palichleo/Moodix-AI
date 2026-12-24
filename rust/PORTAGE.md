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
| `server.mjs` — `GET /api/bootstrap`, `GET /api/status` | `routes/systeme.rs` | `models` vide et état « arrêté » tant que les étapes 3 à 5 ne sont pas portées ; `controlled` : une fenêtre conduit le serveur (étape 8, `controle.rs`) |
| `server.mjs` — `POST /api/shutdown` | `routes/systeme.rs` | « occupé » = un travail dans la file, une réponse du modèle de chat, un modèle qui se charge ou s'arrête ; `llamaFirst` porté à l'étape 8 |
| `server.mjs` — routage restant, 404/405 | `moodix-server/src/inventaire.rs`, `routes/*.rs` (`NON_PORTEES`) | chaque route pas portée répond 501 |
| `server.mjs` — `closeApplication`, `stopApplication`, écoute, `requestTimeout`, `headersTimeout` | `serveur.rs` (`servir`, `arreter_le_travail`) | les fermetures des moteurs, de l'historique et des index : ajoutées par leurs étapes |
| `server.mjs` — fin du fichier (`--port`, signaux, `EADDRINUSE`) | `crates/moodix/src/main.rs` | `--open` : `moodix --navigateur` (étape 8) ; `ATELIER_MANAGED_LAUNCH` : `moodix serve --controle` (étape 8) |
| `server.mjs` — verrous (`busy`, `clearingHistory`…) | `moodix-core/src/file.rs` | voir ARCHITECTURE.md § 5 : ceux des fichiers deviennent des transactions |
| `lib/update-files.mjs` — `atomicFile`, `renameWithRetry`, `atomicJson` | `moodix-core/src/fichiers.rs` | le refus de `nlink != 1` sous Windows (la bibliothèque standard ne le lit pas) ; le reste : étape 9, plus bas |
| `lib/engine.mjs` — `problem` | `moodix-core/src/erreur.rs` (`Probleme`) | le texte en dur : rangé dans `textes/fr.toml` |
| `lib/engine.mjs` — `defaults`, `status()` | `moodix-engines` (`reglages::ConfigLlm`, `etat::EtatModeleChat`) | le lancement, `normalizeConfig` : étape 4 |
| `lib/generation-service.mjs` — `defaults` | `moodix-create/src/reglages.rs` | `generationConfig` et le reste : étape 5 |
| `lib/generation-worker.mjs` — `status()` | `moodix-engines/src/python/etat.rs` (`EtatMoteurCreation`) | rien ; `progress` ajouté quand la préparation de l’environnement est dite (`generation-service.mjs` `status()`) |
| `lib/app-sources.mjs` | `serveur.rs` (`installation`, `revision`) | le sens change : l'instance est celle du dossier des données, la révision celle du programme et de sa page |
| `lib/models.mjs` — `modelFolderName` | `moodix-models/src/bibliotheque.rs` (`nom_du_dossier`) | le reste : plus bas (étape 3) |
| `lib/global-context.mjs` | `moodix-store/src/conversations.rs` (`consignes`) | rien ; `/api/settings` (étape 4) l'appellera pour les consignes globales |

## Lus pour les décisions, à porter par leur étape

| Ancien module | Étape, crate | Ce qu'il faut savoir |
|---|---|---|
| `lib/generation-service.mjs`, `lib/generation-worker.mjs` | 4-5, engines et create | une demande à la fois au moteur Python, file d'attente côté serveur, délai compté dès l'écriture, arrêt de l'arbre (`taskkill /T`) remplacé par le Job Object |
| `lib/engine.mjs` | 4, engines | `--offline`, `LLAMA_ARG_FIT=off`, relance avec plus de modèle sur le processeur en cas de mémoire manquante |
| `lib/tool-runtime.mjs` (survol) | 5, create | `active`, `gpuBlocked`, `writes`, `seen`/`left` (l'onglet propriétaire disparaît avec la boucle au serveur, étape 6), séries, `#keep`/`yieldGpu` |
| `public/app.js` — `sendMessage`, `refreshStatus` | 6, agent | les dix genres de `local_tool_request`, l'attente du modèle après une création (`backAfterCreation`), les lectures (huit par tour) |
| `tests/fixtures/fake-*.mjs` | juge | repris par `rust/juge/` |

## Étape 2, première partie : conversations, projets, prises, corbeilles, reprise

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/history.mjs` | `moodix-store/src/conversations.rs` (et `messages.rs`, `journal.rs`, `texte.rs`) | la copie `.prev`, la réparation d'un fichier abîmé (`#mend`, `#mendInTurn`, `recovered`), les copies laissées par Windows (`#found`), la file `pending`, l'index des résumés (`summaries`, `#marked`) : la base écrit en entier ou pas du tout, et la liste se lit d'une requête (4 ms à 1 000 conversations). La reprise fait une fois la réparation et `#found` sur l'ancien dossier. `/api/history` dit toujours `"recovered": []`. Une conversation à la corbeille garde ses pièces jointes dans `history/<id>/` (rien ne bouge) ; enregistrée de nouveau par un onglet qui l'avait encore, elle sort de la corbeille avec ses prises, et les messages que cet onglet n'avait pas restent dans ses versions gardées (avant : une seconde copie, la première restait 30 jours, « rendre » était refusé) ; le refus 409 « Une conversation de même identifiant… » ne peut donc plus arriver. `pruneUnsaved` : les dossiers de pièces jointes jamais enregistrés ne passent plus par la corbeille, ils sont effacés 30 jours après leur dernier fichier (`elaguer_jamais_enregistrees`) ; même délai, rien de montré entre-temps comme avant. `readGeneration` de `preview` : `couverture.rs`. |
| `lib/history-journal.mjs` | `moodix-store/src/journal.rs` (table `journal`) | la limite reste 512 Kio, comptée sur les lignes de la table ; la ligne écrite dans la transaction de ce qu'elle dit |
| `lib/projects.mjs` | `moodix-store/src/projets.rs` | un fichier de projets illisible ne bloque plus tout (il n'y a plus de fichier) ; la reprise écarte une liste que l'ancien refusait |
| `lib/gallery.mjs` | `moodix-store/src/prises.rs`, `corbeille.rs` | l'index (`#disk`, `#written`, `indexes`, `#settle`, `frozen`) : une requête lit 10 000 créations en 50 ms ; `eachAtOnce` ; les manifestes, leurs dossiers et `nlink` (plus de fichiers) ; `namedSources` des fichiers illisibles (la base n'en a pas). Une création dont plus aucune sortie n'est vivante ni à la corbeille est retirée de la base (avant : son dossier). `keepCopies` (copies d'une prise de la corbeille pour le modèle) : avec l'agent, étape 6 |
| `lib/takes.mjs` — `Takes`, `numbered` | `moodix-store/src/prises.rs` (`numeros_suivants`, `dernier_numero`, `numeros_effaces`, `numerotees`), table `compteurs_prises`, `prises_effacees` | `ready()`/`raise()` et `numberEarlierTakes` au lancement : faits une fois par la reprise. La reprise remonte un compteur resté sous le plus grand numéro de son projet (un numéro ne doit jamais être redonné) et le compte dans son rapport. `takesToOutputs`, `callsByNumber` : l'agent, étape 6 |
| `lib/erase-media.mjs` | `moodix-store/src/effacement.rs`, `corbeille.rs` | la file `effacements.json` devient la clé `effacements` des réglages, écrite dans la transaction qui retire les prises ; `texts` (fichiers illisibles) et `doubt` : sans objet avec la base. « Un seul nom » (`nlink`) se lit partout, Windows compris (`moodix_core::fichiers::nombre_de_noms`, par `winapi-util`) : un fichier qu'un autre programme tient attend le passage suivant |
| `lib/output-presence.mjs` | `moodix-store/src/medias.rs` (`Presence`) | rien |
| `lib/output-names.mjs` | `medias.rs` (`DOSSIERS`, `dossier_de_sortie`, `modele_en_nom`, `nom_de_creation`, à l’heure locale par `jiff` sur les trois systèmes) | `outputName` (le nom qu'un travail demande au moteur) : étape 5 |
| `lib/generated-media.mjs` | `medias.rs` (`fichier_genere`, `media_genere`, `Source::image_d_objet`) | `realpath` remplacé par `canonicalize` ; le reste à l'identique |
| `lib/resource-media.mjs` | `moodix-server/src/fichier_servi.rs` (de la partie 2b), et `routes/donnees.rs` (`servir_fichier` : l'original d'une prise gardé pour de bon par le navigateur une minute après son écriture, comme `sendOriginal`) | rien |
| `lib/output-manifests.mjs` | `moodix-store/src/reprise/prises.rs` (`medias`) | fait une fois par la reprise : les fiches du moteur laissées à côté des créations vont dans `output-manifests/` |
| `lib/native-messages.mjs` | `moodix-store/src/messages.rs` (`champs_natifs`, `appels_uniques`) | la liste des outils est écrite en clair (`OUTILS`) ; elle suivra lib/tasks.json avec l'étape 6 |
| `lib/global-context.mjs` | `conversations.rs` (`consignes`) | rien |
| `lib/relocate.mjs` | — | pas porté : il recolle un chemin de l'ancien dossier du programme ; avec des données séparées du programme, les chemins des modèles et de Python sont ceux de l'étape 3-4, et la reprise garde ceux de `config.json` tels quels (l'ancien dossier reste à sa place) |
| `lib/thumbnails.mjs` — ce que les prises en lisent | `moodix-store/src/vignettes.rs` (`connues`, `nom`, `oublier_dans`, ajoutés au module de la partie 2b), `couverture.rs` | les films et les bandes : étape 7 |
| `public/transcript.mjs` — `STUDIO_LINE`, `STUDIO_NOTE`, `BOBINE_NOTE`, `withoutStudioNote`, `conversationTitle` | `moodix-store/src/texte.rs` | le reste du module sert la page et l'agent (étape 6) |
| `public/chat-videos.mjs` — `splitVideos` | `texte.rs` (`separer_videos`) | `videoLine`, `withVideos`, `isVideo` : la page |
| `public/reference-tokens.mjs` — `imageReference`, `RESOURCE_ID`, `REFERENCE_LABEL` | `messages.rs` (`reference_d_image`), `texte.rs` | `withReference`, `withoutReference` : la page |
| `public/layout-boxes.mjs` — `layoutCaption`, `layoutTitle` | `texte.rs` (`legende`, `titre_de_conversation`) | le reste : la page et le Studio |
| `public/room.mjs` — `roomSettings` ; `public/watermark.mjs` — `WATERMARKS` ; `public/graphics-cards.mjs` — `gpuChoices` | `moodix-store/src/preferences.rs` | `applyGpuChoices` après `/api/preferences` : `routes/cartes.rs` (`Affectation::appliquer`, appelé par `routes/donnees.rs`) |
| `server.mjs` — routes `history`, `projects`, `gallery` (GET, `persist`, `mark`), `project-gallery`, `library`, `takes/preview`, `takes/conversations`, `takes/restore`, `takes/erase`, `studio/delete`, `preferences`, `attachments`, `/media/previews`, `/media/attachments`, `/media/generated`, `/media/pictures`, `/api/gallery/thumbnail`, `/api/gallery/thumbnail-colors`, `/api/distribution/import` (`keepPicture` : `medias::garder_image_importee`) | `moodix-server/src/routes/donnees.rs` | `historyView`, `galleryView`, `marked`, `shown`, `coverOf`, `sendOriginal`, `eraseConversation`, `eraseTake`, `purgeBins`, `renumber`, `projectFor` portés. `withMontages` (`bobines::utilisations`), les bobines des Archives (`bobines::lister`), les références tirées d'une prise effacée (`references::retirer_par_origines`, d'après `corbeille::origines`), les références, bobines et Distribution d'un projet supprimé (déplacées avant lui) : branchés sur la partie 2b. Laissés : `forgetReadings`, `runtime.forgetConversation`, `runtime.writes` (la conversation dont la prise se fait) : étapes 5-6 ; `applyGpuChoices` : étape 3 ; `sessionView` (session d'une mise à jour) : étape 9. Les verrous `clearingHistory`, `persistingGallery`, `binTurns`, `historySaves`, `savingPreferences` deviennent des transactions ; « occupé » se lit dans la file (`Creation`, `ReponseChat`, `DemandeChat`, `ChargementModeleChat`) |
| `server.mjs` — `numberEarlierTakes`, `pruneUnsaved`, `purgeBins`, `montages.purgeTrash` au lancement ; `binsPass` (les corbeilles toutes les six heures) | `routes/donnees.rs` (`au_lancement`, `corbeilles_en_continu`), la reprise | `numberEarlierTakes` : la reprise ; les autres à chaque lancement, et `purgeBins` toutes les six heures (dix minutes plus tard sous une création ou une réponse). `montageSounds.sweep` (les sons importés que plus aucune bobine ne nomme) : étape 7 |
| `JSON.parse` (partout où l'ancien serveur relisait le JSON de la page, de ses fichiers ou du moteur) | `moodix-core/src/json.rs` (`lire`) : le corps des demandes, la reprise, les fiches gardées telles quelles, les paramètres d'un appel | un demi-caractère seul (`\ud83c` : un émoji coupé par `slice`, qu'écrit `JSON.stringify`), refusé par `serde_json` avec tout le texte, devient « � » : Rust ne sait pas le garder. Sans cela, la reprise écartait une conversation dont l'ancien nom coupait un émoji à 120 unités |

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

## Étape 2 — références, bobines, Distribution, vignettes

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/resources.mjs` — `Resources` | `moodix-store/src/references/mod.rs` | les fiches passent dans la base (`references_projet`, `compteurs_references`) ; les fichiers restent dans `resources/<id>/`. `mutate`/`pending` : transactions. `readers` (fermer les fichiers lus avant de supprimer) : Rust ouvre les fichiers avec le partage de suppression sous Windows, rien à fermer. `plainFolder` ne vérifie plus chaque dossier parent, seulement le dossier des références et celui de chaque référence (un parent lié, comme `/var` sur Mac, n'est pas un défaut). `close` : l'envoi tient sa place dans la file (`ImportReference`), l'arrêt l'attend ; un envoi lâché retire son dossier. Une référence sans fichier n'est plus listée « Ressource illisible » : il n'y en a plus dans la base (la reprise l'écarte et le dit) |
| `lib/resources.mjs` — `shownCatalog`, `prune`, `catalog`, `joined`, `keepStill`, `stillOf` | `references::{catalogue_montre, ranger, catalogue, jointes, garder_image, image_de}` | rien |
| `lib/resources.mjs` — `resourceCatalogPrompt`, `capableResourceTool`, `localResourceTool`, `resourceReadIds`, `refsToIds` | — | textes et outils lus par le modèle : étape 6 (agent) |
| `server.mjs` — `eraseAround` (références tirées d'une prise effacée) | `references::retirer_par_origines` | appelé par `routes/donnees.rs` après chaque effacement pour de bon (conversation, prise, purge des 30 jours) |
| `lib/resource-media.mjs` | `moodix-server/src/fichier_servi.rs` | rien ; un nombre de `Range` au-delà de 2^53 est refusé comme `isSafeInteger` le refusait |
| `lib/seen-resources.mjs` | `references/vues.rs` (`empreintes_jointes`, `non_vues`) | `SEEN_NOTE` (texte lu par le modèle) : étape 6 |
| `lib/image-size.mjs` | `moodix-store/src/image_taille.rs` | rien |
| `lib/cited-resources.mjs` — `citedNumbers` (le rangement) | `references/cites.rs` (`numeros_cites`) | l'expression régulière (`LABEL`, `listed`, `UNIT`) est refaite à la main : la bibliothèque `regex` n'a pas de regard en avant ; comparée à l'ancienne sur 23 phrases. `citedImages`, `citedSaid`, `citedAsked`, `citedUnused`, `citedMessage`, `citedNote` : ce que le modèle et la page lisent, étape 6 |
| `lib/montages.mjs` — `validateMontage`, `newMontage`, `Montages` | `moodix-store/src/bobines/` (`modele.rs`, `mod.rs`) | une bobine garde son **texte JSON exact** (champs inconnus compris) ; la page reçoit, comme avant, la bobine vérifiée. Les copies de la corbeille deviennent des lignes (`corbeille_le`) : plus de noms `-<instant>-n`. `moveProject` ne déplace plus les sons (`sons/`) : ce sont des fichiers de l'étape 7, qui les déplacera avec ses médias. `Date.parse` : seules les dates ISO 8601 sont lues (Moodix n'en écrit pas d'autres) |
| `lib/montages.mjs` — `assemblyOf`, `planName`, `soundFilesOf` | `bobines::sons_importes` pour `soundFiles` | `assemblyOf`, `planName` (et `mono`) : le film et l'export, étape 7 |
| `public/montage-model.mjs` — `MONTAGE_RATES`, `MONTAGE_LIMITS`, `TODO_LIMITS`, `montageSizes`, `usualSize`, `placed`, `montageSeconds`, `planStarts`, `isTodo` | `bobines/modele.rs` | le reste (les gestes de la piste, les tailles proposées, la règle, les ondes) est la page, qui ne change pas |
| `public/formats.mjs` — `FORMATS` | `bobines/modele.rs` (`tailles_du_format`) | seules les tailles, ce que le serveur vérifie ; une seconde copie de la liste, à tenir pareille tant que la page garde la sienne |
| `lib/distribution.mjs` — `validateMember`, `Distribution` | `moodix-store/src/distribution.rs` | un membre qui ne se lit plus garde sa place dans la base ; `castArgument` (la phrase ajoutée au prompt) : étape 5 ; `keepPicture` (`/api/distribution/import`) attend les prises |
| `public/distribution-model.mjs` — `CAST_KINDS`, `CAST_LIMITS`, `folded` | `distribution.rs` (`replie`, avec `unicode-normalization` pour NFD) | le reste (mentions, distribution d'une prise) est la page |
| `lib/thumbnails.mjs` — `Thumbnails` (clé, écriture, version, couleurs, lecture, oubli) | `moodix-store/src/vignettes.rs` | les fichiers restent dans `thumbnails/` sous le même nom ; version et couleurs dans la table `vignettes` (plus de `colors.json` écrit une seconde plus tard). `film`, `keepFilm`, `strip` : étape 7 (`oublier` retire déjà leurs fichiers) |
| `server.mjs` — routes `/api/resources*` (sauf `read`), `/media/resources`, `/api/montages/<projet>[/<bobine>]`, `save`, `remove`, `rename`, `restore`, `/api/distribution/<projet>`, `save`, `remove`, `/media/thumbs` | `moodix-server/src/routes/{references,bobines,vignettes}.rs` | `montageSounds.touch` et `reels.schedule` après `save`/`rename` : étape 7. `/api/gallery/thumbnail`, `/api/gallery/thumbnail-colors`, `/api/distribution/import` restent 501 : ils demandent les prises (`gallery.get`, `coverOf`, `gallery.put`) ; `thumbUrl` s'écrira avec `cle_media` et `vignettes::version_dans_l_adresse` |
| Reprise de `resources/`, `montages/`, `distribution/`, `thumbnails/` | `moodix-store/src/reprise/{references,bobines,distribution,vignettes}.rs` | une référence dont la fiche ou l'original ne se lit pas est écartée et dite (l'ancien serveur la listait « Ressource illisible ») ; un fichier de Distribution illisible est écarté et dit (l'ancien serveur ne pouvait plus le lire non plus) |

### Essais de ces domaines

Repris en Rust : tests/image-size.mjs (en entier), tests/seen-resources.mjs (sauf la note), tests/resources.mjs (fiches
et routes), tests/montages.mjs (vérification, fiches, corbeille, projets, Archives, illisibles),
tests/montage-model.mjs (tailles, bobines d'avant les instants), tests/distribution.mjs (membres, fiches, routes),
tests/relecture-bobine.mjs (D1), tests/thumbnails.mjs (fiches et route `/media/thumbs`), et la reprise sur un ancien
dossier fabriqué par l'ancien code (`moodix-store/essais/fabriquer.mjs`, `essais/ancien/attendu.json`).

Pas repris, et pourquoi :
- tests/resources.mjs — « native resource lookup… », « the final image review… », « a reading the model got
  wrong… », « the local model lost… », et les assertions sur `/api/resources/read` : le modèle de chat et la création
  (étapes 5 et 6). « deleting a resource closes its open media handles » : plus de registre de fichiers ouverts (voir
  plus haut). « …survives clearing history » : `/api/history/clear` est porté par les conversations.
- tests/resource-video.mjs, tests/resource-chat.mjs : la page (`public/resource-preparation.mjs`, la boîte du chat).
- tests/cited-resources.mjs, sauf les numéros trouvés : ce que le modèle et la page lisent (étape 6).
- tests/montages.mjs — « what the engine assembles », « the film of a montage… », « Un seul fichier », « Un fichier
  par prise » (deux), « a take not found is named by its instants » : le film et l'export (étape 7).
- tests/montage-model.mjs, sauf ce qui est cité plus haut ; tests/montage-gestures, montage-ui, montage-todo,
  distribution-nfd (mentions), relecture-bobine (sauf D1), thumbnails (vignettes faites par la page) : la page, qui ne
  change pas.
- tests/distribution.mjs — mentions, `castOf`, phrase « Toujours », planche, arrangeur : la page et les étapes 5-6 ;
  « (0.6.695) An image of the computer » : attend les prises.
- tests/montage-sounds, montage-arrange, montages-arrange-route, reel-export, cast-voice : étapes 6 et 7.

## La machine et les modèles (étape 3, `moodix-machine`, `moodix-models`)

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/generation-worker.mjs` et `lib/reel-export.mjs` — `endTree` (`taskkill /T /F`, `process.kill(-pid)`) | `moodix-machine/src/processus` (`Enfant::arreter`, `tuer`, `Drop`) | `taskkill` : remplacé par le Job Object (l'arbre est tué même si le serveur plante) ; l'emploi par les moteurs : étapes 4 et 7 |
| `spawn(…, { windowsHide: true })` partout | `processus::Commande` | `windowsHide` devient `CREATE_NO_WINDOW` ; `detached` (le groupe sous Linux et Mac) est toujours donné |
| `lib/model-downloads.mjs` — `#fetchOnce` (reprise par `Range`, 206 attendu, `Content-Range`, empreinte, renommage réessayé), `cut`, et ses phrases | `moodix-net` (`telecharger`) | `.part` devient `.partie` ; la reprise demande aussi `If-Range` (l'`ETag` fort ou la date gardés dans `.partie.reprise`) : sans eux, une coupure repart de zéro au lieu de compléter un fichier peut-être changé ; les pauses entre les essais, le jeton de Hugging Face et les fichiers d'un modèle restent à l'étape 3 |
| `lib/first-launch.mjs` — `diskSpace` | `moodix-core/src/disque.rs` (`place`) | `disk` (« D: », « / ») : se déduit du chemin là où la page le demande (étape 4, `/api/setup`) |
| `lib/gguf-layout.mjs` | `moodix-models/src/gguf/mod.rs` (`morceaux`, `disposition`) | un alignement nul ou négatif (`general.alignment`, aucun fichier réel) prend 32 au lieu de donner des tailles NaN |
| `lib/gguf.mjs` | `moodix-models/src/gguf/mtp.rs` (`examiner_fichier`, `remplacement`, `preparer`) | la copie se fait par `fs::copy` (sans clonage du système de fichiers) ; le nom de la copie se calcule comme avant (`mtimeMs` de Node) |
| `lib/llm-profiles.mjs` | `moodix-models/src/profils.rs`, en-tête dans `gguf/mod.rs` (`entete`) | `memoryState` : la mémoire vive est donnée par l'appelant (moodix-machine) ; `cardState` : moodix-machine ; le lancement et `ChatModel` : étape 4 |
| `lib/moe-placement.mjs` | `moodix-models/src/moe.rs`, `placement.rs` | rien |
| `lib/model-files.mjs` | `moodix-models/src/fichiers.rs` | des positions `data_offsets` négatives ou qui ne sont pas des nombres sont refusées (l'ancien code les prenait) ; les familles sont données par l'appelant (`families()` : la bibliothèque, portée ensuite) |
| `lib/llm-facts.mjs` | `moodix-models/src/faits.rs` | rien |
| `lib/llm-advice.mjs` | `moodix-models/src/conseil.rs`, table dans `donnees/llm-advice.json` | `download`, `cancel` : `conseil::telechargement`, par `telechargements::Telechargements` (un workflow `llm-<id>` de la famille `llm`, un registre qui regarde le dossier `LLMs/<dossier>`), comme l’ancien `ModelDownloads` à part ; le jeton Hugging Face du coffre est donné comme à tout modèle |
| `tests/model-files.mjs`, `tests/qwen4exp.mjs` (fichier, parts, placement, profil), `tests/llm-profiles.mjs` (en-tête, Inkling, requête, version, mémoire) | essais de `fichiers`, `moe`, `profils`, `gguf`, `conseil`, `faits` | ceux qui lancent un faux llama-server ou passent par `ChatModel` (lancement, journaux, requête envoyée) : étape 4 ; `cardState` : moodix-machine |
| `public/graphics-cards.mjs` (ce que le serveur compte) | `moodix-machine/src/cartes.rs` | `blockModel`, `sharedCards`, `shareTip`, `REASONS`, `AUTO_TIP` : le dessin du bloc, que la page garde (elle importe toujours ce module) ; le serveur n'en a besoin que de savoir si un choix peut être pris |
| `lib/gpu-devices.mjs` | `moodix-machine/src/affectation.rs` (`Planificateur`) | les cartes, les choix, le LLM et la table des usages sont donnés à chaque compte par l'appelant au lieu de fonctions gardées ; le lancement des moteurs avec ces variables, `chatApart`, `startsApart`, `dictationApart`, `measuredCard`, `voiceDevices` et le `GpuPlanner` de server.mjs : `moodix-server/src/routes/cartes.rs` (`Affectation` : les cartes lues une fois par `Direct`, les entrées du compte relues à chaque démarrage d’un moteur) ; la file connaît la carte par son rang (`Carte(n)`, 0 sur un ordinateur d’une carte), demandé à chaque création (`OptionsCreateur::carte`, `DansLaFile::carte`) ; rien essayé sur deux vraies cartes (un faux relevé, `Affectation::poser_un_releve`, mise au point seulement) |
| `tests/graphics-cards.mjs`, `tests/gpu-devices.mjs` | essais de `cartes`, `affectation` | les essais du bloc dessiné (page) restent à la page ; ceux qui lancent un moteur : `moodix-server/tests/moteurs.rs` (`deux_cartes_chaque_moteur_la_sienne`, faux llama-server) et `moodix-create/tests/creation.rs` (`sur_deux_cartes_la_creation_tient_la_sienne_et_le_chat_reste`) ; le redémarrage du moteur Python sur une autre carte (`changer_de_carte`) : pas essayé, sans Python ici |

## Les médias (étape 7, `moodix-media`, `routes/medias.rs`)

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/media-info.mjs`, `public/media-info.mjs` (lecture, `stamp`, `describe`, `stampRecord`) | `moodix-media/src/fiche.rs` | `public/media-info.mjs` reste à la page (elle lit les fiches des fichiers déposés) ; le serveur a la même lecture en Rust. `stampRecord` reçoit le chemin de chaque sortie de l'appelant (la galerie) au lieu de `generatedFile` |
| `lib/wave-levels.mjs` | `moodix-media/src/ondes.rs` | rien |
| `lib/take-film.mjs`, `runner/video/film.py` | `moodix-media/src/film.rs` (`lire_film`, `onde_de`, `choisies`) | FFmpeg au lieu de PyAV, NumPy et Pillow : le son lu en mono à 12 kHz par FFmpeg (même rééchantillonneur, swr), la bande coupée par `scale … lanczos, crop` au lieu de `ImageOps.fit`, encodée par mjpeg (`-q:v 3`) au lieu de Pillow (qualité 82) : les mêmes images choisies, pas les mêmes octets. Une vidéo sans durée déclarée prend la fin de ses paquets (lus sans décoder) |
| `server.mjs` — `filmOf`, `filmTurn`, `forgetReadings` ; `lib/thumbnails.mjs` — `film`, `keepFilm`, `strip` | `moodix-media/src/film/gardes.rs` (`Gardes`), routes `/media/films`, `/media/strips`, `/media/waves` dans `routes/medias.rs` | `waveOf` gardait les ondes lues (4 000) en mémoire : relues à chaque demande (quelques millisecondes), le navigateur garde la réponse |
| `lib/video-still.mjs`, `runner/video/still.py` | `moodix-media/src/image_fixe.rs` | FFmpeg : `-sseof` 2, 8 puis 32 s avant la fin et `-update 1` (la dernière image décodée), puis depuis le début ; la copie JPEG par FFmpeg (`-q:v 2`) au lieu de Pillow (qualité 88). Son emploi (une référence faite d'une image de vidéo) : étape 5 (moodix-create) |
| `lib/montage-sounds.mjs`, `runner/video/import_sound.py` | `moodix-media/src/sons.rs`, routes dans `routes/medias.rs` | `lender` (un second nom dans le dossier des sorties le temps d'un export) disparaît : le moteur Python ne lisait que ce dossier ; FFmpeg lit le fichier où il est. `move` (un projet qui part) : `Sons::deplacer_projet`, appelé par `/api/projects/delete`. `MontageSounds.media` : `fichier_servi::servir` |
| `runner/video/montage.py` | `moodix-media/src/assemblage.rs` | la règle « seulement un fichier du dossier des sorties » : les chemins viennent du serveur, plus d'une requête d'un autre programme ; un chemin doit être absolu, d'une extension connue et un fichier. Le manifeste et le dossier `video/` d'une création (`publish`, `output_place`) : à l'appelant (la galerie). `-filter_complex_script` devient `-/filter_complex` (FFmpeg 7 et plus). Un film trop long pour la ligne de commande se lit depuis le dossier commun de ses fichiers (et non plus le seul dossier des sorties) |
| `runner/video/watermark/*.png` | `moodix-media/filigranes/` (dans le programme, `include_bytes!`) | une copie : le moteur Python garde les siennes tant que l'ancien serveur vit |
| `public/contact-sheet.mjs` (`sheetLayout`, `contactSheet`), `public/resource-preparation.mjs` (`storyboardCount`, `prepareStoryboard`, pour une prise) | `moodix-media/src/planche.rs` | dessinées au serveur pour le modèle de chat (étape 6) : la même disposition, les mêmes tailles et le même JPEG ; les lettres d'une police à pixels, pas celles du canevas. La page garde les siennes pour les références (`prepareResource`) et la boîte du chat |
| `lib/montage-export.mjs` — `takeFiles`, `exportTakes` | `bobine::Fichiers` (trait, l'appelant le fait avec la galerie), `bobine/export.rs` (`exporter_prises`) | `exportMontage` : `routes/exports.rs` (`exporter_le_film` : `assemblage_de` + `assembler` à la priorité normale, la prise gardée, sa fiche écrite dans le fichier, ce que l'ancien moteur ne faisait pas) ; `takeFiles` : `FichiersDuServeur` (la galerie, les sons apportés lus là où ils sont) |
| `lib/montages.mjs` — `assemblyOf`, `planName` ; `public/montage-model.mjs` — `placed`, `montageSeconds`, `planStarts`, `mono`, `folderName` | `moodix-media/src/bobine/mod.rs` | lu du JSON gardé, sans dépendre de `moodix-store` (qui a ses propres `debuts`, `secondes_du_film`) ; le reste de `montage-model.mjs` est le dessin de la page |
| `lib/reel-export.mjs` — `exportReel`, `reelTakes`, `reelFilmOf`, `reelManifest`, `reelFolder`, `reelFilm` | `moodix-media/src/bobine/export.rs` | les empreintes : le même JSON (nombres écrits comme JavaScript), donc les manifestes `.bobine.json` d'avant restent valables ; le nom du fichier provisoire d'un film (`creationName('bobine-auto')`, `LEFT_FILM`) : FFmpeg écrit `.<nom>.<uuid>.tmp.mp4` à côté de `.en-cours/NNN.mp4`, que le balayage retire |
| `lib/reel-export.mjs` — `ReelExports` | `moodix-media/src/bobine/travaux.rs` (`Bobines`, trait `Monde`) | l'horloge injectée (`clock`) : les délais sont donnés (`Delais`) et les essais en prennent de courts ; chaque export prend sa place dans la file de travail (`ExportBobine`, `Lieu::Encodage`) ; le `Monde` : `routes/exports.rs` (`MondeDesBobines` : la galerie, le filigrane des préférences, « occupé » = une création qui tourne ou attend, un export à la main, l'environnement Python qui se prépare) ; `galleryTakes` : `FichiersDuServeur` (`Descriptions`) |
| `lib/reel-export.mjs` — `cpuEncoder`, `runProcess`, `enginePython`, `SCRIPT`, `reasonOf`, `endTree` | `bobine/export.rs` (`EcritureFfmpeg`), `ffmpeg/mod.rs` (`lancer`), `moodix-machine` (`Commande::priorite_basse`) | plus de Python ni de script écrit à chaque fichier : FFmpeg directement, à la plus basse priorité ; `CUDA_VISIBLE_DEVICES=-1` n'a plus d'objet (l'encodeur de la carte est choisi exprès, voir plus bas) ; l'arrêt de l'arbre : le Job Object / le gardien |
| `lib/takes-zip.mjs` | `moodix-media/src/zip.rs`, routes `POST /api/takes/zip`, `/media/zips/…` | chaque fichier lu deux fois (son CRC, puis ses octets) au lieu d'être gardé entier en mémoire ; la date de chaque fichier à l’heure locale, comme Node (`jiff`, le fuseau du système) |
| `runner/media.py`, `runner/video/export.py` | — | ce que le moteur écrit de ses propres créations : il les écrit toujours (le moteur Python reste) |

**L'encodeur H.264.** libx264 à CRF 18, comme avant, sauf si l'encodeur d'une carte encode vraiment une image de
256 × 256 (essai de quelques secondes, une fois par lancement, au premier film) : NVENC (Windows, Linux), AMF et QSV
(Windows), QSV (Linux), VideoToolbox (Mac). Un film que l'encodeur de la carte refuse est refait par libx264. **Tant
qu'une création tient une carte (la file le dit, `ffmpeg::encodeur::carte_prise`), libx264**, sans même essayer
l'encodeur de la carte : sa mémoire est à la création (l'ancien serveur encodait toujours au processeur). Pas essayé sur
la carte.

**FFmpeg.** Celui que Moodix a téléchargé (`engines/ffmpeg/<version>/`), sinon celui du système s'il a la version 7 ou
plus, libx264, aac, pcm_s16le, png, mjpeg, les filtres et les formats utilisés. Le téléchargement
(`ffmpeg::installation::installer`, versions et empreintes dans `SOURCES`) passe par `moodix-net` ; l'installation est
essayée sur un faux serveur local (archive, empreinte, extraction, version d'avant retirée). **Un export de bobine à la main le déclenche (plus bas) ; rien d'autre ni la page
ne le déclenche** : le reste à décider avec l'installeur (étape 9) ou Paramètres.

**Les routes branchées** (`routes/exports.rs`) : `GET`/`POST /api/montages/autoexport`, `POST /api/montages/export`,
`POST /api/montages/export-takes` ; `demander` après chaque `/api/montages/save` et `rename` (avec `Sons::toucher`, que
`save` ne faisait pas encore) ; un projet qui part : ses sons suivent ses bobines (`Sons::deplacer_projet`, `moveProject`).
Un export à la main prend `ExportBobine` (`Encodage` seul) en attendant ; les fichiers faits d'eux-mêmes lui laissent la
place (`occupe`). **FFmpeg absent** : un export à la main répond `ffmpeg-telechargement` (« … Moodix le télécharge (N Mo).
Recommencez… ») et lance `ffmpeg::installation::installer` en fond, un seul à la fois (la page n'attend pas) ; pas
essayé (FFmpeg est sur cette machine, et l'essai ferait un vrai téléchargement). Les fichiers faits d'eux-mêmes ne le
téléchargent jamais : leur état dit « FFmpeg est introuvable… ».

### La comparaison des films (le 15/12)

Quatre bobines fabriquées (`F:\Temp\moodix-rust\medias\comparer\`) : A (1280 × 720 : un clip de Wan à 16 i/s rempli, un
clip de LTX avec son, ajusté, volume 0,8, une image de 3 s, un trou de 1,5 s puis Wan de nouveau, une musique à 1 s,
volume 0,4) ; B (576 × 1024, 9:16, filigrane « eclipse-nom », un clip MiniMax vertical avec son à volume 1,2, un plan
qui porte déjà un filigrane, une image remplie, de la pluie) ; C (1920 × 1088, filigrane « eclipse », six prises de
1,063 s alternées, la dérive de 0.6.196, deux sons) ; D (512 × 512, un plan très détaillé, volume 1,5). L'ancien export :
`runner/video/montage.py` avec le FFmpeg 7.1 d'imageio, au processeur. Le nouveau : `assembler` (exemple
`cargo run -p moodix-media --example assembler`).

| Bobine | Images (ancien = nouveau) | Durée | Avec le FFmpeg 7.1 de l'ancien | Avec FFmpeg 7.0.2 (système) | NVENC (RTX 4070 SUPER), SSIM par plan | PSNR NVENC par plan |
|---|---|---|---|---|---|---|
| A | 384 | 16,000 s | images et son identiques au bit (fichier de même taille) | images identiques au bit ; son : écart ≤ 0,0495 (AAC), niveaux à 0,03 dB | 0,9977 / 0,9974 / 0,9993 / 0,9978 | 49,3 / 48,6 / 57,3 / 49,5 dB |
| B | 216 | 9,000 s | identiques au bit | images identiques ; son à 0,03 dB | 0,9975 / 0,9989 / 0,9997 | 47,8 / 51,9 / 57,6 dB |
| C | 153 | 6,375 s | identiques au bit | images identiques ; son à 0,02 dB | 0,9981 à 0,9984 | 50,8 à 51,5 dB |
| D | 65 | 2,708 s | identiques au bit | images identiques ; son à 0,01 dB | 0,9909 | 41,5 dB |

Niveau du son par plan (dBFS, ancien / nouveau) identique au centième avec le FFmpeg 7.1 ; écart de 0,01 à 0,08 dB
avec 7.0.2 (l'encodeur AAC de cette version). Même taille, même cadence (24 i/s), mêmes coupes, même filigrane aux
mêmes images. NVENC : fichiers 1,7 fois plus lourds (sauf D), qualité un peu en dessous de CRF 18 (PSNR 41,5 dB sur
le plan très détaillé). Temps (petits films) : 0,3 à 1,8 s pour l'ancien, 0,3 à 1,5 s pour le nouveau, NVENC pas plus
rapide sur des films si courts. **Pas essayé** : le FFmpeg 8.1 téléchargé (aucune archive téléchargée pendant ce
travail) ; un film long ; AMF, QSV, VideoToolbox ; Linux et Mac.

### Les essais

| Ancien essai | Repris | Ce qui n'est pas repris, et pourquoi |
|---|---|---|
| `tests/media-info.mjs` | `fiche/essais.rs` (8) | la lecture dans la page (`fileInfo`, `bytesInfo`) : module de la page, inchangé |
| `tests/wave-levels.mjs` | `ondes.rs` | rien |
| `runner/tests/test_montage.py` | `assemblage/essais.rs` (18, dont 7 avec FFmpeg) | le protocole du moteur (`test_the_worker_assembles…`, `…takes_the_request…`) et l'arrêt d'un tuyau fermé : le moteur ne fait plus de film ; les chemins hors des sorties : la règle n'existe plus ; `exportTo` et son nom de fichier provisoire : l'appelant donne le chemin ; la ligne trop longue : la règle du dossier commun, sans film de 200 plans |
| `runner/tests/test_film.py`, `tests/take-film.mjs` | `film/essais.rs`, `film/gardes.rs`, `moodix-server/tests/medias.rs` (film, bande, onde d'un son) | « la commande tourne à part du moteur » : plus de moteur ; une prise d'un autre fournisseur, la reprise après redémarrage (les fichiers gardés suffisent) |
| `runner/tests/test_still.py`, `tests/video-still.mjs` | `image_fixe.rs` | les outils du chat (`{"take": 25, "frame": "last"}`), la référence faite d'une image : étapes 5 et 6 |
| `runner/tests/test_import_sound.py`, `tests/montage-sounds.mjs` | `sons/essais.rs`, `moodix-server/tests/medias.rs` | un MP3 (aucun encodeur MP3 garanti pour le fabriquer), un son de plus de deux heures (trop long à fabriquer ; la règle est dans `convertir`) ; ce qui passe par les bobines et la galerie (« pas une prise », la corbeille, un projet qui part) : store et galerie |
| `tests/reel-export.mjs` | `bobine/travaux/essais.rs` (11) | « jamais un instant sans l'assemblage » (le renommage observé) : `renommer_avec_reessai` de moodix-core en répond ; la priorité basse et l'arbre arrêté : `moodix-machine/tests/processus.rs` ; le script Python : supprimé ; les routes : `moodix-server/tests/medias.rs` (`les_fichiers_d_une_bobine_et_ses_exports`, au processeur avec le FFmpeg de la machine : les fichiers faits d'eux-mêmes, le film gardé comme prise et sa fiche, un fichier par prise deux fois ; `les_sons_d_un_projet_qui_part_suivent_ses_bobines`) |
| `tests/takes-zip.mjs` | `zip.rs`, `moodix-server/tests/medias.rs` | la réponse coupée par le navigateur (l'écriture s'arrête quand le tuyau est fermé) |
| `tests/watermark.mjs` | `assemblage/essais.rs` (place et pose) | les réglages de la page (choix, Paramètres) : la page et les préférences (store) |
| `lib/system-live.mjs` | `moodix-machine/src/direct.rs` (`Direct`) | la mémoire vive et le processeur par `sysinfo` au lieu de `os` de Node (sa fréquence peut différer de quelques MHz de celle du registre) ; la place du disque par `moodix_core::disque` |
| `lib/components.mjs` | `moodix-machine/src/composants.rs`, `commande.rs` (`runVersion` : `executer`) | la ligne « Node.js » : il n'y a plus de Node (la page cache sa bulle sans elle) ; l'environnement du moteur (`nativeEnvironment`) et celui de Python (`environmentVariables`) sont donnés par l'appelant (étapes 4, 5) |
| `lib/llama-builds.mjs` — `detectDevice`, `cudaOf` | `moodix-machine/src/detection.rs` | rien |
| `lib/file-picker.mjs` | `moodix-machine/src/systeme.rs` (`choisir_fichier`) | l'abandon : la demande lâchée tue le sélecteur (Job Object), au lieu d'un signal ; toujours aucun sélecteur sous Mac, comme avant |
| `lib/open-folder.mjs`, `openBrowser` de server.mjs | `systeme.rs` (`ouvrir_dossier`, `lien_ouvrable`, `ouvrir_lien`) | l'explorateur et le navigateur ne sont pas liés à Moodix : ils restent ouverts après lui ; Mac : `open` |
| `lib/desktop-shortcut.mjs` | `systeme.rs` (`Raccourci`) | le programme visé est donné par l'appelant ; `/api/shortcut` est retirée avec le premier lancement de la page : `Raccourci` reste pour l'installeur, sans appelant dans le serveur |
| `tests/system-live.mjs`, `tests/components.mjs`, `tests/file-picker.mjs`, `tests/desktop-shortcut.mjs`, détection de `tests/llama-builds.mjs` | essais de `direct`, `composants`, `commande`, `detection`, `systeme` | aucun essai n'ouvre un vrai sélecteur, un explorateur, un navigateur ni n'écrit sur le Bureau : leurs scripts et leurs refus sont essayés, pas la fenêtre ; les bandes de courbes de la page (`tests/system-live.mjs`, dernier essai) restent à la page |
| `lib/model-downloads.mjs` — `#fetchOnce` (reprise par `Range`, 206 attendu, `Content-Range`, empreinte, renommage réessayé), `cut`, et ses phrases | `moodix-net` (`telecharger`) | `.part` devient `.partie` ; la reprise demande aussi `If-Range` (l'`ETag` fort ou la date gardés dans `.partie.reprise`) : sans eux, une coupure repart de zéro au lieu de compléter un fichier peut-être changé ; les pauses entre les essais, le jeton de Hugging Face et les fichiers d'un modèle restent à l'étape 3 |
| `lib/first-launch.mjs` — `diskSpace` | `moodix-core/src/disque.rs` (`place`) | `disk` (« D: », « / ») : se déduit du chemin là où la page le demande (étape 4, `/api/setup`) |
| `lib/llama-builds.mjs` (le reste) | `moodix-models/src/llama.rs` (`Builds`, `candidats`, `fichier_de_version`, `derniere_version`) | le téléchargement passe par `moodix-net` (`.partie` au lieu de `.part`, ses phrases pour une source qui répond mal) ; les étapes du travail (`step`) restent écrites dans le code, ce sont des états et non des erreurs ; la mise en service avec le modèle chargé et le retour à l'ancien build (`useLlama` de server.mjs) : étape 4 |
| `tests/llama-builds.mjs` | essais de `llama` | l'installation contre un faux GitHub local, avec de faux outils (décompression, essai) ; ceux qui mettent le build en service dans le moteur (`useLlama`) : étape 4 ; la reprise coupée en route est essayée par moodix-net |
| `server.mjs` — `GET /api/system`, `/api/system/live`, `/api/components`, `POST /api/links/open`, `/api/files/open`, `/api/files/choose` | `moodix-server/src/routes/machine.rs` | qui tient la carte (`who`) et la carte mesurée parmi plusieurs : les moteurs le diront (étapes 4, 5), d'ici là personne et la carte que nvidia-smi écrit ; la fenêtre de choix est refusée pendant une création ou une réponse par la file de travail, pas par les anciens verrous |
| `server.mjs` — `GET /api/llama`, `/api/llama/news`, `POST /api/llama/check`, `/api/llama/install`, `GET /api/llm/advice` | `moodix-server/src/routes/llama.rs` | `useLlama` : le build gardé est écrit dans les réglages (aucun modèle ne tourne encore ici) ; le recharger et revenir à l'ancien : étape 4 ; `POST /api/llm/advice/download`, `cancel` : portés (`conseil_telecharger`, `conseil_arreter`) ; deux départs ensemble n’en font qu’un (le dernier téléchargement est tenu pendant qu’un départ se prépare) ; l’arrêt de l’application l’arrête et l’attend comme celui des modèles |

## Le moteur Python des créations (étape 4, `moodix-engines::python`)

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/generation-worker.mjs` (tout) | `python/moteur.rs` (`Moteur`) : une seule tâche (le pilote) reçoit les ordres et ce que disent les processus, dans l'ordre | `spawnProcess` injecté : `Options::commande` ; `onLibrariesFailed` (une fonction rappelée) : un canal (`bibliotheques()`), qu'aucune erreur de l'appelant ne peut casser ; `endTree` : `moodix-machine::processus` (Windows : tué tout de suite avec son arbre, comme `taskkill /F` ; Linux et Mac : `SIGTERM` au groupe puis la force) ; des capacités données en tableau (acceptées par `typeof === 'object'`) sont refusées comme un protocole incompatible ; une ligne trop longue est comptée ligne par ligne (2 Mio) et non sur le tampon entier |
| `runner/protocol.py`, `runner/__main__.py`, `runner/engine.py` (lus, rien changé) | `python/protocole.rs` (`Methode`, `ligne_demande`, `lire`, `LecteurLignes`) | la vérification des demandes reste au moteur ; ici la liste fermée des méthodes, l'amorce `runpy` et la forme des lignes au caractère près |
| `lib/generation-progress.mjs` | `python/progression.rs` (`Horloge`, `Historique`, `jalon`, `cle`) | l'historique reste un fichier JSON (`generation-timing.json` des données) : une mesure de cet ordinateur, pas une fiche ; les états de `tool-runtime` lus par `fraction` deviennent `Phase` |
| `lib/generation-failure.mjs` | `python/echec.rs` (`expliquer`) | l'expression régulière devient une recherche de mots (sans bibliothèque) ; le résultat est un `Probleme` (codes `carte-sans-memoire`, `carte-sans-memoire-suite`, ou les mots du moteur tels quels) |
| `lib/generation-service.mjs` — `nativeProgress` | `python/progression.rs` (`lire_progression`) | le base64 est lu strictement (le moteur écrit du base64 standard, runner/preview.py) |
| `lib/python-environment.mjs` | `python/environnement.rs` (`Environnement`, `executer`, `environnement_verifie`, `preparation`, `variables`) | `fetch` d'uv : `moodix-net::telecharger` (empreinte, 100 Mio au plus) ; le dossier temporaire vient de `tempfile` (sa vérification « Dossier temporaire Python invalide » n'a plus d'objet) ; un fichier d'uv lié sous un autre nom (`nlink`) n'est refusé que sous Linux et Mac (la bibliothèque standard ne le lit pas sous Windows) ; `run` et `fetchAsset` injectés : `OptionsEnvironnement::executeur` et `sources` ; nouveau : `environnement_verifie` prend tel quel, à sa place, l'environnement d'une ancienne version dont la vérification a passé pour les mêmes bibliothèques (même empreinte), sans y rien écrire |
| `lib/update-files.mjs` — `plainFolder` | `python/environnement.rs` (`dossier_ordinaire`) | rien ; les mises à jour (étape 9) peuvent le reprendre |
| `lib/generation-service.mjs` — `start`/`#start` (`runner-config.json`, l'environnement puis le moteur), `prepareEnvironment`, `prepareOnLaunch`, `#engineNeeded`, `#librariesFailed`, `status`, `client().run` et `free`, `unload`, `close`, `save` (sa part moteur) | `python/service.rs` (`MoteurPython` : `demarrer`, `preparer`, `au_lancement`, `pas_encore_prepare`, `etat`, `creer`, `annuler`, `verifier`, `liberer`, `decharger`, `regler`, `fermer`) | `creer` prend sa place dans la file (`Genre::Creation` : la carte et le moteur seuls) et la garde jusqu'à la réponse ; `ownJob`, `stage`, `upload`, `original`, `leftTemporaries`, `syncCapabilities`, `snapshot`, les réglages eux-mêmes : la création, étape 5 ; `videoFrames`, `assembleFilm`, `makeScene`, le guide, la conversion d'un modèle : étapes 5 et 7 (le moteur sait déjà `frames`, `assemble`, `make_scene`) ; `devices`, `applyCards`, `cardInUse` : la carte se donne par `Demarrage::carte` et ses variables, le choix est à l'étape 3 (cartes) ; `moveManifests` (les manifestes d'avant rangés à part) : la reprise des données copie l'ancien dossier ; nouveau : sur un Mac, sans carte NVIDIA ou sans processeur x64, l'état dit pourquoi (`python/materiel.rs`) et rien n'est préparé — l'ancien serveur préparait 3,9 Gio pour rien sur une carte AMD |
| `lib/first-launch.mjs` — `pythonView`, `setupView` | `python/service.rs` (`vue_installation`, `vue_dossier`) | `available` est faux aussi sans carte NVIDIA (voir la ligne d'avant) ; la carte se lit par `moodix-machine::composants::version_nvidia` et `commande::executer` (`python/materiel.rs`) |
| `server.mjs` — `GET /api/setup`, `POST /api/setup/python` | `python/service.rs` (`vue_installation`, `preparer`) | routes retirées avec le premier lancement de la page (l'installeur le remplace) ; les deux fonctions restent pour l'installeur, sans appelant dans le serveur |
| `server.mjs` — `runner: generation.status()` de `/api/status`, `generation.close()` à l'arrêt, `prepareOnLaunch` au lancement | `routes/systeme.rs` (`statut`), `serveur.rs` (`arreter_le_travail`), `routes/moteur_python.rs` (`construire`, `suivre`) | l'état du moteur est dit sur le fil (`etat`) à chaque changement ; l'environnement d'une ancienne version reprise (`reprises.ancien_dossier` + `data/runtime`) sert tel quel s'il est le bon |
| `lib/python-environment.mjs` — `#fingerprint` | `python/environnement.rs` (`empreinte`) | les fins de ligne de runner/uv.lock et pyproject.toml sont lues en `\n` : une copie du dépôt extraite en `\r\n` (Windows) demandait les mêmes bibliothèques mais refaisait la vérification ; pour un dépôt en `\n` (celui de l'utilisateur, essayé le 15/12) l'empreinte est celle de l'ancien serveur, au caractère près |

### Les essais de ce domaine

| Ancien essai | Repris dans | Pas repris, et pourquoi |
|---|---|---|
| `tests/generation-worker.mjs` (11) | `moodix-engines/tests/moteur_python.rs` (11, contre un faux moteur qui est le programme d'essais relancé) | rien ; celui des programmes lancés par le moteur (« Windows only ») tourne aussi sous Linux et Mac, et vérifie qu'ils sont morts avant la réponse |
| `tests/python-environment.mjs` (12) | `moodix-engines/tests/environnement_python.rs` (13), `python/environnement.rs` (5) | le lien dur d'uv refusé : sous Linux et Mac seulement (voir plus haut) |
| `tests/generation-progress.mjs` (6) | `python/progression.rs` | rien |
| `tests/generation-failure.mjs` (3) | `python/echec.rs` | rien |
| `tests/first-launch.mjs` — « the room of a disk », « Python as the first launch sees it » | `moodix-core/src/disque.rs`, `python/service.rs`, `moteur_python.rs` (`sans_carte_nvidia_ni_sur_un_mac_rien_ne_s_installe`) | retiré avec le premier lancement de la page (`public/first-launch.mjs`) |
## Étape 3 — la bibliothèque des modèles, leurs licences et leurs téléchargements

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/families.mjs` — `families`, `check`, `family` | `moodix-models/src/familles.rs` (`lire`, `Familles`) | chaque manifeste est gardé tel qu'écrit (`manifestes`, pour `fichiers` et la page) et typé là où le serveur décide, un champ inconnu dans `autres`. Lu une fois au lancement, dans `<programme>/runner` (le dossier parent de la page) : `familyPrompt`, `familyCatalog`, `familyTemplate` servent le catalogue, la création et l'agent (étapes 5a, 5, 6) |
| `lib/model-tree.mjs` | `moodix-models/src/arbre.rs` | rien |
| `lib/native-workflows.mjs` — `workflowFiles`, `regularJson`, `#readAt`, `definitions`, une partie de `validateNativeWorkflow` | `moodix-models/src/workflows.rs` | l'en-tête du module dit ce que la validation ne couvre pas encore : c'est le catalogue (tâche 5a), avec l'état `hidden` des workflows que `definitions` ne filtre donc pas encore |
| `lib/generation-service.mjs` — `modelsDir`, `#foldersNamed`, `foldersOf`, `folderOf` | `moodix-models/src/dossiers.rs` (`DossiersModeles`, `Racines`) | `searchFolders`, `folders`, `defaultFolders` : avec le catalogue (5a) |
| `lib/model-license-list.mjs` ; `licenseOf` de lib/model-downloads.mjs ; la lecture de `runner/downloads.json` | `moodix-models/src/sources.rs` | une source qui ne se lit pas est écartée et dite au journal (l'ancien code la prenait telle quelle, et échouait plus loin) |
| `lib/model-downloads.mjs` (le reste) | `moodix-models/src/telechargements.rs` (`Telechargements`, `RegistreFichiers`) | **pas encore** : la conversion d'un fichier (`convert`, Wan 2.2 Caméra : refusée en le disant, comme l'ancien serveur sans moteur) ; la préparation du moteur d'une installation neuve (`engine`, `#prepareEngine`, `preparesEngine`, `#engineNeeded`) : le trait `PreparationDuMoteur` (`EtapeMoteur`, `prepare_le_moteur`), mis en œuvre par le serveur (`modeles::MoteurAPreparer` : `MoteurPython::pas_encore_prepare`, `demarrer` ou `Environnement::assurer`), compté dans la barre et la place du disque ; essais : trois de `telechargements/essais.rs`, et le scénario `modeles` du juge (22 sur 22, l'offre `engine` comprise) ; `repairNested` et `raise` : portés par le catalogue (5a), voir plus bas.  `onDone` aussi (`avec_fin`). Changé : le jeton est dans le coffre (plus de `huggingface-token`) ; un `.part` d'avant est repris s'il a son empreinte, sinon laissé et dit (`kept`) ; un fichier nommé deux fois n'est pris qu'une fois (l'ancien code refusait le second dossier, « existe déjà ») ; le disque d'un dossier se reconnaît par `st_dev` sous Linux et Mac, par son lecteur sous Windows (au lieu du numéro de volume) ; « en attente que Windows libère le dossier » n'est plus dit pendant les réessais du renommage d'un dossier (moodix-core ne dit pas qu'il attend) ; « la source a répondu » se lit dans `Avancee::source_repondue` au lieu de `job.reached` |
| `lib/models.mjs` (avec `modelFolderName`, plus haut) et `lib/relocate.mjs` | `moodix-models/src/bibliotheque.rs` | models.json devient une ligne `models` de `reglages` (le module ne touche pas la base : `lire`, `ecrire`) ; la file d'écritures (`pending`) : la place `ChargementModeleChat` que la route prend ; un dossier parent cherché qui ne se lit pas est sauté (l'ancien code faisait échouer toute la recherche) ; `memoryValues` vérifie les trois valeurs comme `normalizeConfig` (copié, jusqu'à ce que l'étape 4 le porte) ; `remember`, `llmSettings` : portés (`retenir`), leur route (`/api/settings`) est à l'étape 4 ; `localeCompare` refait à ses trois niveaux, comparé à Node |
| `lib/model-versions.mjs` | — | porté avec le catalogue (5a) : voir plus bas |
| `lib/model-choices.mjs`, `lib/model-table.mjs`, `lib/model-guard.mjs`, `lib/model-routes.mjs` | `moodix-agent` (`table`, `choix`, `garde`, `directeur`), `routes/capacites.rs` | portés à l'étape 6 (plus bas) |
| `server.mjs` — `GET /api/models` (`libraryView`), `POST /api/models/add`, `locate`, `select`, `remove`, `GET /api/downloads`, `POST /api/downloads/start`, `cancel`, `token`, `GET /api/model-licenses` ; `models` et `modelName` de `/api/bootstrap` | `moodix-server/src/routes/modeles.rs`, `routes/systeme.rs` | `select` et `remove` ne relancent ni n'arrêtent le modèle de chat (aucun moteur ne tourne : étape 4) ; `select` ne rend pas le chat au modèle local (`chat.use(null)`, étape 6) ; `/api/downloads/start`, la version seule et le registre des fichiers : 5a (plus bas) |
| `moodix-store/src/reprise/reglages.rs` | models.json repris dans la ligne `models` | `huggingface-token` va au coffre par `reprise/cles.rs` (étape 6, avec les autres clés) |
### Essais de ces domaines

Repris en Rust : tests/models.mjs (la bibliothèque : 15 essais de `bibliotheque` ; par HTTP : `moodix-server/tests/modeles.rs` et le
juge), tests/model-downloads.mjs (15 essais de `telechargements`, contre un serveur local : offres, dossiers des
fichiers, reprise d'un partiel d'avant, dossier arrêté à moitié, empreinte fausse, jeton, licence à conditions,
place, deux départs, coupures et pauses, sans réseau, source en erreur, arrêt, fichier partagé, adresse du Hub),
tests/llm-settings.mjs (ce que lib/models.mjs garde : la mémoire de chaque LLM, `initial`, les refus), tests/relocation.mjs
(le premier : `relocaliser`), et la ligne « Licence » de tests/models-table.mjs (comparée à l'ancien code sur les vrais
fichiers).

Pas repris, et pourquoi :
- tests/models.mjs — « switching a running model reloads only that engine… » : un modèle de chat qui tourne (étape 4) ;
  « concurrent additions… » et « …simultaneous mutations… » : les écritures passent par la place que la route prend
  (deux demandes à la fois : la seconde est refusée, comme l'ancien serveur avec `savingSettings`).
- tests/model-downloads.mjs — les essais du moteur (0.6.479, 0.6.503, 0.6.506 : sept) et de la conversion (0.6.223 :
  quatre) : étape 4 ; « …that Windows holds a moment… » : le renommage réessayé est celui de moodix-core et de
  moodix-net, essayé là ; les tokenizers rangés un niveau trop bas (0.6.506 : trois) : avec le catalogue (5a) ;
  « a gated folder asks for the hash… » et la part protégée de « cut on the way » : l'API `paths-info` du Hub n'est pas
  imitée par le serveur local (le code est porté, pas essayé) ; « a LoRA a shipped workflow names… » : la LoRA est lue
  par `manquants` comme un composant, sans essai à elle.
- tests/model-versions.mjs : repris en partie par le catalogue (5a, plus bas) ; tests/model-table.mjs, tests/models-table.mjs (sauf la licence), tests/chosen-default.mjs :
  les versions et la table des usages, pas portées (voir plus haut) ; tests/model-folders.mjs, tests/relocation.mjs (sauf
  le premier), tests/family-templates.mjs : le registre des fichiers, le catalogue et ses modèles (5a) ;
  tests/layout-downloads.mjs : la maquette du plateau (étape 5) ; tests/llm-settings.mjs (le reste) : `/api/settings`
  et le LLM conseillé (étape 4 et routes de llama.cpp).

## Étape 6, première partie — le texte envoyé au modèle de chat (`moodix-agent`)

La preuve : `rust/outils/comparer-agent.mjs` (exemple `comparer` de moodix-agent) fait produire le même texte par
l'ancien code et par moodix-agent, au caractère près ; `chatPayload`, `withoutImages`, `projectOf` et
`includeTools` y sont lus dans server.mjs et évalués tels quels. 2 854 cas, 0 différence (15/12), dont 115 du directeur et un corps sur trois avec des choix faits. Les workflows sont lus
tels que le catalogue les liste, en JSON (`serde_json::Value`, ordre des clés gardé : le texte en dépend), les
familles par `moodix_models::familles::Familles`. Le JSON est écrit par `moodix_core::json::ecrire` (nombres et
ordre des clés de `JSON.stringify` : les indices d'abord, un entier au-delà de 2^53 arrondi), jamais par
`serde_json::to_string`.

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/tasks.mjs`, `lib/tasks.json`, `lib/tasks-capable.json` | `moodix-agent/textes/` (copiés tels quels), `textes.rs` ; `appel::Verbe` (liste fermée, vérifiée contre tasks.json) | rien |
| `lib/tool-catalog.mjs` — `definitions`, `#definition`, `#serving`, `#fetchable`, `#offeredFor`, `clipsOf`, `availableSourceSchema`, `availability`, `roleSchema`, `capableTask`, `imageRoles`, `serves`, `slotsFor`, `sized`, `widen`, `accepted`, `frameCounts`, `longestOf`, `leadsChat` | `catalogue.rs` | **pas portés** (le routeur, le Studio, les cartes : étape 5 et la boucle) : `route`, `#componentsFor`, `#lorasFor`, `studio`, `actions`, `animation`, `videoModels`, `choices`, `room`, `lengths`, `lacking`, `fitInputs`, `leftWhy`, `heldWarning`, `heldNote`, `apartInputs`, `openRoles`, `verbSlots`, `referenceOf`, `framesFor`, `lengthsOf`, `finishOf`, `cameraSettings`, `studioSetting`. Une famille inconnue : le workflow ne sert aucun verbe (l'ancien code levait « Unsupported pipeline » ; le catalogue ne liste jamais un tel workflow) |
| `lib/native-workflows.mjs` — ce que les outils lisent (`effective`, `madePolicy`, `onlyRoles`, `policySchema`, les LoRA de `workflowSchema`) | `politiques.rs`, qui appelle `moodix_models::workflows` (`regles`, `travail`, portés une fois par le catalogue) | rien de recopié : la comparaison passe par ces fonctions-là |
| `lib/families.mjs` — `familyPrompt`, `chatFirst`, `chooseFor`, `exclusive`, `preference` | `politiques.rs`, `catalogue.rs`, sur `moodix_models::familles::Familles::manifestes` | rien |
| `lib/model-wording.mjs` | `formulation.rs` ; les consignes dans `textes/consignes.json` | rien |
| `lib/video-brief.mjs` — `cardBrief`, `studioBrief` | `consignes.json` (`carte`, `studio`) | le reste (le plan d'une vidéo) : les passages dédiés |
| `lib/output-tools.mjs` | `sorties.rs` (`outil_sortie`, `outil_sortie_capable`, `prises_a_lire`) | `readOutput` (la lecture dans la galerie et ses métadonnées) : la boucle |
| `lib/listed-takes.mjs` | `listees.rs` | rien |
| `public/cited-takes.mjs` — `citedIn` | `citees.rs` (motifs ancrés au lieu de « collants », voir l'en-tête) | `setupCitedTakes`, `forgetCitedTakes` : la page |
| `lib/marked-takes.mjs` | `avis.rs` | rien |
| `lib/images-asked.mjs` | `images.rs` | rien |
| `lib/remarks-tool.mjs` | `remarques.rs` | rien |
| `lib/film-tool.mjs` | `film.rs` | rien |
| `lib/proposal-question.mjs` | `question.rs` | rien |
| `lib/refused-call.mjs` | `appel_refuse.rs` | rien |
| `lib/unasked-suite.mjs` | `suite.rs` | rien |
| `lib/thin-prompt.mjs` | `prompt_mince.rs` | `passedImages` (un filtre du tool-runtime) : la boucle |
| `lib/takes.mjs` — `takesToOutputs`, `callsByNumber` | `prises.rs` | le reste était à l'étape 2 |
| `lib/resources.mjs` — `shownCatalog`, `resourceCatalogPrompt`, `capableResourceTool`, `localResourceTool`, `resourceReadIds`, `refsToIds` | `references.rs` ; `shownCatalog` est celui du store (`catalogue_montre`), mesuré comme `JSON.stringify` (`js::longueur_json` passe par `moodix_core::json::ecrire`) | rien |
| `lib/cited-resources.mjs` — `citedImages`, `citedSaid`, `citedAsked`, `citedUnused`, `citedMessage`, `citedNote` | `references.rs` | `citedNumbers` était au store (`cites::numeros_cites`) |
| `lib/seen-resources.mjs` — `SEEN_NOTE` | `consignes.json` | le reste était au store |
| `lib/model-table.mjs` | `table.rs` (`USAGES`, `entrees_locales`, `entrees_cloud`, `entrees_de_la_table`, `usages_de`, `dit_de`, `id_cloud`, `nom_cloud`) | `modelTable(...).usages` (les usages avec leurs modèles) : personne ne le lisait ; la page lit `table()`. Le `kind` de musique et de bruitages : une recherche de mots sans casse (ASCII, comme `/i` sans `u`) |
| `lib/model-choices.mjs` — `implicitDefault`, `defaultsOf` | `table.rs` (`defaut_implicite`, `defauts`) | rien |
| `lib/model-choices.mjs` — `ModelChoices` | `choix.rs` (`Choix::lire`, `poser_le_defaut`, `poser_les_mots`, `poser_l_ajout`, `poser_l_offre`) | data/model-choices.json devient la ligne `model-choices` des réglages (`Cle::ChoixModeles`, reprise par `reprise/reglages.rs`) ; chaque changement rend ce qu'il faut écrire, l'appelant l'écrit (plus de file `pending` : la base) |
| `lib/model-guard.mjs` | `garde.rs` (`verifier`, `autres`, `note_detour`, `note_personne`) | `givenOf` : l'appelant résout les médias des sources (`Donnees`, le `Fournies` du catalogue) |
| `lib/model-director.mjs` | `directeur.rs` (`usage_pour`, `diriger`, `premiers`, `table_de_la_page`, `Etat`, `appliquer_mots`) | `state()`, `#idle()` : l'appelant lit l'état (`moodix-server/src/routes/capacites.rs` : `etat_du_directeur` avec `Lecture`, `au_repos`, `premiers` pour le Studio) (workflows, choix, catalogues et prix du cloud) et décide si rien n'est choisi ; `steer` devient `diriger(entrees, defauts, verbe, arguments, a_la_main, donnees)`, que le trait `Directeur` de moodix-create appelle |
| `lib/model-prompt.mjs` — `adaptTools`, `canSay`, `cloudCallName`, `cloudLabel`, `clipsWith`, `namesOf`, `withoutOtherDefaults`, `buildTool`, `usd` | `directeur.rs` (`adapter`, `peut_dire`, `nom_d_appel_cloud`…) ; `corps::Contexte::table` l'applique dans `includeTools` | `toFixed` refait sur la valeur exacte (une moitié vers le haut, comme JavaScript) |
| `lib/unnamed-workflow.mjs` — `withChosenDefault`, `calledBy`, `givenIn` | `directeur::defaut_choisi` (sans les mots de l'utilisateur), `moodix-create/src/defaut_choisi.rs` (`avec_defaut_choisi`, avec `modele_nomme::nomme`) | rien |
| `lib/model-routes.mjs` — `/api/capabilities`, `/api/capabilities/default`, `/api/capabilities/words` | `moodix-server/src/routes/capacites.rs` | `/api/cloud/*` et les modèles CLOUD (catalogues, prix) : le service des créations cloud ; d'ici là la table n'a que les modèles locaux et `cloud` vaut `{on: false, reading: false}` |
| `lib/chat-model.mjs` — `remoteBody`, `minimalBody`, `lighterBody` | `corps.rs` (`corps_distant`, `corps_allege`) | `ChatModel`, `request`, les flux (`normalizedEvent`, `normalizedStream`, `sseOf`), `remoteRequest`, `remoteFailure`, `testConnection`, `listModels`, `estimateContext` : les fournisseurs distants et la boucle |
| `lib/llm-profiles.mjs` — `localRequest` | `corps::corps_local` (appelle `moodix_models::profils::requete_locale`) | rien |
| `server.mjs` — `chatPayload`, `withoutImages`, `includeTools` | `corps.rs` (`charge`, `sans_images`, `avec_outils`, `Contexte`) | `includeTools` ne lit plus le serveur : prises, références (déjà rangées par `prune`), créations, nom du projet, avis des autres projets, workflows, réglages sont donnés par l'appelant. Le raccourci de la bobine du modèle local (`asksForReel`, `filmRequest`) : `film::demande_de_bobine`, `film::demande_de_film`, que la boucle appelle |
| `public/app.js` — `chatRequest` | `transcription::messages_de_la_page` | la boucle `sendMessage` : tâche suivante |
| `public/transcript.mjs` — `settledNotes`, `closedCalls`, `lookNote`, `shownResult`, `madeName`, `FAILED_NOTE`, `FAILED_SETTLED`, `COPIES_SETTLED`, `UNANSWERED` | `transcription.rs`, `consignes.json` | `callNote`, `refusedLine`, `ABOUT_TAKES`, `spokenText`, `callAt`, `lastExchange`, `conversationTitle` : ce que la page montre (le titre était au store) |
| `public/image-series.mjs` — `MADE`, `MADE_TEXT`, `seriesContent`, `seriesNote`, `interrupted`, `INTERRUPTED`, `SERIES_MADE` | `serie.rs`, `consignes.json` | `runSeries` : la boucle. Un résultat d'image qui serait un tableau JSON est lu comme un objet vide (l'ancien code en recopiait les indices) |
| `lib/native-messages.mjs` — la liste des outils | `appel::Outil` | le store garde sa liste (`OUTILS`, avec les noms des anciennes versions) : un essai vérifie qu'ils s'accordent |

Ce qui diffère de JavaScript, connu et sans effet sur le texte d'aujourd'hui : un nombre au-delà de 1e308 dans un
argument (`JSON.parse` lit Infinity, serde_json refuse) ; l'opérateur `in` de JavaScript, qui trouvait aussi
`constructor` ou `toString` dans les propriétés d'un outil (refused-call). Les expressions régulières passent par
`fancy-regex` (MIT), leurs `\s`, `\d`, `\w` et `.` traduits au sens de JavaScript (`motifs::traduire`).

### Les essais de ce domaine

Repris en Rust : tests/model-wording.mjs (les deux premiers : la référence rails-wording.json, définitions, notes et
demande entière, `tests/rails.rs`), tests/refused-call.mjs (en entier), tests/images-asked.mjs (en entier)
(`tests/fonctions.rs`).

Couverts par la comparaison (`rust/outils/comparer-agent.mjs`) plutôt que réécrits un à un : chaque phrase de
tests/marked-takes.mjs, images-asked.mjs, film.mjs, unasked-suite.mjs, cited-takes.mjs, cited-resources.mjs,
remarks-tool.mjs, listed-takes.mjs, model-wording.mjs, thin-prompt.mjs et proposal-question.mjs passe par les
mêmes reconnaissances dans les deux codes, et le corps entier sur la grille. Ce que leurs assertions vérifient du
texte est donc vérifié contre l'ancien code lui-même, qui passe ses propres essais.

Pas repris, et pourquoi :
- tests/model-wording.mjs — les essais qui passent par `createApplication` (choix par défaut dans Modèles, favoris,
  bobine, « trois variantes » de bout en bout) : la boucle au serveur (tâche suivante), puis le juge.
- tests/tool-catalog.mjs, tests/native-catalog.mjs, tests/tool-proposals.mjs, tests/native-tool-runtime.mjs,
  tests/tool-runtime.mjs : le routeur, le Studio et les cartes (pas portés, voir plus haut) ; les définitions sont
  comparées par le script, `definitions` sur 8 ensembles de workflows × 4 contextes × 2 formulations.
- tests/model-prompt.mjs, tests/model-table.mjs, tests/models-table.mjs, tests/chosen-default.mjs : la table, les choix, le
  directeur et `adaptTools` sont comparés à l'ancien code lui-même (le vrai `ModelDirector`, 8 jeux de choix, un faux
  service cloud) ; leurs routes par HTTP : `moodix-server/tests/capacites.rs` ; `withChosenDefault` :
  `moodix-create/src/defaut_choisi.rs`. Ce qui touche aux comptes cloud eux-mêmes (`/api/cloud/*`) : le service cloud.
- tests/output-tools.mjs (lecture dans la galerie, planche), tests/image-series.mjs (la série jouée par la page),
  tests/transcript.mjs (ce que la page montre), tests/film.mjs (le reçu de la Bobine), tests/cited-takes.mjs (le
  dessin sous une réponse), tests/takes.mjs (les compteurs, étape 2), tests/remarks-tool.mjs (de bout en bout) : la
  page, la boucle, ou une autre étape.
## Étape 5a — le catalogue des workflows, le registre des fichiers des modèles

Comparé à l'ancien code au caractère près par `rust/outils/comparer-catalogue.mjs` (le travail que le moteur reçoit,
la vérification, le schéma de l'outil, les réglages modifiables et non lus, l'empreinte, les parties changées et la
liste du catalogue, sur les 18 workflows livrés et leurs variantes) et sur un vrai dossier de modèles par
`rust/outils/comparer-disponibilite.mjs` (en-têtes seulement).

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/native-workflows.mjs` — `validateNativeWorkflow`, `valueMatches`, `rangeText`, `effective`, `standIn`, `madePolicy`, `madeLora`, `componentStandIn`, `checkNarrowing`, `validatePolicy`, `componentPolicy`, `promptTemplate`, `expansionConfig`, `jsonValue`, `canonical`, `ownSettings`, `settledWorkflow`, `workflowFingerprint`, `changedParts` | `moodix-models/src/workflows/regles.rs` (`verifier`, `convient`, `bornes_dites`, `effectif`, `remplacant`, `politique_faite`, `lora_fait`, `reglages_propres`, `stabiliser`, `empreinte`, `parties_changees`) | un workflow vérifié est son JSON (`Workflow`), clés dans leur ordre ; ses nombres sont tenus comme JavaScript les tient (`moodix_core::json` : `1.0` est `1`, écrit `1`). Les refus en français ont leur code et leur phrase dans `fr.toml` ; ceux de l'éditeur, en anglais, passent par `workflow-invalide`. Un message d'une lecture JSON ratée n'est plus celui de Node (il va au journal). Les cycles de `jsonValue` : impossibles dans du JSON lu |
| `lib/native-workflows.mjs` — `resolveNativeWorkflow`, `nativeWorkflowReferences`, `unreadParameters`, `onlyRoles`, `editableParameters`, `sizeInFormat`, `referenceLora`, `policySchema`, `workflowSchema`, `nativeWorkflowImageInputs` | `workflows/travail.rs` (`travail`, `entrees_demandees`, `reglages_non_lus`, `reglages_modifiables`, `taille_dans_le_format`, `lora_des_sujets`, `schema_du_reglage`, `schema`, `places_decrites`) | le registre est un trait (`Fichiers`), que `registre::Registre` implémente ; un chemin réel perd le préfixe `\\?\` de Windows, comme `fs.realpath`. Le travail s'écrit par `moodix_core::json::ecrire` (ce que `JSON.stringify` écrivait) : à l'étape 4, le moteur doit le recevoir ainsi |
| `lib/native-workflows.mjs` — `NativeWorkflowCatalog`, `namedReason`, `nameLoras`, `regularJson`, `workflowFiles`, `checkAssets`, `absentAsset`, `unsetComponent` | `workflows/catalogue.rs` (`Catalogue`, `Etat`, `verifier_fichiers`, `raison_nommee`), `workflows/mod.rs` (`lire_json`, `fichiers_du_dossier`, `definitions`) | `workflow-natives.json` devient une ligne `workflow-natives` de la base (`Etat::lire` / `en_valeur`) : le catalogue la lit et rend la suivante, l'appelant l'écrit. **Changé exprès** : enregistrer par-dessus un fichier de l'utilisateur qui ne se lit pas le met d'abord à part (`<id>.illisible-<instant>.json`, que le catalogue ne lit pas) au lieu de l'écraser .  Enregistrer une copie identique à celle livrée, qui retire le fichier de l'utilisateur, met aussi d'abord à part un fichier illisible. `onWarning` et `warnings` : `liste` rend les workflows écartés, l'appelant les dit au journal. `capabilities` : données par l'appelant (le moteur, étape 4). `versions` (`fitted`, `applied`, lib/model-versions.mjs) : un trait `Versions`, que personne n'implémente encore (les versions des modèles ne sont pas portées). `prepare().outputNodes` (toujours vide, lu par personne) : retiré. `sameName` (`toLocaleLowerCase('fr')`) : `to_lowercase` |
| `lib/generation-assets.mjs` | `moodix-models/src/registre.rs` (`Registre`, `est_un_lora`, `correspond`, `ecart_tokenizer`, `fichiers_livres`, `Lieux`) | `generation-assets.json` devient une ligne `generation-assets` de la base, lue à la création du registre, réécrite après chaque enregistrement (plus de relecture du fichier changé par un autre : il n'y en a plus) ; un registre entier illisible refuse chaque demande et n'est jamais réécrit, comme avant. Ce qui est gardé d'un fichier lu (`known`) l'est par sa taille et sa date (la bibliothèque standard ne donne pas l'inode sous Windows). `localeCompare(…, { numeric: true })` : `ordre_naturel` (chiffres par leur valeur, lettres sans casse). Les dossiers (`roots`, `folder`) sont un trait (`Lieux`) |
| `lib/generation-service.mjs` — `snapshot`, `models`, `absentVersions`, `useVersion`, `resetWorkflow`, `versionWorkflow`, `#versionOf`, `#versionOffers`, `#repairFolders`, `#downloaded`, `syncCapabilities`, `save` et `generationConfig`, `folders`, `defaultFolders`, `searchFolders`, `roots` des fichiers, `suggestTokenizer`, `exactVersions` ; `familyCatalog` de lib/families.mjs | `moodix-server/src/routes/catalogue.rs` (`instantane`, `capacites`, `changer_de_version`, `retablir`, `version_a_telecharger`, `garder_les_reglages`, `apres_un_telechargement`, `LieuxDesReglages`), `moodix-models/src/versions.rs` (`lignes`, `versions_absentes`, `version_seule`), `moodix-models/src/dossiers.rs` (`dossiers_montres`, `dossiers_par_defaut`, `dossiers_de_recherche`, `racines_de_recherche`), `moodix-create/src/reglages.rs` (`verifier`), `registre::est_une_version_seule` | `syncCapabilities` ne garde plus les capacités dans le catalogue : elles sont calculées à chaque liste. Le moteur d'une installation neuve préparé avec le premier modèle téléchargé : `moodix-models::telechargements` (plus bas) ; `#migrateTokenizer` (le tokenizer d'avant 0.6.94 rangé dans les workflows) : **abandonné** (raison plus bas, « Abandonnés exprès »), les réglages repris gardent `tokenizerPath` sans s'en servir ; le reste de generation-service (création, styles, `ownJob`, maquette) : 5b. `GET /api/generation` : le snapshot entier, que 5b complètera de l'état des créations |
| `lib/model-versions.mjs` | `moodix-models/src/versions.rs` (`VersionsDesModeles` : `liste`, `utiliser`, `faite`, `ajuste`, `applique`, `garder`, `garde_de`, `proposer`, `proposees`, `oublier` ; `avec_version`, `avec_reglages`, `nom_de_version`) | `model-versions.json` devient une ligne `model-versions` ; `add` et `remove` (une version ajoutée d'ailleurs) : appelés par personne dans l'ancien serveur, retirés ; l'état `added` reste lu. Un motif de famille qui commence par un regard en avant (`^(?!…)`, les recettes de MiniMax H3) est lu à la main (`teste`) : la bibliothèque `regex` n'en a pas. Un chemin des réglages (`D:/…`) est écrit comme `path.join` l'écrit. Comparé sur les vrais fichiers : 18 listes de versions sur 18 identiques au caractère près |
| `server.mjs` — `POST /api/generation/models/version`, `/reset`, `/unhide`, `/test`, `GET /api/generation` ; `/api/downloads/start` (la version seule) | `routes/catalogue.rs`, `routes/modeles.rs` | `/api/generation/test` lance le moteur sans attendre (`void generation.start()`), comme avant ; `/api/setup/folder` est retirée avec le premier lancement de la page (Paramètres garde le dossier des modèles par `/api/generation`) |
| `lib/unnamed-workflow.mjs` — `namesModel`, `withoutUnnamedWorkflow` | `moodix-create/src/modele_nomme.rs` (`nomme`, `sans_workflow_non_nomme`) | `withChosenDefault` : il lit le directeur des modèles (`usageFor`), la table des usages (`USAGES`) et `cloudCallName`, pas encore portés : étape 6, avec l'appel du chat qui s'en sert |
| `lib/studio-presets.mjs`, `checkStyles` de `lib/tool-runtime.mjs` | `moodix-create/src/prereglages.rs` (`verifier`, `styles`, `tous`, `garder`) | `studio-presets.json` devient une ligne `studio-presets` ; `pending` : la route écrit en une fois. `all()` pour `GET /api/studio` : `tous`, appelé par la création (5b) |
| `lib/generation-progress.mjs` | `moodix-create/src/durees.rs` (`etape`, `cle`, `Horloge`, `Durees`) | `generation-timing.json` devient une ligne `generation-timing` ; l'état du travail lu par `fraction` est une liste fermée (`Moment`) ; l'emploi pendant une création : 5b |
| `public/formats.mjs` — `FORMATS`, `FAMILY_SIZES`, `formatOf`, `nearestFormat` (sans liste), `sizeFits`, `sizesFor`, `nearestSize` | `moodix-core/src/formats.rs` | les bobines (`moodix-store`) prennent ces tailles au lieu de leur copie, retirée. `formatsFor`, `RESOLUTIONS` et ce qui s'en sert (`resolutionIn`, `resolutionSize`, `sizeRefusal`, `resolutionChoices`, `nearestResolution`, `sizeLabel`, `sizeTag`, `sizesShown`) : seule la page les lit |
| `public/setting-names.mjs` — `SETTING_NAMES`, `CHOICE_NAMES`, `ASKED`, `isSetting` | `moodix-models/src/noms.rs` | `VALUE_NAMES`, `SETTING_TIPS`, `SHORT_NAMES`, `settingName`, `SETTING_HELP` : seule la page les lit. La page garde sa copie tant qu'elle n'est pas générée d'ici |
| `server.mjs` — `POST /api/generation/assets`, `/tokenizer`, `/workflows`, `/api/studio/preset` | `moodix-server/src/routes/catalogue.rs` | les refus « en cours » viennent de la file de travail (création, réponse ou demande au chat, fenêtre de choix ; un export de bobine) ; `savingGeneration` : plus de verrou, chaque route écrit en une fois. Les routes qui répondent par tout l'état de la génération : ligne suivante |
| Reprise de `generation-assets.json`, `workflow-natives.json`, `studio-presets.json`, `generation-timing.json`, `workflow/` | `moodix-store/src/reprise/reglages.rs` | les quatre fichiers deviennent leurs lignes tels qu'écrits (leur domaine les vérifie en les lisant), un illisible est écarté et dit ; chaque fichier de `workflow/` est copié tel quel, même celui qui ne se lit pas. Un `workflow-natives.json` illisible bloquait les enregistrements de l'ancien serveur ; écarté, la base part d'un état vide |

### Essais de ces domaines

Repris en Rust : tests/native-workflows.mjs (tout ce qui ne passe pas par l'outil du chat), tests/native-catalog.mjs
(livré listé et enregistré sans changement, mise à jour sans remplacer une copie modifiée, V2, cachés, rétablir,
copies d'anciennes versions, fichier manquant dit en mots, historique et noms des fichiers livrés),
tests/generation-assets.mjs (en entier), tests/workflow-tokenizer.mjs (sauf la migration), tests/unnamed-workflow.mjs
(en entier), tests/generation-progress.mjs (en entier), les réglages du Studio, tests/formats.mjs (ce que le serveur lit).
Scénario du juge : `scenarios/catalogue.mjs` (les refus et les réglages gardés, sans fichier de modèle). Le reste est
couvert par les deux outils de comparaison.

Pas repris, et pourquoi :
- tests/native-workflows.mjs — « tools advertise only enabled ready workflows… », la partie `ToolCatalog` de « family
  manifest limits… » : l'outil du chat (étapes 5b et 6) ; les licences de « definitions() » : la bibliothèque.
- tests/native-catalog.mjs — « Krea 2 with its denoise left to the assistant reaches the installed copies » : une copie
  dans le dossier de l'ancien serveur, couverte par `adopter_livres` et l'historique ; « every file… has its source »,
  « a folder Moodix downloads lands… », « every source names its licence », « a LoRA of a shipped workflow… can be
  downloaded » : les téléchargements et les licences (la bibliothèque des modèles).
- tests/workflow-tokenizer.mjs — « the former application-wide tokenizer moves into existing workflows », « an unusable
  former tokenizer is kept in the settings » : pas repris, `#migrateTokenizer` est abandonné (ci-dessous).
- tests/workflow-options.mjs, tests/workflow-policies.mjs : ils passent par l'outil du chat (`ToolCatalog`), le Studio
  et `ToolRuntime` (étapes 5b et 6) ; leur effet sur le travail de chaque workflow livré est comparé par
  `comparer-catalogue.mjs`.
- tests/formats.mjs — les résolutions nommées (0.6.518) : la page.
- tests/model-versions.mjs — repris : versions d'un modèle (version livrée, choisie, fichier parti, refus), recettes
  et second fichier, `withVersion`, noms des versions, recette et étapes par le nom, réglages et « Proposé à Moodix AI »
  par version, version seule (`moodix-models/src/versions/essais.rs`) ; le reste par `comparer-disponibilite.mjs` sur
  les vrais fichiers. Pas repris : le refus d'un format que le modèle ne lit pas (W4A8) et d'un GGUF à convertir (il
  faudrait fabriquer un GGUF et un safetensors W4A8 réels ; le message est le même code que l'ancien), « a file added
  from elsewhere » (`add`, retiré), « the page « Modèles » is given one line a model… » et « concurrent version choices »
  (passent par GenerationService : couverts par `/api/generation` et la file des écritures, une à la fois sous un verrou),
  « what is found… is held for a second » (l'horloge n'est pas injectable ici ; la tenue d'une seconde est écrite telle
  quelle).
- Le juge ne compare pas `GET /api/generation` : l'ancien serveur lancé sur un dossier de données à part n'a pas de
  workflows livrés (`builtinWorkflowDir` nul hors du dossier du programme), le nouveau les lit à côté de sa page ; la
  liste est comparée par les deux outils, et `moodix-server/tests/catalogue.rs` essaie chaque route.

## Les moteurs, deuxième partie : llama.cpp du chat, dictée, voix (étape 4, `moodix-engines`, `routes/moteurs.rs`)

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/engine.mjs` — `normalizeConfig` | `moodix-engines/src/reglages.rs` (`normaliser`, `relire`) | rien |
| `lib/engine.mjs` — `checkFile`, `#checkEngine` | `llama/verifier.rs` | « exécutable » se lit par les droits du fichier (`mode & 0o111`) et non par `access(X_OK)` ; la vérification `--version` s'arrête avec un arrêt demandé au lieu d'aller à sa fin (15 s au plus) |
| `lib/engine.mjs` — `nativeEnvironment` | `llama/environnement.rs` | seules les variables changées sont données (le reste est hérité) ; sous Windows le nom `Path` du serveur est gardé |
| `lib/engine.mjs` — `placedKey`, les arguments de `#launch` | `llama/arguments.rs` | rien ; comparés sur une grille (`rust/outils/comparer-arguments.mjs`, example `grille`) : 1 536 cas, 1 536 identiques, relances comprises |
| `lib/engine.mjs` — `Engine` (`start`, `#launch`, `#watch`, `waitForReady`, `stop`, `log`, `status`) | `llama/mod.rs` (`Moteur`) | `spawnProcess` : `moodix-machine::processus` (Job Object, gardien) ; l'arrêt attend aussi un démarrage qui n'a pas encore lancé le programme (rien ne part derrière lui) ; un port pris entre-temps fait relancer sur un autre (deux fois), avant : un échec ; les derniers mots du programme sont lus jusqu'à la fin de ses sorties (une seconde au plus) au lieu d'attendre 250 ms ; sous Windows le programme est tué aussitôt comme avant, sous Linux et Mac `SIGTERM` puis la force après 3 s comme avant |
| `lib/llm-profiles.mjs` — `cardState`, `memoryState` | `llama/carte.rs` | rien |
| `lib/context-count.mjs` | `moodix-engines/src/contexte.rs` (`compter`) | la route `/api/context` : l'agent (étape 6), qui construit le texte envoyé |
| `lib/chat-model.mjs` — ce qui pilote le modèle local (`status`, `start`, `stop`, `busy`, `activeRequest`, `limits` pour le contexte, `request` local) | `Moteur::etat`, `demarrer`, `arreter`, `contexte`, `adresse` ; la réponse en cours : la file | les modèles distants, `options`, `choose`, `use`, `changed`, `forget`, `request` distant, `remoteRequest`, `testConnection`, `listModels` : étape 6 |
| `server.mjs` — `/api/config`, `/api/start`, `/api/stop`, `/api/memory/free` (`releaseMemory`, `memoryHeld`), `/api/studio/release`, `status()` | `moodix-server/src/routes/moteurs.rs`, `routes/systeme.rs` (`statut`) | les verrous deviennent la file : une création (`Creation`), un choix de fichier, un changement de modèle (`ChargementModeleChat`, pris par `/api/config` et la mise en service d'un build), une réponse (`Occupation` du moteur, `ReponseChat`, `DemandeChat`) ; `/api/start` ne prend pas la file (l'état du moteur refuse un second démarrage, comme avant) ; `generation.unload` (`freed.models`) : `moteur_python.decharger` ; `runtime.yieldGpu` (`freed.card`, et avant `/api/start`) : `Createur::rendre_la_carte` ; `models.remember` de `/api/config` : avec `models.json` (la bibliothèque) ; `startsApart` et `chatApart` (le modèle de chat tout entier sur d'autres cartes que la création) : `moteurs::chat_a_part` (la carte du moteur des créations, la pose du modèle de chat, sa clé avec les réglages) ; **toujours faux aujourd'hui** : le bloc des cartes (`affectation::Planificateur`) ne donne encore de cartes ni au modèle de chat ni au moteur des créations (c'est leur lancement, laissé tel quel), et rien n'a été essayé sur deux cartes |
| `server.mjs` — `/api/settings` | `routes/moteurs.rs` (`reglages_de_tout`, `valeurs_des_llm`), `routes/modeles.rs` (`retenir_les_llm`) | les verrous (`savingSettings`, `saving`, `clearingHistory`…) : la file (un choix de fichier, une création, un changement de modèle, une réponse refusent ; la place `ChargementModeleChat` est prise pour l'écriture) ; les écritures sont des transactions. Essais : `moodix-server/tests/creation.rs` (tests/global-context.mjs, la part `/api/settings` de tests/llm-settings.mjs) et six étapes du scénario `moteurs` du juge (52 sur 52 identiques) |
| `server.mjs` — `/api/generation/test` | `routes/catalogue.rs` (porté avec le catalogue) | — |
| `server.mjs` — `useLlama` | `routes/llama.rs` (`mettre_en_service`) | l'attente du modèle libre lit la file au lieu des verrous ; le reste à l'identique |
| `server.mjs` — `systemLive.who` | `Moteurs::qui`, `routes/machine.rs` | la carte mesurée parmi plusieurs : `Affectation::carte_mesuree`, et seul ce qui tourne sur elle compte (`on`) ; le chat « sur la carte » se lit des couches du dernier lancement et non des réglages |
| `lib/tool-runtime.mjs` — `releaseCard`, `chatApart`, `#chatBack` (ce que les moteurs en font) | `Moteurs::ceder_la_carte`, `reprendre_la_carte` | qui les appelle et quand : la création (étape 5) ; `chatApart` : `routes/cartes.rs` (`chat_a_part`, `demarre_a_part`), la dictée sur une autre carte laissée où elle est (`dictee_a_part`) |
| `lib/dictation.mjs` | `moodix-engines/src/dictee.rs`, `son.rs` (`secondes_dictee`), `builds.rs`, `telechargement.rs`, `formulaire.rs` | ses réglages vont dans la base (`dictee`) ; les noms des modèles et des LoRA (`names`) : avec la bibliothèque des modèles, ses mots seuls d'ici là ; `where`, `devices` (le bloc des cartes) : le bloc des cartes (`Options::ou`, demandé à chaque démarrage, et les cartes de son llama-server), `cardBusy` : seulement une création sur sa carte ; `legacyModelsDir` : la reprise ne déplace pas les modèles, il n'y a plus de dossier du programme ; le téléchargement du modèle : `moodix-engines::telechargement` sur `moodix-net` (`.partie`), le catalogue lu par `moodix-models::sources` ; sans le jeton de Hugging Face (dépôts publics), ni les pauses entre les essais, ni la place vérifiée de `moodix-models::telechargements` (il demande un workflow d'une famille, que la dictée et la voix n'ont pas : à réunir) ; « ne répond pas (ECONNREFUSED) » : le code de l'erreur du réseau n'est plus dit (reqwest ne donne pas ceux de Node) ; sa place dans la file (étape 5) : `moodix-engines::place::DansLaFile` (`Lieu::Dictee` seul par dictée, la carte en `SiLibre` le temps du chargement seulement, ARCHITECTURE.md § 5), essai `la_dictee_prete_sur_la_carte_ecrit_pendant_une_creation` ; une création arrivée pendant un chargement : pas essayée ; ses fichiers (et ceux de la voix) : `moodix-engines::telechargement` les remet aux téléchargements des modèles (`moodix_models::telechargements`, sous un workflow fait de ses fichiers, comme `WORKFLOW` de lib/dictation.mjs passé à `ModelDownloads`), l'état gardé dans la forme que la page lit ; un seul téléchargeur : la reprise des `.partie`, la place du disque et les réessais sont les mêmes que pour les modèles (l'ancien téléchargeur à part de l'étape 4 ne comptait pas la place) |
| `lib/voice.mjs` | `moodix-engines/src/voix.rs`, `son.rs` (`son`, MP3 compris) | ses réglages vont dans la base (`voix`) ; les enregistrements restent des fichiers (`voices/<id>.wav` et leur fiche `voices/<id>.json`, le son et l'accord ensemble, comme des médias ; la reprise les copie) ; `#keep`, `importSound` (la prise) : dans la route (la base est au serveur) ; `stamp` (la fiche écrite dans le WAV) : `moteurs::estampiller` après la prise gardée (`fiche::ecrire_creation`), essayé dans `la_voix_dite_et_gardee` ; `readCard` par le bloc des cartes : celle de la génération (`Affectation::voix`) |
| `lib/voice-routes.mjs` | `routes/moteurs.rs` | rien |
| `tests/engine-identity.mjs` | `moodix-engines/tests/moteur.rs` (`pas_llama_server`, `arret_pendant_la_version`) | rien |
| `tests/smoke.mjs`, `tests/memory-free.mjs`, `tests/ux.mjs` (ce qui touche le moteur) | `juge/scenarios/moteurs.mjs`, `moodix-server/tests/moteurs.rs` | `smoke.mjs` : le chat, la page et les outils : étape 6 ; `ux.mjs` : le compte du contexte (`/api/context`) va au scénario de l'agent (étape 6), le reste est la page |
| `tests/dictation.mjs` | essais de `dictee.rs`, `moodix-server/tests/moteurs.rs`, `juge/scenarios/moteurs.mjs` | pas repris : le téléchargement (build puis fichiers, coupé, arrêté : il faudrait un faux GitHub et un faux Hugging Face ; `moodix-net` et `llama` ont les leurs), une création qui commence pendant que la dictée se place sur la carte, la fermeture pendant son chargement, un moteur qui ne répond pas à temps (180 s), « Retirer » pendant un clic sur le micro, le repos de cinq minutes (durées fixes) |
| `tests/voice.mjs`, `tests/cast-voice.mjs` (côté serveur) | essais de `voix.rs`, `son.rs`, `moodix-server/tests/moteurs.rs`, `juge/scenarios/moteurs.mjs` | pas repris : la carte sans place (la carte est lue par nvidia-smi, pas remplaçable dans un essai du serveur), la carte qui refuse la voix, le repos d'une minute, la voix d'un personnage de la Distribution (portée, pas essayée), la fiche écrite dans le WAV (étape 7) ; `cast-voice.mjs` est la page |
| `tests/llama-busy.mjs` | `moodix-server/tests/moteurs.rs` (`la_mise_en_service_d_un_build`) | une relance ou une mise à jour refusée pendant une installation : étapes 8 et 9 ; la fermeture pendant le chargement sur un build neuf : la mise en service lit l'arrêt du serveur, non essayé |
| `tests/dictation-atelier.mjs`, `tests/dictation-page.mjs` | — | la page |

## Étape 8, première partie — un seul programme : la fenêtre et le serveur (`moodix-app`, `moodix`)

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `scripts/launch.mjs` | `moodix-app/src/lanceur/` : `mod.rs` (`present`, `trouver_ou_lancer`, `remplacer`, `attendre`, `arreter`, `liberer`), `controle.rs` (le flux), `navigateur.rs` (`--open`), `relance.rs` (`--wait-idle --restart`) ; `crates/moodix/src/main.rs` | « Node.js 22 requis » : sans objet. `appSources` du dossier du programme : l'identité (`installationId`, `sourceRevision`) vient de `moodix_server::identite` (dossier des données, version et page). La console de la relance (« Appuyez sur Entrée ») : le relanceur n'a pas de console, son échec va au journal et le serveur reste. Les phrases qui nommaient le lanceur ou « sa fenêtre de lancement » nomment Moodix (`fr.toml`). `START_TIMEOUT` (60 s) : `DEMARRAGE` ; la fenêtre en donne 90 comme avant |
| `desktop/src/main.rs` | `moodix-app/src/fenetre/` (`mod.rs`, `salle.rs` ; `veille.js`, `cadre.js` : `WATCH` et `FRAMED` au caractère près) | `root()`, `MOODIX_ROOT`, `MISPLACED`, « Node.js absent » : le programme est le serveur. `data/preferences.json` → la base, lue sans écrire ; `data/demarrage.json` → `demarrage.json` des données ; la version de `package.json` → `moodix_core::VERSION`. La salle « salle » : `#0b0b0a`, le fond que la page prend aujourd'hui (l'ancienne table disait `#0c0b0e` : la fenêtre changeait de couleur à l'arrivée de la page). Le serveur n'est plus un lanceur Node mais `moodix serve --controle`, lancé à part et conduit ; en partant, il n'est jamais tué (avant : le lanceur l'était au bout de 10 s, son serveur restait). Ajouts : la vue de panne (`dist/panne.html`), le profil des vues dans `fenetre/` des données, le port de pilotage (trait `pilotage`). « Sourdine » et « téléchargements » : l'ancienne fenêtre n'avait rien à elle (WebView2 par défaut, son joué, téléchargements de WebView2) ; les liens qui sortent passent par `/api/links/open` (page), déjà porté |
| `desktop/release.mjs` | `rust/outils/livrer` (`cargo run -p moodix-livrer --release`) | la limite de 7,5 Mio : le programme contient maintenant le serveur ; la taille de ce que les mises à jour acceptent se décide à l'étape 9. `Moodix.exe` copié à la racine du dépôt : jamais un `.exe` dans git, il va dans `rust/target/livraison/moodix/` |
| `desktop/CRATES.txt` | `crates/moodix/BIBLIOTHEQUES.txt` (Windows x64), et `BIBLIOTHEQUES.txt` à côté du programme livré | écrite par `livrer` |
| `desktop/build.rs`, `tauri.conf.json`, `capabilities/`, `dist/`, `icons/` | `moodix-app` (les mêmes) ; `crates/moodix/build.rs` (icône, version, manifeste du programme : tauri-build ne les met que dans les programmes de sa crate) | rien |
| `server.mjs` — `/api/lifecycle`, `controlResponse`, `controlledOnce`, `controlTimer`, `managed`, `controlHeartbeatMs`, `controlReconnectMs`, `controlTimeoutMs` | `moodix-server/src/controle.rs`, `routes/systeme.rs` (`cycle_de_vie`, `au_lancement`) | voir ARCHITECTURE § 2 : un flux perdu n'arrête plus le serveur aussitôt ; « restarting » aussi pour une relance. Le démarrage automatique du modèle de chat : le modèle local enregistré seulement (un modèle distant attend l'étape 6) |
| `server.mjs` — `/api/relaunch`, `startLauncher` | `routes/systeme.rs` (`relancer`), `controle.rs` (`Relanceur`, `DemandeDeRelance`), `lanceur/relance.rs` | la `session` de « Redémarrer » (`update-session.json`) : elle se relit par `/api/updates/session`, étape 9, pas encore portée : après un redémarrage, la page reprend la conversation enregistrée, sans son brouillon. `currentSources` : la page relue (`Page::lire`). La ligne de cmd.exe (`start "Moodix"`, les dossiers « R&D ») : plus de cmd.exe, le programme est lancé directement |
| `server.mjs` — `openBrowser` | `moodix-machine::systeme::ouvrir_lien` (déjà), pour `--navigateur` | rien |

Les essais de ce domaine :

| Essai | Où | Pas repris, et pourquoi |
|---|---|---|
| `tests/lifecycle.mjs` | `moodix-server/tests/cycle.rs` (6), le bref de `/api/bootstrap` : `tests/serveur.rs` | « authenticated shutdown stops its own model » : le modèle arrêté à l'arrêt est celui de `tests/moteurs.rs` ; « never interrupts an active response » : l'occupation est essayée par la file (une création), la réponse du chat par le même `occupe` ; « a step of the closing that fails » : la fermeture Rust ne s'arrête pas sur une étape ratée (`tokio::join!`) ; « an update whose closing fails » : étape 9 |
| `tests/launcher.mjs` | `moodix-app/src/lanceur/essais.rs` (12), `crates/moodix/tests/programme.rs` (le vrai programme : lancé, retrouvé, relancé, planté) | les lanceurs `Lancer-Windows.cmd` et `lancer-linux.sh` : remplacés par `moodix` ; la mise à jour traversée par le lanceur : étape 9 ; les empreintes de `appSources` : l'identité nouvelle est essayée par `cycle.rs` (une page changée) |
| `tests/relaunch.mjs` | `cycle.rs` (`la_relance_seulement_si_les_fichiers_ont_change_ou_redemarrer`), `programme.rs` | la ligne de cmd.exe et le dossier « R&D ^été 100% » : plus de cmd.exe ; « Moodix, jamais Atelier » : les phrases sont dans `fr.toml` ; la conversation gardée : étape 9 |
| `tests/llama-busy.mjs` | — | la relance et l'arrêt « si libre » refusés pendant une installation de llama.cpp (`llama-avant-relance`) : codés, pas essayés (l'installation ne se laisse pas tenir ouverte depuis un essai du serveur) ; les trois autres essais sont ceux de l'étape 3 |
| `tests/desktop-window.mjs` | `moodix-app/src/fenetre/essais.rs` (8), `lanceur/une_fenetre.rs` (2) | les essais qui lisaient le texte de `main.rs` deviennent des essais de ses fonctions. Ceux du JavaScript des pages (`WATCH`, les icônes de la barre, l'écran de démarrage, le vol) restent en Node sur `desktop/` : les fichiers sont identiques (`veille.js`, `cadre.js`, `dist/`), à faire lire dans `moodix-app` quand `desktop/` partira |

Essayé pour de vrai (Windows) : voir le compte rendu de l'étape 8. Linux : `rust/outils/linux.sh` compile `moodix` sans la
fenêtre sans aucune bibliothèque graphique, puis tout le workspace avec WebKitGTK. Mac : rien n'a pu être compilé
depuis Windows (`objc2-exception-helper` se compile en C) ; le code de la fenêtre est le même, le port de pilotage et le
dossier des vues y sont absents.

## Étape 6, troisième partie : les passages dédiés du modèle de chat (`moodix-agent::passages`)

Chaque passage : une demande (le corps envoyé, au caractère près) et la lecture de sa réponse. Le modèle est appelé par
le trait `passages::Demander` (état du modèle, une demande entière, sans flux) ; le passage tient lui-même son délai et
l'arrêt de qui l'a demandé (`demande::demander`). Les images des prises passent par `scene::Sources`, le moteur de la
maquette par `maquette::Moteur` : la boucle, la création et les routes les implémenteront. Preuve au caractère près :
`rust/outils/comparer-passages.mjs` (grille dans `passages-grille.mjs`, exemple `passages` de moodix-agent).

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/conversation-title.mjs` | `passages/titre.rs` (`demande`, `titre_court`, `nommer`) | les essais `tries` et `later` de la route : `/api/history/title` |
| `lib/studio.mjs` | `passages/studio.rs` (`STUDIO_ID`, `STUDIO_VERBES`, `messages`, `prompt_enrichi`, `enrichir`) | `MADE['constructor']` et les autres clés héritées d'`Object` : un verbe inconnu est une image |
| `lib/video-brief.mjs` | `passages/video.rs` (`annonce_manquante`, `vue_avant`) ; `cardBrief`, `studioBrief` : `textes::consignes().carte`, `.studio` (l'autre partie) | `tool_calls` qui n'est pas une liste : lu comme aucune (l'ancien code levait une erreur) |
| `lib/scene-prompt.mjs` | `passages/scene.rs` (`messages`, `prompt_du_personnage`, `personnage_de`, `images_de`, `images_de_la_scene`, `avec_prompt`, `dernier_remplacement`, `demande_depuis`) | `onSkip` : la raison est rendue (`Ecrit::Garde`) ; les trois sources (`resources`, `thumbnails`, `outputFrames`) : un trait |
| `lib/plan-prompt.mjs` | `passages/plan.rs` (`messages`, `duree_de`, `memes_mots`, `image_de`, `ecrire`) | rien |
| `lib/arrange-prompt.mjs`, `lib/arrange.mjs` | `passages/arrangeur/demande.rs` (`texte_de_bobine`, `texte_de_distribution`, `messages`, `message_de_reprise`), `arrangeur/mod.rs` (`arranger`) | le tri des prises récentes : `localeCompare` de leur date devient l'ordre des caractères (le même pour les dates ISO que Moodix écrit) |
| `public/montage-arrange.mjs` — `readArrangement` | `passages/arrangeur/lecture.rs` (`lire`) | `withArrangement` (le plan posé sur la bobine) : la page, qui le fait |
| `public/montage-model.mjs` — `trackOf`, `linkOf`, `isTodo`, `TODO_LIMITS`, `STILL_SECONDS` ; `public/take-length.mjs` — `takeSeconds`, `clipSeconds` | `passages/arrangeur/bobine.rs` (`piste`, `lien`, `a_creer`, `secondes_de_prise`) ; `placed`, `montageSeconds` : `moodix_store::bobines::modele` | le reste de ces modules sert la page |
| `lib/refilm.mjs` | `passages/refilm.rs` (`bornes`, `camera`, `clip`, `format`, `taille`, `parametres`, `CameraDemandee::fiche`, `prompt`, `decimal`, `trop_long`) | une fiche dont les nombres sont des textes (`"241"`) : JavaScript les additionnait en texte, ici ils ne comptent pas |
| `public/camera-orbit.mjs` — `orbitBounds`, `orbitZone`, `orbitWorst`, `orbitRefusal`, `ORBIT_WARNS` | `passages/orbite.rs` | le dessin, le brouillon, les tailles proposées (`refilmSizes`) : la page |
| `lib/remake.mjs`, `public/take-remake.mjs` | `passages/refaire.rs` (`retenue`, `verbe`, `refilm_de_nouveau`, `arguments`, `changements`) | `family()` qui lève « Unsupported pipeline » : gardé (code `pipeline-non-pris-en-charge`) |
| `lib/maquette.mjs` | `passages/maquette.rs` (`Maquette`, `lire_images`, `reference_de_source`, `par_taille`, `profondeur`, `fiche_layout`, `fiche_ic_de_taille`) | `generation.makeScene`, `encodeGuide`, `foldersOf`, `foldersNamed`, `original` : le trait `Moteur`, mis en œuvre par le serveur (`routes/maquette.rs`, `MoteurDeMaquette` : `MoteurPython::faire_scene` (180 s, 503 sans moteur prêt) et `encoder_guide` (`python -s -m runner.video.guide`, comme l'ancien), `DossiersModeles::dossiers_sous`, `Createur::fichier_de`) ; `GUIDE_MOST_BYTES` sert la route |
| `lib/model-prompt.mjs` (`adaptTools`, `canSay`, `cloudCallName`…) | — | **porté par l'autre partie de l'agent** (`table.rs`, `directeur.rs`), avec model-table et model-director : il ne se sépare pas d'eux |

Décidé pour tout le module :
- Un texte coupé au milieu d'un émoji (`slice`) : JavaScript gardait une demi-paire, que `JSON.stringify` écrivait
  `\ud83c` ; Rust écrit « � » (`texte::couper`), ce que le modèle lisait déjà. La comparaison les tient pour égaux.
- Les motifs de JavaScript sont réécrits pour `regex` (`passages/texte.rs` dit comment) : `\s` par sa liste, `\d` et
  `\w` ASCII, `\b` ASCII (`(?-u:\b)`), `/i` sans `u` avec s et k en classes (« ſ » et le signe Kelvin n'y entrent
  pas, ce que `(?i)` de Rust ferait), les regards écrits à la main (`desole_seul`, l'apostrophe entre deux lettres, la
  première phrase).
- Les phrases dites à l'utilisateur ont leur code dans `erreur.rs` (`arrange-*`, `scene-*`, `plan-*`, `refilm-*`,
  `orbite-*`, `refaire-*`, `maquette-*`, `iclora-*`…), y compris celles des routes de ces passages (« Écrivez d'abord
  quelques mots à enrichir. », « Demande invalide. »…), pour qui les portera.
- Les routes restent dans `NON_PORTEES` : `POST /api/history/title`, `/api/studio/enrich`, `/api/montages/describe`,
  `/api/montages/arrange` (agent.rs) ; `/api/tools/animate` (creation.rs). La maquette (`/api/studio/maquette`, `/scene`, `/scene/{scene}`,
  `/guide`) : portée, `routes/maquette.rs` ; une clé de scène qui n’en est pas une dit « Maquette introuvable. » (404) au lieu de « Route introuvable. ».

### Essais de ces modules

Repris en Rust : tests/conversation-title.mjs (le nom et la demande), tests/studio.mjs (les six essais de
lib/studio.mjs), tests/video-brief.mjs (tous), tests/scene-prompt.mjs (tous sauf la part de lib/unasked-suite.mjs),
tests/plan-prompt.mjs (tous), tests/arrange.mjs (tous), tests/montage-arrange.mjs (ceux de `readArrangement`),
tests/refilm.mjs (« the camera, the format and the sheet », et les refus de « what is not made is said in words »),
tests/camera-orbit.mjs (les bornes, les zones, les refus), tests/maquette.mjs (ceux de lib/maquette.mjs).
tests/arrange-prompt.mjs : quelques-uns en Rust ; tous ses cas sont couverts par la grille, qui compare le texte entier
à l'ancien code sur 1 200 bobines tirées au hasard (blocs, trous noirs, suites, favoris, « Je n'aime pas », sons, objets
3D, prises absentes, Distribution, demandes d'avant).

Pas repris, et pourquoi :
- tests/conversation-title.mjs — le nom gardé par l'historique (`history.rename`, moodix-store) et les trois essais par
  l'application : la route `/api/history/title`.
- tests/studio.mjs — le reste (15 000 lignes) essaie la page du Studio ; les essais de `/api/studio/enrich` : sa route.
- tests/refilm.mjs — le catalogue, le moteur des outils, les téléchargements de ses fichiers, le temps mesuré : la
  création (étape 5) ; tests/camera-orbit.mjs — la sphère, le guide, le brouillon, les tailles : la page.
- tests/maquette.mjs — le chemin de la caméra, le cube grisé, l'aperçu, les avertissements : la page (public/maquette.mjs).
- tests/montage-arrange.mjs — `withArrangement` (le plan posé) : la page ; tests/montages-arrange-route.mjs : la route.
- tests/scene-prompt.mjs — la part de `unaskedSuite` : l'autre partie de l'agent ; tests/model-prompt.mjs : avec
  `adaptTools`, l'autre partie. tests/take-scene.mjs : la page seule (la scène d'une prise à l'écran).

## Étape 5, troisième partie : les créations cloud (`moodix-create::distant`, `routes/cloud.rs`)

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/cloud/http.mjs` | `moodix-net/src/service.rs` (`appeler`, `Appel`, `ErreurService`, `adresse_de_fichier`) | `CloudHttpError` devient `ErreurService::Http` ; `mayHaveLeft` : `a_pu_partir` (seule une connexion jamais établie dit le contraire, comme `ENOTFOUND`/`ECONNREFUSED`…) ; `injoignable : {raison}` dit le texte de reqwest et non « fetch failed » de Node. Un fichier se lit en mémoire (`Lecture::Octets`) ou s'écrit à mesure (`Lecture::Fichier`, son empreinte SHA-256) au lieu d'être gardé entier : une vidéo de 512 Mio ne passe plus par la mémoire. Une adresse permise par `moodix-net` (https, ou http vers cette machine) : l'ancien suivait aussi http ailleurs |
| `lib/cloud/ledger.mjs` | `moodix-create/src/distant/registre.rs`, table `depenses_cloud` (0001.sql) | une ligne par création, dans sa forme JSON, écrite avant l'envoi et réglée après, chacune dans une transaction (plus de file d'écritures). Le registre illisible mis de côté (`#read`, `setAside`, la marque `cloud-spending.set-aside.json`) ne peut plus arriver avec la base : seule la reprise le fait, d'un ancien fichier illisible, et la ligne `cloud-spending-set-aside` des réglages attend « J'ai vu » comme avant. Les périodes à l'heure locale sur les trois systèmes, changements d'heure compris, par `jiff` (le fuseau du système, sa base des fuseaux ; `time` refusait l'heure locale dans un programme à plusieurs fils sous Linux et Mac) ; un jour sans minuit commence à son premier instant, comme `new Date(année, mois, jour)` |
| `lib/cloud/keys.mjs` | le coffre (`moodix-core::coffre`, `NomDeCle::Runware`) ; la vérification d'une clé collée, `moodix_core::coffre::cle_d_api` (une seule, avec les modèles de chat distants) | le fichier `cloud-keys.json` et sa lecture stricte (« ne se lit pas : rien n'a été changé ») : plus de fichier. La vérification d'`apiKey` est celle des modèles de chat distants (codes `cle-invalide`, `cle-avec-espace`). La reprise de `cloud-keys.json` vers le coffre : `moodix-store/src/reprise/cles.rs`, Runware compris |
| `lib/cloud/providers.mjs` | `distant/modele.rs` (`Compte`, une liste fermée) | la découverte des fichiers de `providers/` (`loadProviders`, `wellFormed`) : deux comptes, un `enum` ; un troisième s'ajoute dans le code |
| `lib/cloud/providers/openrouter.mjs` | `distant/openrouter.rs` | `generationId` d'un son (rendu, jamais lu ailleurs) |
| `lib/cloud/providers/runware.mjs` | `distant/runware.rs` | `request.durationKind` (lu du schéma, jamais utilisé) |
| `lib/cloud/creations.mjs` — réglages, comptes, interrupteur, plafond, « Vos données », clé, `keyChanged`, `via`, catalogues, `models`, `priceAll`, `#routeOf`, `#modelOf`, `#request`, `summary`, `route` | `distant/mod.rs`, `distant/creation.rs` (`demande_de`) | `cloud-settings.json` devient la ligne `cloud-settings` des réglages (une transaction par changement). `models(choices)` reçoit la liste des modèles ajoutés (ModelChoices n'est pas porté). `keyChanged` : `Distant::cle_changee`, à appeler par les modèles de chat distants quand la clé d'OpenRouter change |
| `lib/cloud/creations.mjs` — `propose`, `view`, `revise`, `execute`, `#run`, `#files`, `#save` | `distant/creation.rs` (`proposer`, `vue_de`, `reviser`, `generer`, `derouler`, `suivre`, `ranger`) | « une création à la fois, cloud compris » : la place `Genre::Creation` de la file de travail (`MoteurCreation` seul, que toute création locale tient aussi), prise avant tout le reste et gardée jusqu'à la fin ; l'arrêt passe par son `Annulation`. `runtime.pending`, `runtime.job`, `runtime.turns` : `Distant` garde ses propositions et sa création, la limite de générations d'un message est dite par l'appelant (`tour_plein`). `job.fraction` n'était jamais montré (`status()` ne lit que l'horloge) : pas gardé. Les fichiers d'une création sont tous vérifiés (leur genre) avant qu'aucun ne soit écrit, au lieu d'en laisser un écrit avant celui qui est refusé. `sourceMedia` et `chatImageParts` : le trait `Sources`, que la conduite des créations donne (`donner_les_sources`) ; d'ici là, une entrée à lire dit « Le fichier de cette entrée est indisponible. », comme l'ancien sans `sourceMedia`. `citedNote` : recopié pour le seul cas d'ici (`note_citees`). Une étape (`Etape`) peut couper le programme dans les essais (`Options::coupure`) |
| `lib/cloud/creations.mjs` — `lost`, `seenLost`, `find` | `distant/perdues.rs` | rien ; les téléchargements laissés par un lancement coupé (`output/.cloud/`) sont retirés au lancement suivant |
| `lib/model-table.mjs` — `cloudId`, `cloudName`, `cloudEntries`, `narrower`, `usagesOf` (sa part cloud), `ROLE_WORDS` ; `lib/model-guard.mjs` — `check`, `givenOf` (les entrées comptées comme des images) | `distant/table.rs`, `distant/modele.rs` (`Role::mots`) | `localEntries`, `modelTable`, `saidOf`, `alternatives`, `rerouteNote`, `nobodyNote`, les usages des modèles locaux : la table des modèles, avec le catalogue (5a) et ModelDirector ; `givenOf` avec un autre `mediaOf` (une vidéo, un son de l'ordinateur) : là aussi. `lib/tasks.json` : les places des trois verbes cloud recopiées dans `Verbe::roles` (une seconde copie, à tenir pareille tant que tasks.json reste) |
| `lib/studio-cloud.mjs` | `distant/studio.rs` (`Distant::studio`, `avec_le_cloud`) | `choices.read()` : l'appelant donne `Choix` (ajoutés, proposés, défauts) ; la route `/api/studio` qui les réunit n'est pas portée |
| `server.mjs` — `/api/cloud*` (par `lib/model-routes.mjs`) | `moodix-server/src/routes/cloud.rs` | `/api/cloud/models` : `routes/capacites.rs` (`choix::poser_l_ajout`, `poser_l_offre`, un modèle ajouté lu en entier avant la table) ; une adresse `/api/cloud/<inconnue>` dit « Route introuvable. » (404) ou 405 au lieu de « Adresse inconnue. » (404) |
| `createApplication({ cloud: { bases, catalogBases, pollMs, pollLimitMs, catalogTtlMs } })` | `distant::Options` ; `MOODIX_FOURNISSEURS` (`moodix_net::service::faux_fournisseur`) | les adresses ne se règlent plus que vers `http://127.0.0.1:<port>`, dans une compilation de mise au point (la forme choisie avec les modèles de chat distants : OpenRouter sous `/openrouter/api/v1`, Runware sous `/runware`) |

**Les prix et les montants.** Les mêmes doubles dans le même ordre d'opérations que l'ancien serveur, et ses écritures
refaites (`toFixed`, qui monte une moitié exacte là où `format!` de Rust va au chiffre pair ; `String(nombre)` ;
`Math.round`). Comparés par `rust/outils/comparer-prix-cloud.mjs` (l'exemple `prix_cloud`) sur les catalogues de
`tests/fixtures/cloud-*.json` : 5 472 demandes (7 modèles OpenRouter, 5 Runware ; 18 durées dont `'6'`, `0`, `-3` ; 8
formats dont `''` et un format inconnu ; 1 à 4 jeux d'entrées), 4 608 avec un prix, **4 608 identiques au bit près**,
864 sans prix des deux côtés, 0 écart sur le détail, le libellé de la carte, le montant affiché, la durée, la résolution,
le format et les notes.

### Les essais de ce domaine

| Ancien essai | Repris dans | Pas repris, et pourquoi |
|---|---|---|
| `tests/cloud-providers.mjs` (6) | `moodix-create/tests/distant_fournisseurs.rs` (8, contre `tests/faux_cloud`, les faux services de `fake-cloud.mjs` refaits en Rust avec les mêmes catalogues) | `loadProviders`/`wellFormed` : plus de fichiers à découvrir |
| `tests/cloud-creations.mjs` (9) | `distant_creations.rs` (15), `moodix-server/tests/cloud.rs` (2), scénario `cloud` du juge | ce qui passe par `/api/capabilities`, `/api/cloud/models` et `/api/tools/action` (la table des modèles, ModelDirector, la conduite des créations) : la proposition est demandée à `Distant::proposer` avec l'entrée de la table, comme `steer` la donne ; la table elle-même (un modèle ajouté, proposé ou non, défaut d'un usage, nommé dans le Studio, retiré) : onze étapes du scénario `cloud` du juge, les deux serveurs avec leurs modèles livrés (43 étapes sur 43 identiques) |
| `tests/cloud-review.mjs` (14) | `distant_creations.rs`, `distant_fournisseurs.rs`, `moodix-net/tests/service.rs` | H2 (un modèle nommé passe avant le défaut), M3 (un défaut cloud sans prix refusé), M8 (le Studio ne lit jamais le catalogue, côté ModelDirector), B1-B3 par `/api/tools/action` : ModelDirector et la conduite des créations ; M5 : l'arrêt d'une requête sans réponse (l'arrêt de l'application donne l'`Annulation` de la place, essayé par `Distant::arreter`) ; M7 : le registre illisible pendant que Moodix tourne ne peut plus arriver (la base), sa reprise est essayée |
| `tests/cloud-review-2.mjs` (15) | `distant_creations.rs`, `distant_fournisseurs.rs`, `moodix-net/tests/service.rs`, `registre.rs` | R2-3 (un registre illisible gardé de côté après un redémarrage) : par la reprise et la ligne des réglages ; R2-8 (un modèle retiré de Moodix AI) : ModelDirector ; « point 1 et 10 » (un accord fabriqué par le modèle de chat) : la boucle de l'agent (étape 6) ; « point 5 » (aucune clé dans une réponse, un journal, un fichier créé) : vérifié pour les réponses et les fiches (`distant_creations.rs`, `moodix-server/tests/cloud.rs`), le journal de `tracing` ne reçoit jamais de clé (en-tête marqué sensible) |
| `tests/cloud-finitions.mjs` (13) | `distant_coupures.rs` (5 : le programme coupé net à chaque étape, puis relancé), `distant_creations.rs`, `registre.rs` | les deux premiers (le fichier du registre abîmé, un renommage refusé) : plus de fichier ; C-1 par `RemoteModels` : la clé de la connexion d'OpenRouter changée se dit par `Distant::cle_changee`, à brancher par les modèles de chat distants ; S5 : ModelDirector ; R2-10 (`cloudBilled`) : la page |
| `tests/studio-cloud.mjs` (6) | `distant_creations.rs` (le Studio : cases, prix égal à celui de l'accord, défaut), `studio.rs` | ce qui passe par `/api/studio` et la page du Studio (`public/studio-cloud.mjs`) : la route du Studio n'est pas portée, la page ne change pas |
| `tests/cloud-settings.mjs`, `tests/cloud-page.mjs` | — | la page (Paramètres › Cloud, la fenêtre du prix) : elle ne change pas, ses essais restent ceux de Node |
| `tests/openrouter.mjs` | — | la connexion d'OpenRouter pour le chat : les modèles de chat distants |

## Étape 5b — la création sur cet ordinateur (`moodix-create`, `moodix-agent::catalogue`, `routes/creation.rs`)

`ToolRuntime` devient des types (ARCHITECTURE.md § 11). Comparé à l'ancien code au caractère près par
`rust/outils/comparer-creation.mjs` (le travail que le moteur reçoit, la proposition montrée, la fiche de la prise
rangée) : **112 cas sur 112 identiques** (98 travaux envoyés au moteur, 14 refus), sur chaque workflow livré et chacun
de ses verbes, texte seul, image de départ, début et fin, sujets, suite d'une vidéo, formats, durées, graines, caméra,
distribution, série, LoRA, taille, version et prompt changés sur la carte, dix demandes de Moodix AI, et « Changer
d'angle » (caméra tenue, mouvement et pivot, taille choisie, caméra changée sur la carte ; huit refus : taille changée,
trop grande, d'une autre forme, hors des bornes, trop près, sans caméra, une image, la distance).

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/tool-runtime.mjs` — `request`, `#stills`, `#still`, `#beginSeries`, `#inSeries`, `#cite`, `#missing`, `#asNewVideo`, `#draftToPromote`, `seriesOf`, `cameraFits`, `parseArguments`, `inventedLength` | `moodix-create/src/demande.rs`, `entrees.rs` (`images_fixes`), `moodix-agent/src/longueur.rs` | `refilm_video` (« Changer d'angle ») : `Createur::refilm` (demande.rs) avec `moodix-agent::passages::refilm`, la caméra gardée dans `proposition::Refilm`, ses poses données au travail et à la fiche (`execution.rs`), « Refaire » par `refaire::refilm_de_nouveau`. Une proposition cloud du directeur (`steer` → `cloud.propose`) : le trait `Directeur` (`diriger`, `proposer_cloud`), mis en œuvre par le serveur (`capacites::DirecteurDuServeur` : l'état lu avec les modèles des comptes qui créent et leurs prix, `Distant::proposer` avec les notes d'avant le routage) ; le Studio qui nomme un modèle cloud passe par lui aussi (le raccourci de la route vers `Distant::proposer` est retiré) ; `readsInstruction`, `lackingFile` : appelés par la boucle de l'agent (étape 6) |
| `lib/tool-runtime.mjs` — `revise`, `#rechoose`, `#addReference`, `#moveReferences`, `#removeInput`, `#placeInputs`, `#inputsOf`, `#heldOf` | `revision.rs`, `entrees.rs` (`tenues`) | rien ; la caméra d'un clip refilmé change sur la carte, jamais son clip, sa taille ni sa longueur (`refilm-modifiee`) |
| `lib/tool-runtime.mjs` — `#propose`, `#followView`, `alive`, `MAX_PENDING`, `hold`, `#startsAlone`, `runsByItself` | `proposition.rs` (`Proposition`, `Vie`, `Depart`, `vue`, `vue_suivie`), `execution.rs` (`part_seule`, `retenir`) | `auto`/`waits`/`follows` deviennent `Depart` (une liste fermée) |
| `lib/tool-runtime.mjs` — `execute`, `run`, `#prepareJob`, `#stageReferences`, `#checkResources`, `#saveRecord`, `#handBackGpu`, `#chatBytes`, `yieldGpu`, `#keep`, `status`, `preview`, `cancel`, `recover`, `again`, `remake`, `sized`, `foreseen`, `guideWanted`, `attachGuide`, `close`, `clear`, `forgetConversation`, `writes`, `seen`, `left` | `execution.rs`, `createur.rs`, `travail.rs` (`Travail`, `EtatTravail`) | `active`, `gpuBlocked` : la place de la création dans la file (de l'accord à la carte rendue ; gardée tant que la carte ne l'est pas) ; `finished` : `attendre_la_fin` ; une prise n'est jamais perdue : `creations_en_cours` de la base (écrite avant le moteur, retirée avec la prise dans la même transaction, `prises::mettre_et_finir`) et `reprise.rs` au lancement, par la fiche que le moteur écrit (`output-manifests/<nom>.json`) ; une prise reprise a le temps de son moteur (`generation_duration_ms`, `runner_duration_ms` : de sa ligne `creations_en_cours` à la fiche écrite par le moteur), pas le temps entier (`generation_time` : ce qui précède le moteur ne se sait plus), ni l'horloge de la barre ; sa date (`createdAt`) est celle de sa reprise |
| `lib/tool-runtime.mjs` — `remake` : défaut de l'ancien code **non recopié** | `execution.rs` (`images_jointes_de`) | « Refaire » d'une prise partie d'une image jointe au Chat échouait toujours (« La référence demandée par le modèle est introuvable. ») : ses arguments nomment `{"image": n}` d'un message, et « Refaire » n'a pas de message. Le nouveau code rend à « Refaire » les images gardées en original par la fiche (`attachment`), lues dans le dossier de sa conversation. Une image dont seule la copie du modèle a servi n'est gardée nulle part : refusée comme avant. Trouvé par les suites de `comparer-creation.mjs` (écart voulu, compté à part) |
| `lib/tool-runtime.mjs` — `next`, `endSeries`, `#owe`, `#settle`, `#chatBack`, `#startChat` | `series.rs`, le modèle de chat par le trait `ModeleDeChat` (le serveur : `Moteurs::ceder_la_carte`, `reprendre_la_carte`) | `RESTART_TIMEOUT_MS` : l'attente du modèle qui revient est celle de `Moteurs` |
| `lib/tool-runtime.mjs` — `STAGE_LABELS`, `progressLabel` | `etapes.rs` | rien |
| `lib/tool-runtime.mjs` — `checkStyles`, `takesStyles`, `savedStylesNote`, `missingStylesNote` | `prereglages::styles`, `styles.rs` | rien |
| `lib/tool-runtime.mjs` — `chatImageUrls`, `chatImageParts` | `entrees.rs` (`images_jointes`) | `collectToolCalls`, `firstWholeCall`, `unreadAnswer` : la lecture du flux du modèle, étape 6 |
| `lib/generation-service.mjs` — `client()` (`status`, `preflight`, `stage`, `upload`, `run`, `free`), `ownJob`, `styles`, `heldStyles`, `leftTemporaries`, `nativeProgress` | `execution.rs` (copies dans `runner-input/`, `effacer_les_temporaires`), `styles.rs` (`travail_du_moteur`, `lister`, `trouver`, `styles_retenus`), le trait `Moteur` (le serveur : `MoteurPython::generer`, nouveau, sous la place de la création), `moodix-engines::python::progression` | `original` (jamais appelé) ; `videoFrames`, `assembleFilm`, `takeFilm`, `importSound`, `convertModel`, `encodeGuide`, `makeScene` : étapes 4 et 7, et la maquette (ci-dessous) |
| `lib/tool-catalog.mjs` — `route`, `sources`, `assign`, `#componentsFor`, `#lorasFor`, `framesFor`, `lengthsOf`, `overlapOf`, `verbSlots`, `fitInputs`, `apartInputs`, `openRoles`, `referenceOf`, `leftWhy`, `heldWarning`, `heldNote`, `studio`, `actions`, `animation`, `videoModels`, `choices`, `room`, `lengths`, `lacking`, `finishOf`, `cameraSettings`, `studioSetting`, `stagesOf`, `settingInput`, `workflowLoras` | `moodix-agent/src/catalogue/` (`entrees.rs`, `route.rs`, `studio.rs`), des fonctions pures : le média et l'origine des sources se lisent par l'appelant entre `sources` et `router` | `definitions` et ce qu'elles lisent : l'agent du texte (`catalogue.rs`) ; `room` rend la valeur entière (`here`, `none`, `other`) |
| `public/camera.mjs` (ce que le serveur lit) | `moodix-agent/src/camera.rs` | ce que la page seule lit (`cameraOf`, `cameraSpeedValue`…) |
| `lib/distribution.mjs` — `castArgument` ; `public/distribution-model.mjs` — `castSentence`, `withCast` | `moodix-create/src/distribution.rs` | rien |
| `server.mjs` — `GET /api/studio`, `/api/tools/actions`, `/api/tools/job`, `/media/job-preview`, `POST /api/tools/action`, `execute`, `cancel`, `revise`, `again`, `series`, `remake`, `recover`, `leave`, `/api/auto-launch` ; `runtime.seen(tab)` à chaque demande | `moodix-server/src/routes/creation.rs` (`MondeServeur`, `SourcesDuCreateur` pour les créations cloud) | la maquette : `routes/maquette.rs` (plus haut, avec lib/maquette.mjs). **Pas portée** : `/api/tools/animate` (« Animer » demande au modèle de chat d'écrire le plan : étape 6). Les refus « en cours » viennent de la file (une réponse du chat, une fenêtre de choix) |
| `lib/python-environment.mjs` — l'étape `uv sync` | `moodix-engines/src/python/environnement.rs` | nouveau : un refus passager de Windows (« Access is denied », erreur 5) est redemandé deux fois après 3 s |

### Les essais de ce domaine

Repris en Rust : `moodix-create/tests/creation.rs` (9 : une image rangée la page fermée, deux acceptations simultanées,
une création arrêtée sans fichier ni prise fantôme, la conversation partie pendant la création, le serveur tué puis
relancé, une création oubliée au lancement, un choix jamais changé en silence, une série, le Studio), les essais des
modules (`camera`, `longueur`, `distribution`, `etapes`, `styles`, `entrees`, `en_cours`) ; la grille de
`comparer-creation.mjs` (112 cas, et des suites de changements sur une même proposition : 94 écrites à la main, 520 tirées au hasard, comparées après chaque étape) ; le scénario `creation` du juge (26 demandes, identiques à l'ancien serveur avec
les faux programmes) ; l'essai de `uv sync` refusé (`environnement_python.rs`).

Le détail, essai par essai (162), et ce qui reste sans essai Rust : `rust/juge/CREATION.md`. Pas repris un à un, et pourquoi : tests/tool-runtime.mjs (36), tests/native-tool-runtime.mjs (16),
tests/tool-proposals.mjs (42), tests/generation-service.mjs (20), tests/image-series.mjs (9), tests/duration.mjs (12),
tests/continuation-resolution.mjs (15), tests/camera.mjs (6), tests/proposal-start.mjs (6) : ils remplacent des pièces à
l'intérieur de `ToolRuntime` (`gallery`, `catalog`, `clientFactory`) et regardent ses champs ; leur effet (le travail,
la proposition, la fiche) est comparé par la grille, et les cas de vie (accord, arrêt, reprise, séries) par
`creation.rs`. tests/studio.mjs (15 633 lignes) : la page, avec le contrôle d'interface. tests/refilm.mjs : ses demandes, refus et changements sur la carte sont dans la grille ; le reste (le Studio, ses temps, les téléchargements de ses fichiers) : la page et la bibliothèque des modèles ; « Refaire » d'un clip refilmé : pas essayé à part (même chemin que le Studio).
tests/chat-turn.mjs, tests/image-chat.mjs, tests/thin-prompt.mjs, tests/refused-call.mjs : la boucle de l'agent
(étape 6).
## Étape 6 — les modèles de chat distants (`moodix-distants`, `routes/distants.rs`)

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/remote-models.mjs` | `moodix-distants/src/connexions.rs` | `remote-llms.json` devient la ligne `remote-llms` de `reglages` (lue « stricte » avant une écriture : une liste abîmée n'est jamais réécrite, une connexion illisible garde sa place) ; `remote-llm-keys.json` devient le coffre : une clé par fournisseur de la liste (`NomDeCle::Claude`, `OpenRouter`), une par connexion d'un autre service (`NomDeCle::Connexion(id)`). Un fournisseur de la liste n'a donc qu'une connexion : une nouvelle connexion de ce preset modifie la sienne (la page n'en fait jamais une seconde). Une clé donnée pour une connexion ChatGPT n'est pas gardée (elle ne servait à rien). Le message « fichier des clés illisible » n'a plus lieu : une erreur du coffre est une erreur inattendue. `keyChanged` devient un canal (`cles_changees`), que le serveur relie à `Distant::cle_changee` des créations cloud (`routes/distants.rs`, `suivre_les_cles`) |
| `lib/chat-model.mjs` — sa part distante | `moodix-distants/src/modele.rs` (`ModeleDistant`, et `Fournisseur` dans `moodix-distants/src/mod.rs`), `moodix-distants/src/compatible.rs` | la part locale (`engine`, `localRequest`, `/v1/chat/completions` de llama.cpp) : le moteur du chat local, étape 4, puis la boucle ; `busy`, `activeRequest` : la file (`ReponseChat`, `ChargementModeleChat`) ; `stop()` d'une demande distante : l'arrêt passe par l'`Annulation` de la demande. `listModels` trie comme `localeCompare` par une règle écrite (ponctuation, chiffres, lettres sans casse, minuscule d'abord), pas par ICU : un ordre identique pour des identifiants de modèles, pas pour toute langue |
| `lib/chatgpt.mjs` | `moodix-distants/src/chatgpt.rs` | `chatgpt-account.json` devient l'entrée `chatgpt` du coffre (le même JSON). La signature du jeton d'identité est vérifiée par `ring` (RS256, ES256). Deux renouvellements demandés à la fois n'en font qu'un (le second relit le jeton neuf) ; un 401 renouvelle le jeton refusé seulement s'il n'a pas déjà été remplacé. Une erreur de découverte (OpenID) est dite comme une erreur du réseau, et plus « La connexion à ChatGPT a échoué : … » avec le message brut |
| `lib/claude.mjs` | `moodix-distants/src/claude.rs` | **plus de bibliothèque** : `@anthropic-ai/sdk` 1.4.0 remplacée par les appels HTTP (`POST /v1/messages`, `GET /v1/models?limit=100&after_id=…`) ; mêmes corps (comparés), en-têtes utiles (`Authorization: Bearer`, `anthropic-version: 2026-10-21`, `anthropic-beta`, `Accept`) ; les `x-stainless-*` et l'agent de la bibliothèque ne sont pas envoyés. Réessais comme elle (2 ; 408, 409, 429, 5xx ; `x-should-retry` ; `retry-after-ms`, `retry-after`, sinon 0,5 s doublé, 8 s au plus) sauf : un délai demandé de plus d'une minute n'est pas attendu (la limite est dite), et une erreur réseau n'est réessayée que si la connexion n'a pas pu s'ouvrir (la demande n'est jamais partie). `install`, `status().library`, `npmCli`, le délai d'installation : sans objet, `library` est toujours `ready` |
| `lib/openrouter.mjs` | `moodix-distants/src/openrouter.rs` | rien ; la page de retour écoute sur 127.0.0.1 et ::1 (`moodix-distants/src/retour.rs`, partagé avec ChatGPT) |
| `lib/context-count.mjs` | `moodix-distants/src/comptage.rs` (`compter_llama`) | porté, pas encore appelé : `/api/context` est une route de la boucle (étape 6, suite) |
| `server.mjs` — `remoteView`, `useProvider`, les routes `/api/remote/*` | `moodix-server/src/routes/distants.rs` | rien de plus : un modèle distant choisi arrête le modèle local (`moteurs.chat`) comme `chat.use` ; `/api/start` (moteurs.rs) démarre encore llama.cpp même quand un modèle distant répond, à réunir avec la boucle ; les refus « en cours » viennent de la file : une réponse ou une demande au chat en cours → « Une réponse est en cours. Attendez sa fin. », une création → la phrase de la route |
| `server.mjs` — `status()` (part du chat) | `routes/systeme.rs` (`statut`) | un modèle distant choisi remplace l'état du modèle local (`remote`, `busy` d'après la file) |

### Essais de ces domaines

Repris en Rust (`moodix-distants/src/essais/`, 43 essais, et `moodix-server/tests/distants.rs`), contre un faux
fournisseur sur 127.0.0.1 :
- le corps envoyé, comparé au caractère près à celui de l'ancien code : `rust/outils/corps-distants.mjs` capture ce que
  `remoteRequest`, `ChatGPTAccount.respond` et `ClaudeAccess.respond` (avec la vraie bibliothèque) envoient pour
  34 demandes (outils, images, réflexion, appels passés et bizarres, réponses longues, demandes brèves, formes
  allégées, refusées puis redemandées) ; `essais/corps.rs` les renvoie par le code Rust : 38 requêtes sur 38 identiques
  (corps, chemin, méthode, en-têtes utiles) ;
- tests/remote-chat.mjs : connexions et clés, demande pour un service, refus dits, champ refusé, demandes brèves, modèle
  du chat (choix, état), connexion ChatGPT complète (jeton signé, renouvellement, déconnexion, refus), événements
  Responses, refus passager (0.6.315) ;
- tests/remote-review.mjs : M1 à M6, preset OpenAI, appels écrits autrement, déconnexion, double clic, force jamais
  retirée en silence, page web, clé répétée, réseau de la maison, liste abîmée, connexions illisibles gardées ;
- tests/remote-second-review.mjs : 8 (ChatGPT : force rapide, résumé refusé), 9, 10, 11 (choix, liste qui échoue), 12
  (Claude : force rapide, repli, temps passé, crédit), 13, 14 (identifiant donné, 127.example.com, 100.x, retour lu
  d'avance), résultat en échec pour Claude, usage du cache ;
- tests/claude.mjs : conversation, demande, événements, modèles de la clé, réponse, refus, clé refusée = compte perdu ;
- tests/openrouter.mjs : connexion PKCE, refus, code expiré, annulation, nouvelle connexion, refus de l'échange ;
- en plus : un caractère accentué ou un émoji coupé entre deux paquets, une erreur au milieu du flux, un flux coupé,
  un arrêt qui coupe la demande tout de suite (et l'attente d'un réessai), une limite avec son délai attendu, deux
  renouvellements à la fois, un compte expiré puis reconnecté, une réponse commencée jamais redemandée.
- `moodix-store/src/reprise/essais.rs` : la reprise des clés et des comptes (faux fichiers, coffre en mémoire).
- Le juge, scénario « agent » : les 15 étapes des modèles distants et ce que reçoit le faux fournisseur, toutes identiques
  (la seule différence du scénario : les demandes au modèle local de /api/chat et du nom, pas encore portées).

Pas repris, et pourquoi :
- tests/call-ids.mjs (seconde partie) : il lit `chatPayload` dans server.mjs, la boucle (suite de l'étape 6) ;
  `messages_claude` et `requete_responses` recopient les identifiants tels quels (comparé par `corps.rs`).
- les tours du chat (`/api/chat`) des essais remote-chat.mjs (« a turn of the chat… » : clé, ChatGPT, Claude, images dites
  en mots M4, création lancée sans recharger) et openrouter.mjs (son dernier tour), claude.mjs (« a turn of the chat with
  Claude »), « Enrichir le prompt » (13, `/api/studio/enrich`) : ils passent par la boucle de l'agent, la suite de
  l'étape 6 ; le corps qu'ils envoient est celui de `corps.rs`.
- « a generation with a remote chat model… » (remote-chat.mjs) : la création (étape 5).
- les essais de la page (`public/remote-llm-ui.mjs`, `public/model-choice.mjs` : remote-second-review 1 à 7 et le
  dernier, openrouter.mjs « the line of OpenRouter in the settings », claude.mjs « the pill of the bar ») : la page ne
  change pas, ils restent des essais de la page.
- « without its library, Claude says so… », « an install of the library… never ends », « package-lock.json says the
  version » : la bibliothèque n'existe plus.
- « signing out of ChatGPT with a file of keys that cannot be read » : il n'y a plus de fichier de clés ; l'ordre
  (la connexion retirée d'abord, puis la déconnexion) est gardé par la route.
- Les 10 minutes d'une connexion par le navigateur ne sont pas attendues dans un essai (la minuterie est portée telle
  quelle).


## Étape 6, dernière partie : la boucle de l'agent au serveur (`moodix-boucle`, `routes/tours.rs`, `public/tours.mjs`)

La liste de tout ce que faisaient `sendMessage` (public/app.js) et `/api/chat` (server.mjs), branche par branche, et où
chacune va. Colonne « État » : **fait** (porté et essayé), **à faire** (pas encore), **création** (attend
`moodix-create::createur`), **page** (reste à la page, inchangé), **décidé** (changé exprès, la raison dite).
Tenue à jour à chaque commit de ce chantier. **État au 15/12, la nuit** : la création est branchée à la boucle
(`moodix-boucle::demande_de_creation` pour l'appel, `moodix-boucle::conduite::creation` pour la proposition, l'accord, la
création, la série et le regard ; `moodix-boucle::creations::Creations`, que `routes/tours.rs` met en œuvre sur le
`Createur` et les créations cloud). La page décide par `POST /api/tours/{id}/reponse` (`decision` : `execute` avec ce
que `/api/tools/execute` recevait, `deny`, `cancel`) et suit la création par `/api/tools/job` comme avant
(`requestTool` reçoit `execute` et `decline`, `creationOfTurn` d'app.js). Toutes les routes sont portées.

Décidé en le codant :
- La proposition est gardée dans le tour (`Attente::Creation`, avec son jeton) ; acceptée, l'effet est écrit
  (`Effet::Creation`, son `callId`) avant `Createur::accepter`. Une proposition qui part seule attend la page trois
  secondes (elle la pose d'abord dans le Studio quand il est à l'écran), puis le serveur la lance lui-même : la page
  fermée, elle se fait. Une décision de la page qui arrive après est répondue par la création en cours.
- Expirée (15 min) quand la page décide enfin, ou le serveur relancé : la même proposition est refaite (même appel,
  nouveau jeton) et garde sa question, son annonce et sa retenue. L'image suivante d'une série n'est jamais reproposée
  après une relance (ce serait une série neuve) : le tour finit sur les prises faites.
- Un message envoyé sur une conversation dont la proposition attend : la proposition est refusée et son tour fini
  d'abord (`commencer`), comme « Refuser » du Studio le faisait.
- Une décision de la page pour une autre proposition que celle qui attend (une carte d'avant restée dans un autre
  onglet) : refusée à sa page (`appel-expire` pour « Générer », `boucle-tour-sans-attente` pour « Refuser » ou pendant
  une question sur des prises), et ce qui attend attend encore ; son accord n'est jamais repris pour une proposition
  refaite. Une proposition que le créateur connaît encore (sa révision dans le Studio) est prise pour celle qui attend.
- « Posée dans le Studio » (`setInStudio`) : la page dit, avec la demande du tour, les verbes que son Studio prend
  (`studio`) ; le serveur en déduit les mots d'une vidéo jamais montrée et `studioResult`.
- Les copies réduites d'une prise : celles de la page (`/api/gallery/analysis`), attendues 20 s ; sans page, faites ici
  par FFmpeg (`moodix-media::copie`, la règle de taille de `imageBudget`, PNG ou JPEG, le plus léger). Une vidéo : sa
  planche toujours faite ici (`moodix-media::planche::planche_de_video`, la disposition de `prepareStoryboard` : ses
  instants, sa grille, ses marques « 1 · 0.12 s », JPEG puis la copie d'une seule image), page ou non : la page la
  dessinait sans la garder (`/api/gallery/analysis` ne reçoit que le premier instant), le modèle recevait donc ce
  premier instant au lieu de la planche. Ses trois instants gardés pour la session comme la page les gardait
  (`analysisFrames`). Les lettres des planches : une police à pixels (FFmpeg n'écrit pas sans fichier de police).
- La page qui suit un tour et perd des événements (un trou du fil, le serveur relancé) relit le tour
  (`GET /api/tours/{id}`) : fini, sa fin est prise ; le fil refusé par la clé d'un serveur relancé la reprend
  (`serverRestarted`). Interrompu sans « Arrêter » de cette page : « La connexion a été interrompue. ».
- La dernière création (`/api/tools/job`, le suivi du tour) : celle qui tourne, sinon la dernière apparue, de cet
  ordinateur ou cloud (`creation::derniere_creation`) ; l'ancien serveur n'en avait qu'une (`runtime.job`).
- « Incomplète » : comme la page, un tour qui n'a pas fini sa réponse (arrêté, en échec) laisse la conversation
  incomplète, sauf le modèle jamais venu ; un tour repris après un arrêt du serveur n'attend plus rien.

### L'entrée d'un message (sendMessage, avant la boucle)

| # | Ancienne branche | Où | État |
|---|---|---|---|
| E1 | `answer` (réponse à la question du Studio, `answerQuestion`) | `POST /api/tours/{id}/reponse` quand le tour attend ; sinon un message comme un autre | fait |
| E2 | `unsent()` (la réponse remise dans la boîte ou dite) | page | page |
| E3 | dictée en cours (`sendAfterDictation`) | page | page |
| E4 | `state.work` d'une autre conversation : « un travail à la fois » | page (le même refus) ; au serveur, un tour par conversation, les tours de deux conversations prennent leur tour dans la file (`ReponseChat`, `ModeleChat` seul) | page / fait |
| E5 | « Envoyer » grisé, création en cours ici (`queueReason`) | page | page |
| E6 | `state.generating` : « vas-y », « oui » → « Générer » ; sinon la proposition refusée puis le message part | page pour « Générer » ; au serveur, un message sur une conversation dont le tour attend : la proposition est refusée (résultat écrit), le tour finit, le nouveau commence | fait |
| E7 | modèle pas choisi (`beforeSending`) | page ; le serveur refuse aussi (`agent-moteur-pas-pret`, 503) | page / fait |
| E8 | `assetsUI.flush`, `mayBeginBeside`, `storeAttachments` (`/api/attachments`) | page | page |
| E9 | `userContent`, `withVideos`, `conversationInstructions` (le premier message) | page fait le message ; le serveur l'écrit avec les consignes | fait |
| E10 | `screen`, `lookedBefore`, `fromStudio` (`inStudio`) | dans la demande du tour, gardés pour tout le tour | fait |
| E11 | le message enregistré avant tout (`persistConversation`, `incomplete`) | le tour est créé et le message écrit dans la même transaction (état `recu`) | fait |
| E12 | refus « changée dans un autre onglet » (`staleIds`, révision) | la révision que la page tient, donnée avec la demande : 409 `stale` comme avant | fait |
| E13 | `waitForModel` (le modèle se charge, « Le modèle se charge ») | état `contexte` : le tour attend le modèle prêt ; l'événement `tour` dit `attend-modele` | fait |
| E14 | `takenElsewhere` (un autre onglet a repris la conversation pendant l'attente) | disparaît : un seul tour par conversation, au serveur | décidé |
| E15 | « Modifier » (`takeBack(false)`) | page (la conversation raccourcie par `/api/history/save`, comme avant) | page |
| E16 | « Régénérer » (`takeBack(true)`) | page (`takeBack`, la conversation raccourcie par `/api/history/save`), puis un tour comme un autre ; `POST /api/tours` sait aussi `regenerer` (le serveur retire le dernier échange) | fait |

### La boucle (un passage par demande au modèle)

| # | Ancienne branche | Où | État |
|---|---|---|---|
| B1 | `afterCreation` → `backAfterCreation` (5 min), `quietEnd` | boucle (`modele_revenu`, `fin-discrete`) | fait |
| B2 | `fillCopies` (copies réduites des images jointes d'une conversation rouverte) | décidé : la page fait les copies comme avant (`fillCopies`, son canevas) et les donne avec la demande (`copies`) ; le serveur ne les refait pas | fait |
| B3 | `thinking` (interrupteur, `silent`, `briefing`, `cutReflection`) | boucle (`Passage::reflechit`) | fait |
| B4 | `chatRequest` (consigne système, `settledNotes`, `tools`, `resources`, `project`) | `transcription::messages_de_la_page` + `moodix-boucle::contexte` | fait |
| B5 | 503 après une création → `quietEnd` | boucle : le modèle attendu prêt avant le passage (`modele_revenu`) | fait |
| B6 | `X-References-Removed` (références élaguées) | événement `tour` (`references-retirees`) ; la page dit la même phrase | fait (essayé : non) |
| B7 | `contextMeter.observe` (l'usage du flux) | événement `tour` (`usage`) | fait |
| B8 | `stills` d'une proposition (références relues) | le morceau `local_tool_request` relayé ; la page relit ses références | fait |
| B9 | appel écrit en texte coupé (`callAt`, `CALL_WRITTEN`, `ANY_CALL_WRITTEN`) | `moodix-boucle::texte` (`appel_ecrit_a`) | fait |
| B10 | coupé et vide : « Je n’ai pas pu lancer cet outil… » / « Je ne peux pas lancer d’autre génération… » | boucle | fait |
| B11 | `silent` sans appel : `toLook` (regard, `lookNote`, `shownResult`) ou `silentEnd` | boucle (`montrer_ce_qui_est_fait`) | fait |
| B12 | `render` (texte, réflexion, prises citées) | page, depuis les événements | fait |
| B13 | `saveReview` (l'analyse d'une prise regardée) | boucle (`garder_les_analyses`), dans la base | fait |
| B14 | `planFor` (les mots d'une vidéo avant sa carte, `planWords`, `cardBrief`, `studioBrief`) | boucle (`annoncer`, `apres_le_plan`, `Donnees::plan`) ; `moodix-agent::creation::mots_du_plan` | fait |
| B15 | réflexion coupée par la limite (`onlyReflected`, `reasked`) | boucle, une fois par tour | fait |
| B16 | pas d'appel : fin ; « Limite de sortie atteinte. », « Répondu sans réflexion · » | boucle (la note) ; page (le temps) | fait |
| B17 | l'appel écrit dans la conversation (`tool_calls`), réflexion finie | boucle, avant tout effet | fait |
| B18 | `brief` (vidéo jamais montrée) | `demande_de_creation` | fait |
| B19 | `retry` (prompt trop mince, `thinNote`) | `demande_de_creation` (`Demande::Relance`) | fait |
| B20 | `invalid` (deux refus puis plus d'outil ; `refusedLine`) | boucle | fait ; remplacé le 20/12/2026 : les outils restent, le troisième appel identique de suite n'est pas fait (ARCHITECTURE.md § 7) |
| B21 | `remarks`, `choice` (bloc « Compris ») | tour en `attente` ; la réponse par `/reponse` | fait |
| B22 | `mark` (`keepMark`, favoris, avis) | boucle → `moodix_store::prises::marquer` ; événement `prise` | fait |
| B23 | `film` (Bobine : `corner.film`, `sendFilm`, `showFilm`, `REEL_SAID`, `FILM_SAID`) | boucle (le résultat, les mots) ; la page pose le film comme avant, sur l'événement | fait |
| B24 | `character` (`replaceWithCharacter`), `replace_character` (`lastReplacement`, `lackingFile`, `sourceSize`) | `demande_de_creation::personnage_sans_image` (la demande `kind: character`, aussi pour `/api/chat`) → `conduite::personnage` : l'image proposée à la main (`Creations::proposer_a_la_main`, comme `/api/tools/action`), à la taille que le Studio choisirait (`taille_de_l_image`, `imageSize`), partie aussitôt (`Seule::Application` : permission `once`, quoi que disent les réglages) ; vérifiée dans le Studio (`Attente::Personnage`, `POST /api/tours/{id}/reponse` `{personnage: {decision, prompt}}`, « OK », « Autre image » (20 au plus), « Annuler ») ; puis le remplacement avec elle, son prompt écrit par le Studio (`scene`), jamais lancé par le serveur seul (`Seule::Page`) ; le tour finit là (`complet`). Chaque étape gardée dans le tour (`Donnees::personnage`) : reprise après un arrêt à son étape (l'image à vérifier, la proposition refaite, la prise faite retrouvée par son appel), suivie par un second onglet ; un message envoyé pendant la vérification l'annule (`decline` du Studio). La page montre chaque étape par `runForTurn` et `checkCharacter`, comme avant (`ui.etape`, `ui.verifierPersonnage`). « La même vidéo, sans personnage » : le personnage gardé reste (`dernier_remplacement`). Avec son image : le prompt écrit d'après la vidéo et elle (`ecrire_la_scene`) | fait |
| B25 | `output` (lecture d'une prise, copie refaite, `already_loaded`) | boucle → la galerie et les copies du serveur | fait (la copie d'une session d'avant refaite par FFmpeg, `lire_avec_copie`) |
| B26 | `outputs` (planche de prises, `contactSheet`) | boucle ; la planche dessinée au serveur (`moodix-media::planche::planche_des_prises`, la disposition de `sheetLayout`) ; elle ne se dessine pas : les images une à une, comme la page | fait |
| B27 | `resource` (références lues, images de chacune) | boucle → `moodix_store::references` | fait (essayé : non) |
| B28 | `missing` (un fichier manque : carte de téléchargement) | boucle ; la page montre la carte | fait |
| B29 | la création (`generationUI.mount`, `viaStudio`, `approve`, `compris`, `runSeries`, `settle`, `answer`, `withQuestion`, `studioResult`) | boucle (`creer`, `une_creation`, `suite_de_serie`) → `Createur` ; la page : `creationOfTurn` | fait |
| B30 | `look`, `blind`, `toLook` (regarder ce qui est fait) | boucle | fait |
| B31 | `denied` (refusée), `question` | boucle | fait |
| B32 | `failed`/`late` et modèle pas revenu | boucle | fait |
| B33 | notes d'aiguillage (`routed`), `madeHeld` | la page (`creationOfTurn`, elle sait si elle l'a posée ailleurs) ; le serveur pour une page qui revient | fait |
| B34 | `maxIterations`, `resourceReads` (8) | boucle (`Compteurs`) | fait |

### La fin (catch, finally)

| # | Ancienne branche | Où | État |
|---|---|---|---|
| F1 | modèle jamais venu (`unloaded`, « Le modèle n’a pas démarré. ») | tour `echec` avec sa phrase ; le message reste | fait |
| F2 | arrêté (« Opération interrompue à votre demande. ») | tour `interrompu` ; `POST /api/tours/{id}/arreter` | fait |
| F3 | rien reçu : le message revient dans la boîte (`unsentNote`) | tour `echec` sans rien écrit, `rendu: true` : la page remet le texte | fait |
| F4 | `planFor` jamais montré (résultat « interrompu », `tools/cancel`) | boucle (`plan_jamais_montre`) | fait |
| F5 | réponse vide : « Aucune réponse finale reçue. » | boucle (message vide écrit), page (la phrase) | fait |
| F6 | `nameHere` (le titre du premier message) | store (`titre_depuis`) | fait |
| F7 | `generationOver` (attendre la carte rendue) | boucle (`suivre` attend la création arrêtée jusqu'à sa fin) | fait |
| F8 | `refreshStatus`, `modelChoice.refresh` (compte distant perdu) | fil (`etat`) ; événement `tour` (`compte-perdu`) | fait (`modelChoice.refresh` à la fin de `sendMessage`, pour les deux chemins) |
| F9 | `nameConversation` (`/api/history/title`, trois premiers messages) | page, comme avant (`/api/history/title` porté) | fait |

### `/api/chat` (server.mjs), ce qu'il faisait d'un appel

| # | Ancienne branche | Où | État |
|---|---|---|---|
| C1 | refus : réglages, création en cours, historique effacé, moteur pas prêt, réponse en cours | file de travail et état du moteur ; une création en cours refuse `POST /api/tours` et `/api/chat` (`boucle-generation-gpu`, 409) : décidé de ne pas ouvrir le chat pendant une création (ARCHITECTURE § 5), modèle distant compris | fait |
| C2 | `chatPayload`, `withoutImages`, `includeTools` (élagage des références compris) | `moodix-agent::corps` (porté), données lues par `moodix-boucle::contexte` | fait (élagage compris) |
| C3 | `asksForReel` : la bobine du modèle local, sans le modèle | boucle (`film::demande_de_bobine`) | fait |
| C4 | flux du modèle, battement de 15 s | `Fournisseur` (local et distants) | fait |
| C5 | réponse illisible par llama.cpp (`unreadAnswer`, `refusedCall`) | boucle | fait |
| C6 | appel incomplet, plusieurs appels, outil indisponible | boucle | fait |
| C7 | `rejectCall` (erreur 400 → `invalid`, 409/503 → fin du tour) | boucle | fait |
| C8 | `local_read_output` (`takesToRead`, `readOutput`, huit lectures) | boucle | fait |
| C9 | `local_read_resource` (`refsToIds`, `resourceReadIds`, `activeRecord`) | boucle | fait |
| C10 | `confirm_remarks`, `ask_between` (`takeToolRequest`) | boucle (`remarques::demande_sur_prises`) | fait |
| C11 | `mark_takes` (`markRequest`) | boucle (`avis::demande_d_avis`) | fait |
| C12 | `make_film` (`filmRequest`) | boucle (`film::demande_de_film`) | fait |
| C13 | création : `withoutExtraImages`, `withTakes`, `refsToIds`, `withoutUnnamedWorkflow`, `withChosenDefault`, `unseenResources`, `thinNote`, `citedUnused`, `replace_character`, `runtime.request`, `briefMissing`, `seenBefore`, `questionFor`, `FILM_NOTE` | `demande_de_creation` → `Createur::proposer` (et `/api/chat`) ; le personnage sans image : B24 | fait |

### Les preuves de la boucle

- `rust/juge/boucle.mjs` : les mêmes conversations écrites dans la vraie page par un navigateur sans fenêtre, conduites
  par l'ancienne page (Node, `/api/chat`) puis par le serveur Rust (`/api/tours`) ; comparés : le texte reçu par le
  faux llama-server (ou le faux fournisseur distant), demande par demande, et la conversation enregistrée. Mis de côté :
  les identifiants tirés au hasard, les dates, la clé des médias, les secondes de réflexion, et les octets de la copie
  réduite d'une image (le canevas du navigateur les change d'un lancement à l'autre : l'ancien contre lui-même aussi,
  `--stabilite`). Le faux modèle joue ce que les mots de l'utilisateur lui disent (`{{appel:…}}`, `{{lent:N}}`).
- `rust/juge/coupures.mjs` : le serveur Rust seul, par HTTP : la page fermée pendant une réponse, deux onglets, le
  serveur tué net pendant une réponse puis pendant une question, relancé sur le même dossier ; une décision d'une
  carte d'avant, le modèle démarré après la carte rendue, un message pendant une création ; une vidéo cloud demandée au
  chat contre le faux Runware (son prix et l'accord, envoyée une fois et une ligne au registre ; refusée, sans accord,
  « Lancer seules » la page fermée : rien d'envoyé ; arrêtée : sa ligne gardée, comptée) — le point « un accord
  fabriqué par le modèle de chat » de cloud-review-2 ; et la vraie page (navigateur sans fenêtre) quand le serveur
  est relancé pendant une réponse.
- `moodix-boucle/tests/boucle.rs` : les tours contre un faux modèle écrit d'avance, sur une vraie base.
- `rust/juge/banc/banc.mjs` : le banc des 23 demandes, leurs corps faits par moodix-agent (l'exemple `comparer`,
  `genre: corps` : `charge`, `avec_outils`, `corps_local`, ce que `/api/chat` et la boucle appellent) au lieu des modules
  de l'ancien code ; la même scène, les mêmes critères, le même modèle. Il ne passe pas par le serveur HTTP : sa scène
  (40 prises, deux références) n'a pas de fichiers à mettre dans une base ; le texte est celui que le serveur envoie
  pour ces données (comparé au caractère près à l'ancien par `rust/outils/comparer-agent.mjs`).
Les créations (15/12, la nuit) : `boucle.mjs` a 20 cas, **20 sur 20 identiques** (texte reçu par le modèle et conversation
enregistrée) : les 8 d'avant, une prise d'une autre conversation lue (sa copie refaite), un favori sur une vraie prise
(faite par l'ancien serveur, reprise par `moodix reprendre`), une création acceptée, refusée, révisée dans le Studio,
échouée, arrêtée, lancée seule, une série de trois, une vidéo depuis une image (annoncée par Moodix d'abord), le regard
sur l'image créée, un modèle distant qui crée en local. Les prompts y ont plus de 40 mots (sinon renvoyés « trop
minces », un cas de plus). Le faux moteur Python fait une vraie petite vidéo (FFmpeg du système) et écrit sa fiche
(`output-manifests`) comme runner/media.py ; il sait échouer (« ÉCHEC-JUGE »), durer (« LENT-JUGE ») et tarder après son
fichier (« APRES-FICHIER-JUGE »). `coupures.mjs` : **30 sur 30**, dont la page fermée pendant une création, une série,
une proposition ; le serveur tué avant l'accord (reproposée, acceptée, faite une fois), pendant la création (rien de
rangé ni refait), juste après le fichier (la prise rangée au lancement, retrouvée par son appel, le tour fini), entre
deux images d'une série (la première gardée, « 1 sur 3 » dit, rien refait). Les deux juges demandent
`MOODIX_JUGE_MODELES` (un dossier de modèles lu seulement, où les workflows livrés trouvent leurs fichiers).

Le personnage sans image (B24, 16/12) : `boucle.mjs` a quatre cas de plus (sans image puis « la même vidéo », « Autre image » puis « OK », « Annuler », avec son image), **4 sur 4 identiques** ; `coupures.mjs` **52 sur 52**, dont la vérification qui attend la page fermée, le serveur tué pendant elle (la même image attend encore), « Autre image », « OK » (le remplacement attend « Générer », fait avec l'image gardée) et un message qui l'annule. Le tokenizer du repérage de SCAIL-2 manque aux modèles de l'utilisateur : les deux juges en posent un petit (`tokenizerRoot`).

Pas d'essai de la boucle en Rust pour la création (`tests/boucle.rs`) : le catalogue d'un essai n'a pas de workflow
prêt ; la création y est prouvée par les deux juges et l'essai réel.

### L'essai réel de la boucle sur la carte (15/12, la nuit)

Le serveur Rust sur un dossier neuf, la vraie page dans Brave sans fenêtre, Qwen3.5 9B (Q6_K, sa vision) et Krea 2, les
modèles de l'utilisateur lus seulement : « Crée une image d'un phare… » (proposée dans le Studio, « Créer », faite) ; la
page rechargée pendant la création : la carte et le Studio la suivent jusqu'à sa fin (il fallait que `/api/status` dise
`toolJob`, dit aussi sur le fil, et que le tour dise sa création dès l'accord) ; « trois variantes » : trois prises,
la première proposée, les deux autres parties seules ; « Anime la prise 1 » : une vidéo LTX 2.5 de 5 s depuis la prise 1.
Captures regardées à chaque moment. Défaut vu, pas de la boucle : le 9B a repris le prompt de l'image pour la vidéo.

### L'essai réel sur la carte (15/12, RTX 4070 SUPER)

Le serveur Rust sur un dossier de données neuf (`F:\Temp\moodix-rust\creation\donnees-rust-final`), les modèles de
l'utilisateur en lecture seule, son Python : une image Krea 2, une série de deux, une vidéo LTX 2.5 de 3 s depuis une
image, une création arrêtée (« Génération arrêtée. », aucune prise, aucun fichier à moitié écrit), le serveur tué en
pleine création puis relancé (la création retrouvée sans fichier, oubliée, ses restes effacés). La même image (même
prompt, même graine) que l'ancien serveur, pixel pour pixel ; le moteur a reçu le même travail (son journal le dit).

**La vitesse est la même que l'ancien.** Un premier essai, sur deux passages, donnait Rust deux fois plus lent (image
à chaud 19,6 et 19,3 s contre 9,7 et 14,8 s) : la machine était partagée. Remesuré le 15/12 au soir, serveurs lancés
à tour de rôle, la charge du processeur et la carte notées à chaque image (`F:\Temp\moodix-rust\vitesse\`,
`mesure.mjs`, `resultats.jsonl`), même image au pixel près :

| Krea 2, 1024², 8 pas, carte libre | à chaud (médiane [étendue]) | à froid |
| --- | --- | --- |
| ancien (Node) | 9,74 s [9,68–10,54], n = 15 | 28,4 s [17,5–49,8], n = 6 |
| Rust, version livrée | 9,97 s [9,42–13,79], n = 24 | 20,5 s [18,0–34,9], n = 8 |
| Rust, version de mise au point | 9,75 s [9,69–10,30], n = 9 | 27,4 s [17,8–50,0], n = 3 |

LTX 2.5, 3 s : à chaud 10,6 s [7,5–24,5] (ancien) contre 10,1 s [7,5–18,6] (Rust), n = 8 chacun ; à froid 24,6
contre 21,4 s, n = 4. Après la fusion de la boucle de l'agent, trois tours de plus sur une machine plus chargée (chaque
pas à 1,02 s au lieu de 0,87) : à chaud 11,24 s [10,95–11,72] (Rust, n = 9) contre 11,57 s [11,20–13,57] (ancien,
n = 6). Les passages lents, des deux côtés, tombent quand la machine est prise : un processeur à 70-99 %
(d'autres compilations), un autre programme sur la carte (l'ancien a fait 25,2 s à chaud avec 4 Go pris sur la carte
par un autre), un VAE relu depuis le disque (1,75 s au lieu de 0,15). À froid, l'étendue vient de la vérification
qui attend les bibliothèques encore importées en arrière-plan, pareille des deux côtés.

Vérifié égal des deux côtés : le travail reçu par le moteur (24 fiches, une seule forme), l'ordre et le contenu des
lignes du protocole (une copie du moteur sondée : `preflight`, `generate`, rien entre deux créations, `release` sans
`keepAbove` puis `shutdown` à la fin), la part des poids verrouillée en mémoire vive (12,57 Gio sur 12,57, la même
mémoire libre), les variables d'environnement (seuls les chemins du dossier de données changent), le dossier, la
ligne de commande, la priorité (normale), l'affinité, la priorité d'E/S et de mémoire, le mode d'efficacité (EcoQoS
jamais appliqué), les limites du jeu de travail ; le temps hors moteur (0,3 s des deux côtés) et le temps processeur
du serveur pendant une image (Rust 0,1 s, l'ancien 0,3 s). Le Job Object et le lancement suspendu ne coûtent rien.
## Étape 9 — l'installeur et les mises à jour (`moodix-setup`, `routes/installation.rs`, `moodix-store::session_maj`)

Ce qui change de sens : l'ancienne mise à jour remplaçait les sources dans le dossier même de l'application, par le
code de la version installée, depuis `main` de GitHub ; la nouvelle installe chaque version dans son dossier à côté
de celle en place (`versions/<v>`), bascule `actuelle.json` d'un seul renommage et revient en arrière si la nouvelle
ne répond pas. Elle lit un manifeste de canal signé (Ed25519) chez GitHub Releases, plus le `package.json` de `main`.

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/updates.mjs` — `checkForUpdates`, `newerVersion`, `githubFetch` | `moodix-setup::{canal, version, mise_a_jour::chercher}` | le `package.json` de `main` et le nom `atelier-local` : remplacés par le manifeste signé ; les redirections : celles de moodix-net (la signature fait foi, plus l'hôte) ; « jamais en arrière » : en plus de la version, le `numero` du manifeste (un vieux manifeste resservi est refusé) ; une version qui n'a pas démarré n'est plus proposée (`version-refusee.json`) |
| `lib/update-archive.mjs` — `readUpdateArchive`, `safePath`, `managedRoots` | `moodix-setup::{paquet, sur}` | le tar.gz de GitHub, `pax`, `managedRoots`, `Moodix.exe` seul compilé, 8 Mio par fichier : le paquet est un ZIP fait par nous, avec son manifeste (tailles, empreintes) ; rien hors du manifeste ; `safePath` repris tel quel (`sur::chemin_relatif`), plus : deux noms égaux sans la casse, un fichier qui serait aussi un dossier |
| `lib/update-files.mjs` — `plainFolder`, `plainTree`, `replaceSources`, `restoreSources` | `sur::{sans_lien_depuis, dossier_ordinaire, effacer_dossier, est_un_lien}`, `installation` | le remplacement en place et son journal `backup` : sans objet (versions côte à côte) ; une jonction ou tout point d'analyse de Windows compte comme un lien ; « le même Moodix.exe reste » : le lanceur et l'installeur de la racine se remplacent par renommage (`.ancien`, retiré au lancement suivant) |
| `lib/update-install.mjs` — `prepareUpdate`, `launchInstaller`, `pruneInstalls` | `mise_a_jour::{preparer, lancer_l_assistant}`, `installation::effacer_anciennes_versions` | le processus Node détaché et son canal IPC : le lanceur de la racine (`--appliquer-maj <plan>`), qui attend l'arrêt du serveur (port libre, plus de `moodix.instance`) ; les dossiers `data/updates/install-*` : on garde la version en place et la précédente |
| `scripts/apply-update.mjs` | `mise_a_jour::appliquer` | `--update-port`, `ATELIER_UPDATE_NONCE` : `moodix serve --port`, `MOODIX_MAJ_JETON` (dit en `updateNonce`) ; ajouté : la base copiée avant la bascule (`sauvegardes/avant-<v>/`, les trois dernières), remise si la nouvelle version l'a changée puis n'a pas démarré ; le délai (60 s) : `MOODIX_MAJ_DELAI` pour les essais |
| `scripts/rescue-update.mjs`, `Mettre-a-jour-Windows.cmd`, `mettre-a-jour-linux.sh` | — | pas portés : l'installeur les remplace (réparer revérifie chaque fichier et remet ce qui manque ; une version plus récente s'installe par-dessus) ; il ne dépend ni de la page ni du serveur installés |
| `lib/update-session.mjs` | `moodix-store/src/session_maj.rs` | rien ; `nlink` lu par `moodix_core::fichiers::nombre_de_noms` |
| `public/update-ui.mjs` — `compactSession` | `session_maj::compacter` | le reste : la page |
| `server.mjs` — `/api/updates`, `/api/updates/install` (GET, POST), `/api/updates/session`, `/session/clear`, `sessionView` | `moodix-server/src/routes/installation.rs` | `llamaFirst`, `installController` : un travail dans la file refuse (409, `busy`) ; `managed`/`controlledOnce` : `Plan::controle`, toujours faux tant que `controle.rs` (étape 8) n'est pas réuni ; un programme non installé dit `available: false` et refuse `install` (`mise-a-jour-non-installe`) |
| `lib/first-launch.mjs` (lu) | `moodix-setup::machine` (la place des disques, Python) | l'installeur fait ce que faisait le premier lancement de la page (moteur du chat, FFmpeg, Python « maintenant ») ; ses routes sont retirées avec lui |
| `lib/desktop-shortcut.mjs` (porté à l'étape 3) | `/api/shortcut` | vise le lanceur de la racine ; l'installeur pose lui-même menu Démarrer, Bureau et `.desktop` |
| `desktop/release.mjs` (lu) | `rust/outils/fabriquer.mjs` | la limite de 7,5 Mio et la liste `CRATES.txt` : sans objet (plus d'archive de sources à 8 Mio par fichier) ; la vérification des licences : `cargo deny` |
| `DISTRIBUTION.md` (lu) | `rust/outils/CLES.md`, l'installeur | Node n'est plus fourni à part ; FFmpeg et llama.cpp sont téléchargés par l'installeur (ou au premier lancement), jamais dans le paquet ; le texte de DISTRIBUTION.md est à refaire avec la publication (pas fait ici) |

Ce qui est nouveau, sans ancien module : l'installeur (fenêtre et terminal), le lanceur, la réparation, la
désinstallation, la reprise d'un ancien Moodix par l'installeur, `moodix-publier`, `fabriquer.mjs`,
`installeur-github.yml` (modèle non activé), `linux-installeur.sh`.

Les essais de l'ancien code (2 800 lignes) : `tests/update-session.mjs` → `session_maj` (normalisation, refus, archive
compactée, copie mise de côté) et `tests/installation.rs` du serveur ; `tests/update-files.mjs`,
`tests/update-archive.mjs` → `sur` et `paquet` (chemins sûrs, liens, empreintes, reprise) ;
`tests/update-route.mjs`, `tests/update-e2e.mjs`, `tests/update-worker.mjs` → les essais réels (`installation`,
`entretien`, et le cycle sous Windows : installer, ouvrir, mettre à jour, mise à jour ratée et retour, réparer,
désinstaller). Pas repris : `tests/update-compat.mjs` et `scripts/check-update.mjs` (la compatibilité avec la
vérification des copies 0.6.x : elles ne se mettent pas à jour vers Rust, elles réinstallent), `tests/rescue-update.mjs`,
`tests/program.mjs` (Moodix.exe dans l'archive), `tests/update-ui.mjs` (la page).

## Abandonnés exprès (étape 5, fin)

- `#migrateTokenizer` de lib/generation-service.mjs (le dossier du tokenizer unique d'avant la 0.6.94, rangé à chaque
  lancement dans chaque workflow qui en manquait, puis retiré de `generation.json`) : **abandonné**. La reprise part du
  dossier de la dernière version de l'ancien serveur, qui a déjà fait ce rangement à chacun de ses lancements depuis la
  0.6.94 (plus de huit cents versions) : un `tokenizerPath` qui reste dans `generation.json` est un rangement
  qui a échoué, déjà dit à l'utilisateur (« Tokenizer à choisir dans les workflows »). Le refaire demanderait à la
  reprise (`moodix-store`, qui ne connaît ni les familles ni le registre des fichiers : aucune flèche ne remonte)
  d'enregistrer des fichiers et de réécrire des workflows de l'utilisateur. Le `tokenizerPath` repris reste dans les
  réglages sans être lu : un workflow qui manque de son tokenizer le dit, comme tout fichier manquant, et se répare dans
  le Studio ou Paramètres › Modèles.

| `public/first-launch.mjs` (le premier lancement : modèle, comptes en ligne, dossier, moteur, dictée, Python, salle) | l'installeur : `moodix-setup` (`parcours.rs`, `configuration.rs`, `fenetre.rs`, `interface/installeur.html`) | la salle et le watermark ne sont plus demandés (choix de la maquette de l'installeur) ; la bibliothèque de Claude n'existe plus ; le dossier des modèles se choisit à « Où installer » |

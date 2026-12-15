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
| `lib/output-names.mjs` | `medias.rs` (`DOSSIERS`, `dossier_de_sortie`, `modele_en_nom`, `nom_de_creation`) | `outputName` (le nom qu'un travail demande au moteur) : étape 5 |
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
| `public/room.mjs` — `roomSettings` ; `public/watermark.mjs` — `WATERMARKS` ; `public/graphics-cards.mjs` — `gpuChoices` | `moodix-store/src/preferences.rs` | `applyGpuChoices` après `/api/preferences` : étape 3 |
| `server.mjs` — routes `history`, `projects`, `gallery` (GET, `persist`, `mark`), `project-gallery`, `library`, `takes/preview`, `takes/conversations`, `takes/restore`, `takes/erase`, `studio/delete`, `preferences`, `attachments`, `/media/previews`, `/media/attachments`, `/media/generated`, `/media/pictures`, `/api/gallery/thumbnail`, `/api/gallery/thumbnail-colors`, `/api/distribution/import` (`keepPicture` : `medias::garder_image_importee`) | `moodix-server/src/routes/donnees.rs` | `historyView`, `galleryView`, `marked`, `shown`, `coverOf`, `sendOriginal`, `eraseConversation`, `eraseTake`, `purgeBins`, `renumber`, `projectFor` portés. `withMontages` (`bobines::utilisations`), les bobines des Archives (`bobines::lister`), les références tirées d'une prise effacée (`references::retirer_par_origines`, d'après `corbeille::origines`), les références, bobines et Distribution d'un projet supprimé (déplacées avant lui) : branchés sur la partie 2b. Laissés : `forgetReadings`, `runtime.forgetConversation`, `runtime.writes` (la conversation dont la prise se fait) : étapes 5-6 ; `applyGpuChoices` : étape 3 ; `sessionView` (session d'une mise à jour) : étape 9. Les verrous `clearingHistory`, `persistingGallery`, `binTurns`, `historySaves`, `savingPreferences` deviennent des transactions ; « occupé » se lit dans la file (`Creation`, `ReponseChat`, `DemandeChat`, `ChargementModeleChat`) |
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
| `lib/llm-advice.mjs` | `moodix-models/src/conseil.rs`, table dans `donnees/llm-advice.json` | `download`, `cancel` : avec les téléchargements des modèles (portés ensuite) |
| `tests/model-files.mjs`, `tests/qwen4exp.mjs` (fichier, parts, placement, profil), `tests/llm-profiles.mjs` (en-tête, Inkling, requête, version, mémoire) | essais de `fichiers`, `moe`, `profils`, `gguf`, `conseil`, `faits` | ceux qui lancent un faux llama-server ou passent par `ChatModel` (lancement, journaux, requête envoyée) : étape 4 ; `cardState` : moodix-machine |
| `public/graphics-cards.mjs` (ce que le serveur compte) | `moodix-machine/src/cartes.rs` | `blockModel`, `sharedCards`, `shareTip`, `REASONS`, `AUTO_TIP` : le dessin du bloc, que la page garde (elle importe toujours ce module) ; le serveur n'en a besoin que de savoir si un choix peut être pris |
| `lib/gpu-devices.mjs` | `moodix-machine/src/affectation.rs` (`Planificateur`) | les cartes, les choix, le LLM et la table des usages sont donnés à chaque compte par l'appelant au lieu de fonctions gardées ; le lancement des moteurs avec ces variables : étape 4 |
| `tests/graphics-cards.mjs`, `tests/gpu-devices.mjs` | essais de `cartes`, `affectation` | les essais du bloc dessiné (page) restent à la page ; ceux qui lancent un moteur (llama-server, dictée, voix, génération) : étape 4 |
| `lib/system-live.mjs` | `moodix-machine/src/direct.rs` (`Direct`) | la mémoire vive et le processeur par `sysinfo` au lieu de `os` de Node (sa fréquence peut différer de quelques MHz de celle du registre) ; la place du disque par `moodix_core::disque` |
| `lib/components.mjs` | `moodix-machine/src/composants.rs`, `commande.rs` (`runVersion` : `executer`) | la ligne « Node.js » : il n'y a plus de Node (la page cache sa bulle sans elle) ; l'environnement du moteur (`nativeEnvironment`) et celui de Python (`environmentVariables`) sont donnés par l'appelant (étapes 4, 5) |
| `lib/llama-builds.mjs` — `detectDevice`, `cudaOf` | `moodix-machine/src/detection.rs` | rien |
| `lib/file-picker.mjs` | `moodix-machine/src/systeme.rs` (`choisir_fichier`) | l'abandon : la demande lâchée tue le sélecteur (Job Object), au lieu d'un signal ; toujours aucun sélecteur sous Mac, comme avant |
| `lib/open-folder.mjs`, `openBrowser` de server.mjs | `systeme.rs` (`ouvrir_dossier`, `lien_ouvrable`, `ouvrir_lien`) | l'explorateur et le navigateur ne sont pas liés à Moodix : ils restent ouverts après lui ; Mac : `open` |
| `lib/desktop-shortcut.mjs` | `systeme.rs` (`Raccourci`) | le programme visé est donné par l'appelant (l'installeur, étape 9, qui porte `/api/shortcut`) |
| `tests/system-live.mjs`, `tests/components.mjs`, `tests/file-picker.mjs`, `tests/desktop-shortcut.mjs`, détection de `tests/llama-builds.mjs` | essais de `direct`, `composants`, `commande`, `detection`, `systeme` | aucun essai n'ouvre un vrai sélecteur, un explorateur, un navigateur ni n'écrit sur le Bureau : leurs scripts et leurs refus sont essayés, pas la fenêtre ; les bandes de courbes de la page (`tests/system-live.mjs`, dernier essai) restent à la page |
| `lib/model-downloads.mjs` — `#fetchOnce` (reprise par `Range`, 206 attendu, `Content-Range`, empreinte, renommage réessayé), `cut`, et ses phrases | `moodix-net` (`telecharger`) | `.part` devient `.partie` ; la reprise demande aussi `If-Range` (l'`ETag` fort ou la date gardés dans `.partie.reprise`) : sans eux, une coupure repart de zéro au lieu de compléter un fichier peut-être changé ; les pauses entre les essais, le jeton de Hugging Face et les fichiers d'un modèle restent à l'étape 3 |
| `lib/first-launch.mjs` — `diskSpace` | `moodix-core/src/disque.rs` (`place`) | `disk` (« D: », « / ») : se déduit du chemin là où la page le demande (étape 4, `/api/setup`) |
| `lib/llama-builds.mjs` (le reste) | `moodix-models/src/llama.rs` (`Builds`, `candidats`, `fichier_de_version`, `derniere_version`) | le téléchargement passe par `moodix-net` (`.partie` au lieu de `.part`, ses phrases pour une source qui répond mal) ; les étapes du travail (`step`) restent écrites dans le code, ce sont des états et non des erreurs ; la mise en service avec le modèle chargé et le retour à l'ancien build (`useLlama` de server.mjs) : étape 4 |
| `tests/llama-builds.mjs` | essais de `llama` | l'installation contre un faux GitHub local, avec de faux outils (décompression, essai) ; ceux qui mettent le build en service dans le moteur (`useLlama`) : étape 4 ; la reprise coupée en route est essayée par moodix-net |
| `server.mjs` — `GET /api/system`, `/api/system/live`, `/api/components`, `POST /api/links/open`, `/api/files/open`, `/api/files/choose` | `moodix-server/src/routes/machine.rs` | qui tient la carte (`who`) et la carte mesurée parmi plusieurs : les moteurs le diront (étapes 4, 5), d'ici là personne et la carte que nvidia-smi écrit ; la fenêtre de choix est refusée pendant une création ou une réponse par la file de travail, pas par les anciens verrous |
| `server.mjs` — `GET /api/llama`, `/api/llama/news`, `POST /api/llama/check`, `/api/llama/install`, `GET /api/llm/advice` | `moodix-server/src/routes/llama.rs` | `useLlama` : le build gardé est écrit dans les réglages (aucun modèle ne tourne encore ici) ; le recharger et revenir à l'ancien : étape 4 ; `POST /api/llm/advice/download`, `cancel` : avec les téléchargements des modèles (501 d'ici là) ; `job` du conseil : toujours « idle » d'ici là |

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
| `server.mjs` — `GET /api/setup`, `POST /api/setup/python` | `moodix-server/src/routes/moteur_python.rs` | `POST /api/setup/folder` : il écrit les réglages de la génération (`generation.save`), étape 5 ; `POST /api/generation/test` : il répond `generation.snapshot()` (le catalogue des modèles), étape 5 |
| `server.mjs` — `runner: generation.status()` de `/api/status`, `generation.close()` à l'arrêt, `prepareOnLaunch` au lancement | `routes/systeme.rs` (`statut`), `serveur.rs` (`arreter_le_travail`), `routes/moteur_python.rs` (`construire`, `suivre`) | l'état du moteur est dit sur le fil (`etat`) à chaque changement ; l'environnement d'une ancienne version reprise (`reprises.ancien_dossier` + `data/runtime`) sert tel quel s'il est le bon |
| `lib/python-environment.mjs` — `#fingerprint` | `python/environnement.rs` (`empreinte`) | les fins de ligne de runner/uv.lock et pyproject.toml sont lues en `\n` : une copie du dépôt extraite en `\r\n` (Windows) demandait les mêmes bibliothèques mais refaisait la vérification ; pour un dépôt en `\n` (celui de l'utilisateur, essayé le 15/12) l'empreinte est celle de l'ancien serveur, au caractère près |

### Les essais de ce domaine

| Ancien essai | Repris dans | Pas repris, et pourquoi |
|---|---|---|
| `tests/generation-worker.mjs` (11) | `moodix-engines/tests/moteur_python.rs` (11, contre un faux moteur qui est le programme d'essais relancé) | rien ; celui des programmes lancés par le moteur (« Windows only ») tourne aussi sous Linux et Mac, et vérifie qu'ils sont morts avant la réponse |
| `tests/python-environment.mjs` (12) | `moodix-engines/tests/environnement_python.rs` (13), `python/environnement.rs` (5) | le lien dur d'uv refusé : sous Linux et Mac seulement (voir plus haut) |
| `tests/generation-progress.mjs` (6) | `python/progression.rs` | rien |
| `tests/generation-failure.mjs` (3) | `python/echec.rs` | rien |
| `tests/first-launch.mjs` — « the room of a disk », « Python as the first launch sees it » | `moodix-core/src/disque.rs`, `python/service.rs`, `moteur_python.rs` (`sans_carte_nvidia_ni_sur_un_mac_rien_ne_s_installe`), `moodix-server/tests/serveur.rs` | les douze autres essais lisent la page (`public/first-launch.mjs`, `public/app.js`) : la page ne change pas, ils restent ceux de Node |
## Étape 3 — la bibliothèque des modèles, leurs licences et leurs téléchargements

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/families.mjs` — `families`, `check`, `family` | `moodix-models/src/familles.rs` (`lire`, `Familles`) | chaque manifeste est gardé tel qu'écrit (`manifestes`, pour `fichiers` et la page) et typé là où le serveur décide, un champ inconnu dans `autres`. Lu une fois au lancement, dans `<programme>/runner` (le dossier parent de la page) : `familyPrompt`, `familyCatalog`, `familyTemplate` servent le catalogue, la création et l'agent (étapes 5a, 5, 6) |
| `lib/model-tree.mjs` | `moodix-models/src/arbre.rs` | rien |
| `lib/native-workflows.mjs` — `workflowFiles`, `regularJson`, `#readAt`, `definitions`, une partie de `validateNativeWorkflow` | `moodix-models/src/workflows.rs` | l'en-tête du module dit ce que la validation ne couvre pas encore : c'est le catalogue (tâche 5a), avec l'état `hidden` des workflows que `definitions` ne filtre donc pas encore |
| `lib/generation-service.mjs` — `modelsDir`, `#foldersNamed`, `foldersOf`, `folderOf` | `moodix-models/src/dossiers.rs` (`DossiersModeles`, `Racines`) | `searchFolders`, `folders`, `defaultFolders` : avec le catalogue (5a) |
| `lib/model-license-list.mjs` ; `licenseOf` de lib/model-downloads.mjs ; la lecture de `runner/downloads.json` | `moodix-models/src/sources.rs` | une source qui ne se lit pas est écartée et dite au journal (l'ancien code la prenait telle quelle, et échouait plus loin) |
| `lib/model-downloads.mjs` (le reste) | `moodix-models/src/telechargements.rs` (`Telechargements`, `RegistreFichiers`) | **pas encore** : la conversion d'un fichier (`convert`, Wan 2.2 Caméra : refusée en le disant, comme l'ancien serveur sans moteur) et la préparation du moteur d'une installation neuve (`engine`, `#prepareEngine`, `preparesEngine`) : le moteur Python, étape 4 ; `repairNested` et `raise` (les tokenizers d'avant 0.6.506 rangés un niveau trop bas) : appelés par le catalogue au lancement (5a), qui a les propriétaires des fichiers (`shippedFiles`). Changé : le jeton est dans le coffre (plus de `huggingface-token`) ; un `.part` d'avant est repris s'il a son empreinte, sinon laissé et dit (`kept`) ; un fichier nommé deux fois n'est pris qu'une fois (l'ancien code refusait le second dossier, « existe déjà ») ; le disque d'un dossier se reconnaît par `st_dev` sous Linux et Mac, par son lecteur sous Windows (au lieu du numéro de volume) ; « en attente que Windows libère le dossier » n'est plus dit pendant les réessais du renommage d'un dossier (moodix-core ne dit pas qu'il attend) ; « la source a répondu » se lit dans `Avancee::source_repondue` au lieu de `job.reached` |
| `lib/models.mjs` (avec `modelFolderName`, plus haut) et `lib/relocate.mjs` | `moodix-models/src/bibliotheque.rs` | models.json devient une ligne `models` de `reglages` (le module ne touche pas la base : `lire`, `ecrire`) ; la file d'écritures (`pending`) : la place `ChargementModeleChat` que la route prend ; un dossier parent cherché qui ne se lit pas est sauté (l'ancien code faisait échouer toute la recherche) ; `memoryValues` vérifie les trois valeurs comme `normalizeConfig` (copié, jusqu'à ce que l'étape 4 le porte) ; `remember`, `llmSettings` : portés (`retenir`), leur route (`/api/settings`) est à l'étape 4 ; `localeCompare` refait à ses trois niveaux, comparé à Node |
| `lib/model-versions.mjs` | — | **pas porté** : il demande le registre des fichiers (`resolve`, `register`) et la validation entière (`withVersion`, `withSettings`) du catalogue ; décidé avec le chef et l'agent du catalogue : il viendra avec 5a (trait `Versions { ajuste, applique }`, état dans une ligne `model-versions` de `reglages`) |
| `lib/model-choices.mjs`, `lib/model-table.mjs`, `lib/model-guard.mjs`, `lib/model-routes.mjs` | — | **pas portés** : leurs entrées viennent du catalogue (`localEntries` lit `tool-catalog.mjs` : `verbSlots`, `serves`, `lengthsOf`, `TASKS`) et des comptes cloud (`model-director.mjs`) ; `/api/capabilities*` reste 501 (décision du chef) ; à porter avec 5a et l'étape 5 |
| `server.mjs` — `GET /api/models` (`libraryView`), `POST /api/models/add`, `locate`, `select`, `remove`, `GET /api/downloads`, `POST /api/downloads/start`, `cancel`, `token`, `GET /api/model-licenses` ; `models` et `modelName` de `/api/bootstrap` | `moodix-server/src/routes/modeles.rs`, `routes/systeme.rs` | `select` et `remove` ne relancent ni n'arrêtent le modèle de chat (aucun moteur ne tourne : étape 4) ; `select` ne rend pas le chat au modèle local (`chat.use(null)`, étape 6) ; `/api/downloads/start` ne trouve pas encore une version d'un modèle seule (`versionWorkflow`, 5a) ; le registre des fichiers est provisoire (un fichier est là s'il est sous son nom dans un dossier de sa sorte, rien n'est enregistré) jusqu'au registre de 5a ; `/api/generation*` reste 501 (5a) |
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
- tests/model-versions.mjs, tests/model-table.mjs, tests/models-table.mjs (sauf la licence), tests/chosen-default.mjs :
  les versions et la table des usages, pas portées (voir plus haut) ; tests/model-folders.mjs, tests/relocation.mjs (sauf
  le premier), tests/family-templates.mjs : le registre des fichiers, le catalogue et ses modèles (5a) ;
  tests/layout-downloads.mjs : la maquette du plateau (étape 5) ; tests/llm-settings.mjs (le reste) : `/api/settings`
  et le LLM conseillé (étape 4 et routes de llama.cpp).

## Étape 6 — les modèles de chat distants (`moodix-agent::distants`, `routes/distants.rs`)

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/remote-models.mjs` | `distants/connexions.rs` | `remote-llms.json` devient la ligne `remote-llms` de `reglages` (lue « stricte » avant une écriture : une liste abîmée n'est jamais réécrite, une connexion illisible garde sa place) ; `remote-llm-keys.json` devient le coffre : une clé par fournisseur de la liste (`NomDeCle::Claude`, `OpenRouter`), une par connexion d'un autre service (`NomDeCle::Connexion(id)`). Un fournisseur de la liste n'a donc qu'une connexion : une nouvelle connexion de ce preset modifie la sienne (la page n'en fait jamais une seconde). Une clé donnée pour une connexion ChatGPT n'est pas gardée (elle ne servait à rien). Le message « fichier des clés illisible » n'a plus lieu : une erreur du coffre est une erreur inattendue. `keyChanged` devient un canal (`cles_changees`), que les créations cloud (étape 5) écouteront |
| `lib/chat-model.mjs` — sa part distante | `distants/modele.rs` (`ModeleDistant`, et `Fournisseur` dans `distants/mod.rs`), `distants/compatible.rs` | la part locale (`engine`, `localRequest`, `/v1/chat/completions` de llama.cpp) : le moteur du chat local, étape 4, puis la boucle ; `busy`, `activeRequest` : la file (`ReponseChat`, `ChargementModeleChat`) ; `stop()` d'une demande distante : l'arrêt passe par l'`Annulation` de la demande. `listModels` trie comme `localeCompare` par une règle écrite (ponctuation, chiffres, lettres sans casse, minuscule d'abord), pas par ICU : un ordre identique pour des identifiants de modèles, pas pour toute langue |
| `lib/chatgpt.mjs` | `distants/chatgpt.rs` | `chatgpt-account.json` devient l'entrée `chatgpt` du coffre (le même JSON). La signature du jeton d'identité est vérifiée par `ring` (RS256, ES256). Deux renouvellements demandés à la fois n'en font qu'un (le second relit le jeton neuf) ; un 401 renouvelle le jeton refusé seulement s'il n'a pas déjà été remplacé. Une erreur de découverte (OpenID) est dite comme une erreur du réseau, et plus « La connexion à ChatGPT a échoué : … » avec le message brut |
| `lib/claude.mjs` | `distants/claude.rs` | **plus de bibliothèque** : `@anthropic-ai/sdk` 1.4.0 remplacée par les appels HTTP (`POST /v1/messages`, `GET /v1/models?limit=100&after_id=…`) ; mêmes corps (comparés), en-têtes utiles (`Authorization: Bearer`, `anthropic-version: 2026-10-21`, `anthropic-beta`, `Accept`) ; les `x-stainless-*` et l'agent de la bibliothèque ne sont pas envoyés. Réessais comme elle (2 ; 408, 409, 429, 5xx ; `x-should-retry` ; `retry-after-ms`, `retry-after`, sinon 0,5 s doublé, 8 s au plus) sauf : un délai demandé de plus d'une minute n'est pas attendu (la limite est dite), et une erreur réseau n'est réessayée que si la connexion n'a pas pu s'ouvrir (la demande n'est jamais partie). `install`, `status().library`, `npmCli`, le délai d'installation : sans objet, `library` est toujours `ready` |
| `lib/openrouter.mjs` | `distants/openrouter.rs` | rien ; la page de retour écoute sur 127.0.0.1 et ::1 (`distants/retour.rs`, partagé avec ChatGPT) |
| `lib/context-count.mjs` | `distants/comptage.rs` (`compter_llama`) | porté, pas encore appelé : `/api/context` est une route de la boucle (étape 6, suite) |
| `server.mjs` — `remoteView`, `useProvider`, les routes `/api/remote/*` | `moodix-server/src/routes/distants.rs` | `select` vers un modèle distant n'arrête pas le modèle local (son moteur n'est pas porté, étape 4) ; les refus « en cours » viennent de la file : une réponse ou une demande au chat en cours → « Une réponse est en cours. Attendez sa fin. », une création → la phrase de la route |
| `server.mjs` — `status()` (part du chat) | `routes/systeme.rs` (`statut`) | un modèle distant choisi remplace l'état du modèle local (`remote`, `busy` d'après la file) |

### Essais de ces domaines

Repris en Rust (`moodix-agent/src/distants/essais/`, 43 essais, et `moodix-server/tests/distants.rs`), contre un faux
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
- Le juge, scénario « agent » : 15 étapes des modèles distants et ce que reçoit le faux fournisseur.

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

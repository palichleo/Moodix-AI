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

## Étape 5a — le catalogue des workflows, le registre des fichiers des modèles

Comparé à l'ancien code au caractère près par `rust/outils/comparer-catalogue.mjs` (le travail que le moteur reçoit,
la vérification, le schéma de l'outil, les réglages modifiables et non lus, l'empreinte, les parties changées et la
liste du catalogue, sur les 18 workflows livrés et leurs variantes) et sur un vrai dossier de modèles par
`rust/outils/comparer-disponibilite.mjs` (en-têtes seulement).

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/native-workflows.mjs` — `validateNativeWorkflow`, `valueMatches`, `rangeText`, `effective`, `standIn`, `madePolicy`, `madeLora`, `componentStandIn`, `checkNarrowing`, `validatePolicy`, `componentPolicy`, `promptTemplate`, `expansionConfig`, `jsonValue`, `canonical`, `ownSettings`, `settledWorkflow`, `workflowFingerprint`, `changedParts` | `moodix-models/src/workflows/regles.rs` (`verifier`, `convient`, `bornes_dites`, `effectif`, `remplacant`, `politique_faite`, `lora_fait`, `reglages_propres`, `stabiliser`, `empreinte`, `parties_changees`) | un workflow vérifié est son JSON (`Workflow`), clés dans leur ordre ; ses nombres sont tenus comme JavaScript les tient (`moodix_core::json` : `1.0` est `1`, écrit `1`). Les refus en français ont leur code et leur phrase dans `fr.toml` ; ceux de l'éditeur, en anglais, passent par `workflow-invalide`. Un message d'une lecture JSON ratée n'est plus celui de Node (il va au journal). Les cycles de `jsonValue` : impossibles dans du JSON lu |
| `lib/native-workflows.mjs` — `resolveNativeWorkflow`, `nativeWorkflowReferences`, `unreadParameters`, `onlyRoles`, `editableParameters`, `sizeInFormat`, `referenceLora`, `policySchema`, `workflowSchema`, `nativeWorkflowImageInputs` | `workflows/travail.rs` (`travail`, `entrees_demandees`, `reglages_non_lus`, `reglages_modifiables`, `taille_dans_le_format`, `lora_des_sujets`, `schema_du_reglage`, `schema`, `places_decrites`) | le registre est un trait (`Fichiers`), que `registre::Registre` implémente ; un chemin réel perd le préfixe `\\?\` de Windows, comme `fs.realpath`. Le travail s'écrit par `moodix_core::json::ecrire` (ce que `JSON.stringify` écrivait) : à l'étape 4, le moteur doit le recevoir ainsi |
| `lib/native-workflows.mjs` — `NativeWorkflowCatalog`, `namedReason`, `nameLoras`, `regularJson`, `workflowFiles`, `checkAssets`, `absentAsset`, `unsetComponent` | `workflows/catalogue.rs` (`Catalogue`, `Etat`, `verifier_fichiers`, `raison_nommee`), `workflows/mod.rs` (`lire_json`, `fichiers_du_dossier`, `definitions`) | `workflow-natives.json` devient une ligne `workflow-natives` de la base (`Etat::lire` / `en_valeur`) : le catalogue la lit et rend la suivante, l'appelant l'écrit. **Changé exprès** : enregistrer par-dessus un fichier de l'utilisateur qui ne se lit pas le met d'abord à part (`<id>.illisible-<instant>.json`, que le catalogue ne lit pas) au lieu de l'écraser ; rétablir ou retrouver une copie identique à celle livrée fait de même. `onWarning` et `warnings` : `liste` rend les workflows écartés, l'appelant les dit au journal. `capabilities` : données par l'appelant (le moteur, étape 4). `versions` (`fitted`, `applied`, lib/model-versions.mjs) : un trait `Versions`, que personne n'implémente encore (les versions des modèles ne sont pas portées). `prepare().outputNodes` (toujours vide, lu par personne) : retiré. `sameName` (`toLocaleLowerCase('fr')`) : `to_lowercase` |
| `lib/generation-assets.mjs` | `moodix-models/src/registre.rs` (`Registre`, `est_un_lora`, `correspond`, `ecart_tokenizer`, `fichiers_livres`, `Lieux`) | `generation-assets.json` devient une ligne `generation-assets` de la base, lue à la création du registre, réécrite après chaque enregistrement (plus de relecture du fichier changé par un autre : il n'y en a plus) ; un registre entier illisible refuse chaque demande et n'est jamais réécrit, comme avant. Ce qui est gardé d'un fichier lu (`known`) l'est par sa taille et sa date (la bibliothèque standard ne donne pas l'inode sous Windows). `localeCompare(…, { numeric: true })` : `ordre_naturel` (chiffres par leur valeur, lettres sans casse). Les dossiers (`roots`, `folder`) sont un trait (`Lieux`) |
| `lib/generation-service.mjs` — `suggestTokenizer` (la route), `foldersOf`, `searchFolders`, `roots` des fichiers | `moodix-server/src/routes/catalogue.rs` (`tokenizer`, `LieuxReglages`) | `LieuxReglages` est provisoire : la bibliothèque des modèles a `moodix_models::dossiers` (pas encore réuni), qui le remplace avec `searchFolders`. `exactVersions` : avec les téléchargements des versions |
| `lib/unnamed-workflow.mjs` — `namesModel`, `withoutUnnamedWorkflow` | `moodix-create/src/modele_nomme.rs` (`nomme`, `sans_workflow_non_nomme`) | `withChosenDefault` : il lit le directeur des modèles (`usageFor`), la table des usages (`USAGES`) et `cloudCallName`, pas encore portés : étape 6, avec l'appel du chat qui s'en sert |
| `lib/studio-presets.mjs`, `checkStyles` de `lib/tool-runtime.mjs` | `moodix-create/src/prereglages.rs` (`verifier`, `styles`, `tous`, `garder`) | `studio-presets.json` devient une ligne `studio-presets` ; `pending` : la route écrit en une fois. `all()` pour `GET /api/studio` : `tous`, appelé par la création (5b) |
| `lib/generation-progress.mjs` | `moodix-create/src/durees.rs` (`etape`, `cle`, `Horloge`, `Durees`) | `generation-timing.json` devient une ligne `generation-timing` ; l'état du travail lu par `fraction` est une liste fermée (`Moment`) ; l'emploi pendant une création : 5b |
| `public/formats.mjs` — `FORMATS`, `FAMILY_SIZES`, `formatOf`, `nearestFormat` (sans liste), `sizeFits`, `sizesFor`, `nearestSize` | `moodix-core/src/formats.rs` | les bobines (`moodix-store`) prennent ces tailles au lieu de leur copie, retirée. `formatsFor`, `RESOLUTIONS` et ce qui s'en sert (`resolutionIn`, `resolutionSize`, `sizeRefusal`, `resolutionChoices`, `nearestResolution`, `sizeLabel`, `sizeTag`, `sizesShown`) : seule la page les lit |
| `public/setting-names.mjs` — `SETTING_NAMES`, `CHOICE_NAMES`, `ASKED`, `isSetting` | `moodix-models/src/noms.rs` | `VALUE_NAMES`, `SETTING_TIPS`, `SHORT_NAMES`, `settingName`, `SETTING_HELP` : seule la page les lit. La page garde sa copie tant qu'elle n'est pas générée d'ici |
| `server.mjs` — `POST /api/generation/assets`, `/tokenizer`, `/workflows`, `/api/studio/preset` | `moodix-server/src/routes/catalogue.rs` | les refus « en cours » viennent de la file de travail (création, réponse ou demande au chat, fenêtre de choix ; un export de bobine) ; `savingGeneration` : plus de verrou, chaque route écrit en une fois. `GET /api/generation`, `POST /api/generation/reset`, `/unhide` répondent par tout l'état de la génération (`snapshot`) : 501 jusqu'à la création (5b), le catalogue a déjà `retablir`, `montrer_caches`, `nombre_caches`. `/models/version` : avec les versions des modèles |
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
  former tokenizer is kept in the settings » : `#migrateTokenizer` de generation-service (5b).
- tests/workflow-options.mjs, tests/workflow-policies.mjs : ils passent par l'outil du chat (`ToolCatalog`), le Studio
  et `ToolRuntime` (étapes 5b et 6) ; leur effet sur le travail de chaque workflow livré est comparé par
  `comparer-catalogue.mjs`.
- tests/formats.mjs — les résolutions nommées (0.6.518) : la page.

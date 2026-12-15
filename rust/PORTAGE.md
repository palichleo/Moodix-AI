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
| `lib/global-context.mjs` | — | sa vérification (16 000 caractères) : avec `/api/settings`, étape 4 |

## Lus pour les décisions, à porter par leur étape

| Ancien module | Étape, crate | Ce qu'il faut savoir |
|---|---|---|
| `lib/history.mjs` | 2, store | révisions et `stale`, corbeille et sa note, versions gardées, réparation d'un fichier illisible (remplacée par la base, mais la reprise doit la refaire sur l'ancien dossier), titres (`shownTitle`, `titleFrom`), `pruneUnsaved` |
| `lib/gallery.mjs` | 2, store | rang des sorties jamais redonné, numéros gardés à l'enregistrement, favoris et avis, corbeille des prises (`trashTake`, `restoreTake`, `#withTrashed`), copies d'analyse gardées en mémoire seulement, `citedSources` pour l'effacement |
| `lib/projects.mjs` | 2, store | `inbox` « Conversations » toujours là, 1 000 projets au plus, noms de 1 à 80 caractères |
| `lib/generation-service.mjs`, `lib/generation-worker.mjs` | 4-5, engines et create | une demande à la fois au moteur Python, file d'attente côté serveur, délai compté dès l'écriture, arrêt de l'arbre (`taskkill /T`) remplacé par le Job Object |
| `lib/engine.mjs` | 4, engines | `--offline`, `LLAMA_ARG_FIT=off`, relance avec plus de modèle sur le processeur en cas de mémoire manquante |
| `lib/tool-runtime.mjs` (survol) | 5, create | `active`, `gpuBlocked`, `writes`, `seen`/`left` (l'onglet propriétaire disparaît avec la boucle au serveur, étape 6), séries, `#keep`/`yieldGpu` |
| `public/app.js` — `sendMessage`, `refreshStatus` | 6, agent | les dix genres de `local_tool_request`, l'attente du modèle après une création (`backAfterCreation`), les lectures (huit par tour) |
| `scripts/launch.mjs` | 8, app | remplacé par le programme unique : la fenêtre trouve le serveur par `moodix.instance` |
| `desktop/src/main.rs` | 8, app | une seule fenêtre (port − 1), titre de la page comme canal, fermeture pendant une création, écran de démarrage |
| `tests/fixtures/fake-*.mjs` | juge | repris par `rust/juge/` |

## Étape 2 — références, bobines, Distribution, vignettes

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/resources.mjs` — `Resources` | `moodix-store/src/references/mod.rs` | les fiches passent dans la base (`references_projet`, `compteurs_references`) ; les fichiers restent dans `resources/<id>/`. `mutate`/`pending` : transactions. `readers` (fermer les fichiers lus avant de supprimer) : Rust ouvre les fichiers avec le partage de suppression sous Windows, rien à fermer. `plainFolder` ne vérifie plus chaque dossier parent, seulement le dossier des références et celui de chaque référence (un parent lié, comme `/var` sur Mac, n'est pas un défaut). `close` : l'envoi tient sa place dans la file (`ImportReference`), l'arrêt l'attend ; un envoi lâché retire son dossier. Une référence sans fichier n'est plus listée « Ressource illisible » : il n'y en a plus dans la base (la reprise l'écarte et le dit) |
| `lib/resources.mjs` — `shownCatalog`, `prune`, `catalog`, `joined`, `keepStill`, `stillOf` | `references::{catalogue_montre, ranger, catalogue, jointes, garder_image, image_de}` | rien |
| `lib/resources.mjs` — `resourceCatalogPrompt`, `capableResourceTool`, `localResourceTool`, `resourceReadIds`, `refsToIds` | — | textes et outils lus par le modèle : étape 6 (agent) |
| `server.mjs` — `eraseAround` (références tirées d'une prise effacée) | `references::retirer_par_origines` | l'appel vient avec l'effacement des prises (conversations et prises) |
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

## Les médias (étape 7, `moodix-media`, `routes/medias.rs`)

| Ancien module | Où | Laissé de côté, et pourquoi |
|---|---|---|
| `lib/media-info.mjs`, `public/media-info.mjs` (lecture, `stamp`, `describe`, `stampRecord`) | `moodix-media/src/fiche.rs` | `public/media-info.mjs` reste à la page (elle lit les fiches des fichiers déposés) ; le serveur a la même lecture en Rust. `stampRecord` reçoit le chemin de chaque sortie de l'appelant (la galerie) au lieu de `generatedFile` |
| `lib/wave-levels.mjs` | `moodix-media/src/ondes.rs` | rien |
| `lib/take-film.mjs`, `runner/video/film.py` | `moodix-media/src/film.rs` (`lire_film`, `onde_de`, `choisies`) | FFmpeg au lieu de PyAV, NumPy et Pillow : le son lu en mono à 12 kHz par FFmpeg (même rééchantillonneur, swr), la bande coupée par `scale … lanczos, crop` au lieu de `ImageOps.fit`, encodée par mjpeg (`-q:v 3`) au lieu de Pillow (qualité 82) : les mêmes images choisies, pas les mêmes octets. Une vidéo sans durée déclarée prend la fin de ses paquets (lus sans décoder) |
| `server.mjs` — `filmOf`, `filmTurn`, `forgetReadings` ; `lib/thumbnails.mjs` — `film`, `keepFilm`, `strip` | `moodix-media/src/film/gardes.rs` (`Gardes`) | la galerie (le chemin d'une prise, son genre) est donnée par l'appelant : les routes `/media/films`, `/media/strips` attendent la galerie du store (`NON_PORTEES`) |
| `lib/video-still.mjs`, `runner/video/still.py` | `moodix-media/src/image_fixe.rs` | FFmpeg : `-sseof` 2, 8 puis 32 s avant la fin et `-update 1` (la dernière image décodée), puis depuis le début ; la copie JPEG par FFmpeg (`-q:v 2`) au lieu de Pillow (qualité 88). Son emploi (une référence faite d'une image de vidéo) : étape 5 (moodix-create) |
| `lib/montage-sounds.mjs`, `runner/video/import_sound.py` | `moodix-media/src/sons.rs`, routes dans `routes/medias.rs` | `lender` (un second nom dans le dossier des sorties le temps d'un export) disparaît : le moteur Python ne lisait que ce dossier ; FFmpeg lit le fichier où il est. `move` (un projet qui part) : les sons restent dans `montages/<projet>/sons/` et le store les y retrouve (étape 2). `MontageSounds.media` : `fichier_servi::servir` |
| `runner/video/montage.py` | `moodix-media/src/assemblage.rs` | la règle « seulement un fichier du dossier des sorties » : les chemins viennent du serveur, plus d'une requête d'un autre programme ; un chemin doit être absolu, d'une extension connue et un fichier. Le manifeste et le dossier `video/` d'une création (`publish`, `output_place`) : à l'appelant (la galerie). `-filter_complex_script` devient `-/filter_complex` (FFmpeg 7 et plus). Un film trop long pour la ligne de commande se lit depuis le dossier commun de ses fichiers (et non plus le seul dossier des sorties) |
| `runner/video/watermark/*.png` | `moodix-media/filigranes/` (dans le programme, `include_bytes!`) | une copie : le moteur Python garde les siennes tant que l'ancien serveur vit |
| `lib/montage-export.mjs` — `takeFiles`, `exportTakes` | `bobine::Fichiers` (trait, l'appelant le fait avec la galerie), `bobine/export.rs` (`exporter_prises`) | `exportMontage` (le film gardé comme une prise d'une conversation) : `assemblage_de` + `assembler` + la fiche, à brancher avec la galerie (`NON_PORTEES`) |
| `lib/montages.mjs` — `assemblyOf`, `planName` ; `public/montage-model.mjs` — `placed`, `montageSeconds`, `planStarts`, `mono`, `folderName` | `moodix-media/src/bobine/mod.rs` | lu du JSON gardé, sans dépendre de `moodix-store` (qui a ses propres `debuts`, `secondes_du_film`) ; le reste de `montage-model.mjs` est le dessin de la page |
| `lib/reel-export.mjs` — `exportReel`, `reelTakes`, `reelFilmOf`, `reelManifest`, `reelFolder`, `reelFilm` | `moodix-media/src/bobine/export.rs` | les empreintes : le même JSON (nombres écrits comme JavaScript), donc les manifestes `.bobine.json` d'avant restent valables ; le nom du fichier provisoire d'un film (`creationName('bobine-auto')`, `LEFT_FILM`) : FFmpeg écrit `.<nom>.<uuid>.tmp.mp4` à côté de `.en-cours/NNN.mp4`, que le balayage retire |
| `lib/reel-export.mjs` — `ReelExports` | `moodix-media/src/bobine/travaux.rs` (`Bobines`, trait `Monde`) | l'horloge injectée (`clock`) : les délais sont donnés (`Delais`) et les essais en prennent de courts ; chaque export prend sa place dans la file de travail (`ExportBobine`, `Lieu::Encodage`) ; le `Monde` avec la galerie et les réglages : à écrire au branchement des routes `autoexport` |
| `lib/reel-export.mjs` — `cpuEncoder`, `runProcess`, `enginePython`, `SCRIPT`, `reasonOf`, `endTree` | `bobine/export.rs` (`EcritureFfmpeg`), `ffmpeg/mod.rs` (`lancer`), `moodix-machine` (`Commande::priorite_basse`) | plus de Python ni de script écrit à chaque fichier : FFmpeg directement, à la plus basse priorité ; `CUDA_VISIBLE_DEVICES=-1` n'a plus d'objet (l'encodeur de la carte est choisi exprès, voir plus bas) ; l'arrêt de l'arbre : le Job Object / le gardien |
| `lib/takes-zip.mjs` | `moodix-media/src/zip.rs` | chaque fichier lu deux fois (son CRC, puis ses octets) au lieu d'être gardé entier en mémoire ; la date en temps universel (Node écrivait l'heure locale). Les routes : avec la galerie |
| `runner/media.py`, `runner/video/export.py` | — | ce que le moteur écrit de ses propres créations : il les écrit toujours (le moteur Python reste) |

**L'encodeur H.264.** libx264 à CRF 18, comme avant, sauf si l'encodeur d'une carte encode vraiment une image de
256 × 256 (essai de quelques secondes, une fois par lancement, au premier film) : NVENC (Windows, Linux), AMF et QSV
(Windows), QSV (Linux), VideoToolbox (Mac). Un film que l'encodeur de la carte refuse est refait par libx264.

**FFmpeg.** Celui que Moodix a téléchargé (`engines/ffmpeg/<version>/`), sinon celui du système s'il a la version 7 ou
plus, libx264, aac, pcm_s16le, png, mjpeg, les filtres et les formats utilisés. Le téléchargement
(`ffmpeg::installation::installer`, versions et empreintes dans `SOURCES`) passe par `moodix-net` ; l'installation est
essayée sur un faux serveur local (archive, empreinte, extraction, version d'avant retirée). **Aucune route ni la page
ne le déclenche encore** : à décider avec l'installeur (étape 9) ou Paramètres.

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
| `runner/tests/test_film.py`, `tests/take-film.mjs` | `film/essais.rs`, `film/gardes.rs` | « la commande tourne à part du moteur » : plus de moteur ; les routes `/media/films` et la reprise au lancement suivant : avec la galerie |
| `runner/tests/test_still.py`, `tests/video-still.mjs` | `image_fixe.rs` | les outils du chat (`{"take": 25, "frame": "last"}`), la référence faite d'une image : étapes 5 et 6 |
| `runner/tests/test_import_sound.py`, `tests/montage-sounds.mjs` | `sons/essais.rs`, `moodix-server/tests/medias.rs` | un MP3 (aucun encodeur MP3 garanti pour le fabriquer), un son de plus de deux heures (trop long à fabriquer ; la règle est dans `convertir`) ; ce qui passe par les bobines et la galerie (« pas une prise », la corbeille, un projet qui part) : store et galerie |
| `tests/reel-export.mjs` | `bobine/travaux/essais.rs` (11) | « jamais un instant sans l'assemblage » (le renommage observé) : `renommer_avec_reessai` de moodix-core en répond ; la priorité basse et l'arbre arrêté : `moodix-machine/tests/processus.rs` ; le script Python : supprimé ; `galleryTakes` et la route `autoexport` : avec la galerie |
| `tests/takes-zip.mjs` | `zip.rs` | la route `/api/takes/zip` et la réponse coupée : avec la galerie |
| `tests/watermark.mjs` | `assemblage/essais.rs` (place et pose) | les réglages de la page (choix, Paramètres) : la page et les préférences (store) |

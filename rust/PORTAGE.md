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
| `lib/first-launch.mjs` — `pythonView`, `setupView` | `python/service.rs` (`vue_installation`, `vue_dossier`) | `available` est faux aussi sans carte NVIDIA (voir la ligne d'avant) |
| `lib/components.mjs` — `runVersion`, `torchVersion`, `nvidiaVersion`, `pythonRows`, `nvidiaRow`, `PYTHON_PROBE` | `python/composants.rs` (`interroger`, `version_torch`, `version_nvidia`, `lignes_python`, `ligne_nvidia`, `SONDE_PYTHON`) | `llamaVersion`, `llamaRow` : avec llama.cpp (étape 4, autre partie) ; la ligne « Node.js » disparaît avec Node ; la route `/api/components` (domaine machine) assemble ces lignes quand elle est portée |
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
| `tests/components.mjs` (3) | `python/composants.rs` (les versions de PyTorch et NVIDIA, les lignes Python) | les versions de llama.cpp et la ligne llama.cpp : avec llama.cpp ; la ligne Node.js : disparue |
| `tests/first-launch.mjs` — « the room of a disk », « Python as the first launch sees it » | `moodix-core/src/disque.rs`, `python/service.rs`, `moteur_python.rs` (`sans_carte_nvidia_ni_sur_un_mac_rien_ne_s_installe`), `moodix-server/tests/serveur.rs` | les douze autres essais lisent la page (`public/first-launch.mjs`, `public/app.js`) : la page ne change pas, ils restent ceux de Node |

# Les 72 essais qui passent par `createApplication`, et ce qu'ils deviennent

Tri fait le 15/12 en lisant ce que chaque fichier de `tests/` donne à `createApplication` (les pièces qu'il
remplace) et s'il écrit ou lit lui-même dans le dossier des données. À affiner par l'agent qui convertit : un fichier
peut mêler plusieurs sortes. Ce qui est converti se coche ici, dans le commit de la conversion.

Sortes :
- **J** : scénario du juge tel quel (HTTP seulement, dossier vide).
- **J+R** : scénario du juge quand la reprise existera (étape 2) : l'essai prépare l'ancien dossier (fichiers JSON,
  manifestes) avant de lancer le serveur ; le juge préparera ce dossier, le nouveau serveur le reprendra.
- **J+F** : scénario avec les faux programmes du juge (`faux/`, lancés par le relais) au lieu des fonctions injectées
  (`spawnProcess`, `generationWorker`, `dictation`, `voice`, `takeFilm`, `importSound`, `reelEncode`, `readGpus` →
  un faux `nvidia-smi`).
- **J+D** : avec un faux fournisseur distant (`faux/distant.mjs`, une seule adresse pour tous les services : le chat
  compatible OpenAI sous `/v1`, Claude sous `/anthropic` ; les créations cloud, `faux/cloud.mjs`, sous `/openrouter` et
  `/runware` quand le scénario dit `cloud: true`). L'ancien serveur le vise par les options de `createApplication`
  (`cloud`, `claude`, `openrouter`, `chatgpt`), le nouveau par `AXOLITHE_FOURNISSEURS=http://127.0.0.1:<port>`, chaque
  service sous son chemin, lu par une compilation de mise au point seulement (rust/ARCHITECTURE.md § 10).
- **Rust** : réécrit en essais Rust de sa crate : l'essai lit les fichiers que l'ancien serveur écrit (le nouveau
  écrit SQLite), ou remplace une pièce qu'aucun programme ne remplace (le choix de fichier du système, le navigateur
  ouvert, l'horloge).
- **8**, **9** : le lanceur, la fenêtre, les mises à jour : réécrits avec leur étape.

Les scénarios déjà écrits (`scenarios/*.mjs`) couvrent une petite part de chaque domaine : ils servent de modèle.

## Données (étape 2, `scenarios/donnees.mjs`)

| Essai | Lignes | Sorte | Remarque |
|---|---|---|---|
| defaults.mjs | 65 | J | bootstrap, préférences, `/api/settings` (étape 4) |
| interface-settings.mjs | 209 | J | préférences de la salle |
| preferences.mjs | 150 | J+R, Rust | ✓ `scenarios/reprise.mjs` (relues après la reprise), `axolithe-store/src/preferences.rs` |
| global-context.mjs | 78 | J, Rust | ✓ en Rust (`conversations.rs`, `reprise/essais.rs`) ; le contexte envoyé au modèle : étape 6 |
| data-writes.mjs | 126 | Rust | pas repris : la base écrit en entier ou pas du tout (rust/PORTAGE.md) |
| history.mjs | 515 | J+R | ✓ `scenarios/reprise.mjs`, `conversations/essais.rs` |
| history-clear.mjs | 115 | J+R | ✓ `conversations/essais.rs` ; la suppression et le jeton : `scenarios/donnees.mjs` |
| history-delete.mjs | 179 | J+R, Rust | ✓ `scenarios/reprise.mjs`, `conversations/essais.rs` ; les liens : sans objet avec la base |
| history-guards.mjs | 473 | J+R, Rust | ✓ révisions, corbeille, journal : `scenarios/reprise.mjs`, `conversations/essais.rs` ; fichiers abîmés : `reprise/essais.rs` |
| projects.mjs | 329 | J+R | ✓ `scenarios/reprise.mjs` (déplacement, projet supprimé), `prises/essais.rs` |
| takes.mjs | 301 | J+R | ✓ `scenarios/reprise.mjs`, `prises/essais.rs`, `reprise/essais.rs` (les prises d'avant les numéros) |
| library.mjs | 2649 | J+R | ✓ en partie (routes de la bibliothèque et des galeries : `scenarios/reprise.mjs`) ; la page : contrôle d'interface |
| library-index.mjs | 477 | J+R | ✓ `axolithe-server/tests/donnees.rs` (10 000 prises, originaux gardés par le navigateur) ; les couleurs : `references_bobines.rs` |
| image-transfer.mjs | 48 | J | |
| output-folders.mjs | 424 | J+R | |
| output-presence.mjs | 236 | J+R | ✓ `scenarios/reprise.mjs` (étape `avant` : un fichier effacé à la main), `medias.rs` |
| erase-media.mjs | 390 | J+R, Rust | ✓ `scenarios/reprise.mjs`, `prises/essais.rs`, `effacement.rs` ; ce que le modèle lit d'une prise de la corbeille : étape 6 |
| objects-3d.mjs | 314 | J+R | |
| takes-zip.mjs | 140 | J+R | essais Rust (axolithe-media `zip`, axolithe-server `tests/medias.rs`) |
| distribution.mjs | 334 | J+R, J+F | la voix (faux llama-server de la voix) |
| resources.mjs | 703 | J+R, J+F | les références, lues par le modèle |

## Machine (étape 3, `scenarios/machine.mjs`)

| Essai | Lignes | Sorte | Remarque |
|---|---|---|---|
| gpu-devices.mjs | 439 | J+F | `readGpus` → faux `nvidia-smi` |
| graphics-cards.mjs | 447 | J+F | |
| external-links.mjs | 148 | Rust | `openUrl` : le navigateur du système |
| settings-picker.mjs | 109 | Rust | `filePicker` |
| settings-validation.mjs | 167 | J | |
| settings.mjs | 105 | J+F | |
| portability.mjs | 150 | J+F | chemins avec espaces et accents |
| limits.mjs | 90 | J+F | tailles des corps |

## Modèles (étape 3, `scenarios/modeles.mjs`)

| Essai | Lignes | Sorte | Remarque |
|---|---|---|---|
| models.mjs | 320 | J+F | ✔ converti : scénario `modeles` (préparation par fonction), essais de `bibliotheque` et `axolithe-server/tests/modeles.rs` ; le modèle qui tourne : étape 4 |
| llm-profiles.mjs | 421 | J+F | GGUF factices |
| llm-settings.mjs | 369 | J+R, Rust | `llmAdvice` |
| llm-add-ways.mjs | 849 | J+D, Rust | `filePicker` |
| llama-builds.mjs | 906 | Rust, J+D | un faux GitHub |
| model-table.mjs | 228 | J+D | |
| generation-service.mjs | 992 | J+F, Rust | `filePicker` |

## Moteurs (étape 4, `scenarios/moteurs.mjs`)

| Essai | Lignes | Sorte | Remarque |
|---|---|---|---|
| smoke.mjs | 348 | J+F | ✓ en partie : le démarrage, l'arrêt et l'état du modèle (`scenarios/moteurs.mjs`) ; le chat et ses outils : étape 6 |
| memory-free.mjs | 135 | J+F, Rust | ✓ `scenarios/moteurs.mjs`, `axolithe-server/tests/moteurs.rs` (la réponse en cours) |
| dictation.mjs | 539 | J+F, Rust | ✓ `scenarios/moteurs.mjs` (sans modèle), `axolithe-server/tests/moteurs.rs` (avec son faux moteur), `dictee.rs` ; pas repris : rust/PORTAGE.md |
| ux.mjs | 526 | J+F | le compte du contexte : `scenarios/agent.mjs` (étape 6) ; le reste est la page |

## Création (étape 5, `scenarios/creation.mjs`)

| Essai | Lignes | Sorte | Remarque |
|---|---|---|---|
| generation-auto.mjs | 40 | J | |
| generation-analysis.mjs | 119 | J | |
| native-generation-integration.mjs | 954 | J+F | en partie : `axolithe-create/tests/creation.rs` (de la proposition à la prise rangée, contre un moteur factice qui écrit une vraie image) et la grille `rust/outils/comparer-creation.mjs` (100 cas) ; le juge ne peut pas aller jusqu’à l’image : ses workflows livrés n’ont pas de fichiers de modèle, il compare la demande et ce qu’il faut télécharger (`scenarios/creation.mjs`) |
| watermark.mjs | 391 | J+F | |
| output-tools.mjs | 427 | J+F | |
| studio.mjs | 15633 | J+F, J+D | le plus gros de tous ; à découper par partie du Studio |
| studio-cloud.mjs | 476 | J+D | ✓ en Rust (`axolithe-create/tests/distant_creations.rs`) ; par `/api/studio` : avec la route du Studio |
| cloud-creations.mjs | 428 | J+D | ✓ `scenarios/cloud.mjs` (les routes `/api/cloud`), en Rust contre de faux services (`distant_*.rs`) ; par `/api/tools/action` : avec la conduite des créations |
| cloud-finitions.mjs | 423 | J+D | ✓ en Rust (`distant_coupures.rs`, `distant_creations.rs`), rust/PORTAGE.md |
| cloud-review.mjs | 420 | J+D | ✓ en Rust (`distant_*.rs`, `axolithe-net/tests/service.rs`), rust/PORTAGE.md |
| cloud-review-2.mjs | 465 | J+D | ✓ en Rust (`distant_*.rs`, `axolithe-net/tests/service.rs`), rust/PORTAGE.md |

## Agent (étape 6, `scenarios/agent.mjs`)

| Essai | Lignes | Sorte | Remarque |
|---|---|---|---|
| model-wording.mjs | 1076 | J+F | le texte envoyé au modèle, comparé au caractère près par le faux llama-server |
| conversation-title.mjs | 369 | J+F | `localTitles` : la carte supposée |
| remarks-tool.mjs | 152 | J+F | |
| montages-arrange-route.mjs | 169 | J+F | |
| remote-chat.mjs | 1216 | J+D | ✓ en Rust (`axolithe-distants/src/essais/`), routes : `axolithe-server/tests/distants.rs` et `scenarios/agent.mjs` ; les tours du chat : avec la boucle |
| remote-review.mjs | 414 | J+D | ✓ en Rust (`axolithe-distants/src/essais/`) ; M4 (images dites en mots) : avec la boucle |
| remote-second-review.mjs | 1346 | J+D | ✓ en Rust pour le serveur (`axolithe-distants/src/essais/`) ; ceux de la page restent des essais de la page ; « Enrichir » : avec la boucle |
| claude.mjs | 463 | J+D | ✓ en Rust (`axolithe-distants/src/essais/claude.rs`, `corps.rs`) ; la bibliothèque n'existe plus (PORTAGE.md) |
| openrouter.mjs | 481 | J+D | ✓ en Rust (`axolithe-distants/src/essais/connexions.rs`), routes : `scenarios/agent.mjs` |

## Médias (étape 7, `scenarios/medias.mjs`)

| Essai | Lignes | Sorte | Remarque |
|---|---|---|---|
| thumbnails.mjs | 462 | J+R | |
| take-film.mjs | 394 | J+F | converti en essais Rust (axolithe-media `film`, `film::gardes`, avec le FFmpeg du système)  ; routes `/media/films`, `/media/strips`, `/media/waves` : axolithe-server `tests/medias.rs` |
| montage-sounds.mjs | 418 | J+F | converti en essais Rust (axolithe-media `sons`, axolithe-server `tests/medias.rs`, FFmpeg du système) |
| reel-export.mjs | 952 | J+F | converti en essais Rust (axolithe-media `bobine::travaux`, une fausse écriture) ; la route `autoexport` reste à brancher (voir PORTAGE.md) |

## Serveur, fenêtre, mises à jour (`scenarios/systeme.mjs`, `scenarios/installation.mjs`)

| Essai | Lignes | Sorte | Remarque |
|---|---|---|---|
| frontend-startup.mjs | 70 | J | une page à part (`--public-dir`) |
| lifecycle.mjs | 326 | 8 | ✓ `axolithe-server/tests/cycle.rs` ; ce qui reste : rust/PORTAGE.md (étape 8) |
| launcher.mjs | 570 | 8 | ✓ `axolithe-app/src/lanceur/essais.rs`, `crates/axolithe/tests/programme.rs` |
| relaunch.mjs | 200 | 8 | ✓ `cycle.rs`, `programme.rs` ; la conversation gardée : étape 9 |
| llama-busy.mjs | 223 | 8 | pas repris (rust/PORTAGE.md, étape 8) ; ses trois autres essais : étape 3 |
| updates.mjs | 286 | 9 | |
| update-route.mjs | 303 | 9 | |
| update-e2e.mjs | 180 | 9 | |

Compte, par la première sorte de chaque ligne : J 8, J+R 18, J+F 23, J+D 12, Rust 4, étape 8 : 4, étape 9 : 3 (72).

# Moodix en Rust : reprendre le travail

Ce document est écrit pour quelqu'un qui n'a pas suivi le chantier : une personne, ou une autre IA. Il dit ce qui est
fait, ce qui reste, comment vérifier, et les pièges déjà rencontrés.

État au 16/12/2026, après les premiers essais réels du propriétaire. La séquence vocale fonctionne chez Léo.

## En deux minutes

Moodix crée des images, des vidéos et des sons sur l'ordinateur, avec un chat qui pilote la création. Son serveur était en
Node.js ; il est réécrit en Rust. **Tout l'ancien serveur est porté**, la fenêtre et le serveur forment un seul programme,
et un installeur à part existe. La page (`public/`, JavaScript) et le moteur d'images (`runner/`, Python) sont gardés.

- **Branche : `moodix-rust`**, sur GitHub depuis le 16/12/2026.
- **`main` n'a pas bougé** : c'est l'ancien Moodix (0.6.947), complet et fonctionnel.
- Le serveur Node, son ancien chat, les lanceurs, la fenêtre et les comparateurs ont été retirés ici. La page,
  le moteur Python, les essais de la page, les faux moteurs et le contrôle d'interface restent.
- Ne pas modifier `main` pour distribuer Rust. Les anciennes installations y cherchent leurs mises à jour.

## Continuer avec une autre IA

- **Le dossier de travail : `F:\Programmation\Moodix`**, la branche `moodix-rust` copiée de GitHub. `F:\Programmation\local-UI`
  garde l'ancien Moodix (`main`), ses données et ses modèles : ne pas y travailler pour la version Rust.
- Le programme installé chez lui est à part, dans `F:\Moodix` (conversations et modèles dedans) : ne jamais y écrire.
- Le guide à lire en premier est `AGENTS.md`, à la racine du dossier (hors git) ; puis ce document.
- Le chemin d'un changement : le code, son essai, `cargo test --workspace`, l'enregistrement (`git commit`), l'envoi
  (`git push`, quand il le dit), puis `node rust/outils/fabriquer.mjs` pour un installeur neuf. Chez lui, il ferme Moodix,
  lance ce nouvel installeur et choisit « Mettre à jour » (« Réparer » si c'est la même version).
- La version avance d'elle-même, un cran par enregistrement (`fabriquer.mjs`, `DEPUIS`) : enregistrer AVANT de fabriquer.
- Après un nouveau clone : `git config core.hooksPath .githooks`, sans quoi les contrôles d'avant enregistrement ne
  tournent pas.
- Revenir en arrière : `git log --oneline` montre les enregistrements, `git revert <numéro>` annule l'un d'eux sans rien
  effacer.

## Ce qui est fait

| Partie | État |
|---|---|
| Serveur : les 191 demandes de l'ancien serveur ont leur réponse en Rust | Fait |
| Données : base SQLite, reprise de l'ancien dossier sans le modifier | Fait, essayé sur une copie des vraies données |
| Modèles, téléchargements, placement en mémoire, llama.cpp | Fait |
| Création d'images, vidéos, sons, objets ; séries ; reprise après une coupure | Fait, essayé sur une RTX 4070 SUPER |
| Chat : la boucle de l'agent est conduite par le serveur, plus par la page | Fait |
| Modèles distants (ChatGPT, Claude, OpenRouter, autres) ; création cloud | Fait, contre de faux services seulement |
| Export des bobines avec FFmpeg, vignettes, ondes, ZIP | Fait |
| Fenêtre (Tauri) et serveur en un seul programme, sans Node | Fait sous Windows |
| Deux cartes graphiques, une par moteur | Fait, essayé avec de fausses cartes seulement |
| Installeur : installer, réparer, désinstaller, mises à jour signées | Fait sous Windows et Linux (sans fenêtre) |
| Installeur aux couleurs de la nouvelle page : un bouton, ce qu'il peut savoir n'est plus demandé, repris après une coupure, Moodix ouvert fermé et rouvert tout seul | Fait, essayé pour de vrai sous Windows |
| Page toujours à la taille de la fenêtre ; ancien parcours d'installation retiré de Moodix | Fait, vérifié sur une installation neuve ouverte par l'installeur |
| Chat : un personnage mis dans une vidéo sans son image (Moodix la crée et la fait vérifier) | Fait, contre de faux moteurs |

Avant le retrait de Node, 892 essais Rust sous Windows, 890 sous Linux, et les 441 étapes du contrôle d'interface sur
l'ancien ET le nouveau serveur.

Mesuré (ancien → Rust) : ouverture 1,1 → 0,8 s ; mémoire du serveur 116 → 54 Mo ; vitesse de création identique (c'est la
carte qui travaille).

## Ce qui reste

### Essais privés et distribution

- Une balise `v0.7.N` fabrique l'installeur chez GitHub, l'essaie et publie la version (`rust/outils/CLES.md`).
- Qui a l'ancien Moodix : `node rust/outils/essai-ancien-moodix.mjs` joue ce qui lui arrive. Sans git, il ne voit rien et
  garde le sien ; après `git pull`, `Lancer-Windows.cmd` et `lancer-linux.sh`, à la racine, lui disent où aller. Ne jamais
  redonner à `package.json` le nom `atelier-local` avec une version : l'ancien s'y mettrait à jour, et casserait.
- Les testeurs reçoivent l'installeur Windows et choisissent « Mettre à jour ». Aucun envoi sur GitHub sans demande.
- Avant les mises à jour automatiques, le propriétaire crée la clé (`node rust/outils/publier.mjs cle`,
  `rust/outils/CLES.md`). Les premières copies devront recevoir une fois par installeur la version qui la connaît.
- La signature du programme et les fenêtres Linux et macOS sont reportées. Revoir `DISTRIBUTION.md` dans deux semaines.
- Deux vraies cartes graphiques à essayer vendredi. Les services de création payants attendront la fin des essais.
- Restent aussi à essayer une carte AMD ou Intel et le fonctionnement sur un vrai Mac.

### Petits défauts connus
- Sous Linux, l'installeur a lui-même besoin de WebKitGTK pour s'ouvrir : l'écran « Il manque WebKitGTK » ne peut presque
  jamais se voir. Le lancer dans un terminal (`--sans-fenetre`) marche sans. À faire : dire la commande dans le terminal
  quand la fenêtre ne s'ouvre pas.
- `Boucle::fermer` n'est jamais appelé (sans doute du code mort). Un tour arrêté depuis un autre onglet dit « La connexion a
  été interrompue. » au lieu de « arrêté ».
- `lit_une_consigne` laisse peut-être une proposition cloud sans suite jusqu'à son expiration : soupçon, pas vérifié.
- Remplacer un personnage (SCAIL-2) demande le fichier `clip_tokenizer` : absent du dossier de modèles du propriétaire.
- Sans modèle de chat choisi, la boîte dit seulement « Aucun LLM » ; l'explication n'arrive qu'au premier envoi.
- Le catalogue des modèles de chat à télécharger est vide (`rust/crates/moodix-models/donnees/llm-advice.json`). Piste : les
  Gemma 4 QAT publiés par Google (Apache 2.0). Les mesurer d'abord avec `rust/juge/banc/` (23 demandes ; Qwen3.5 9B : 58 à 59
  bonnes réponses sur 69).
- Le Studio dit « Krea 2 n'est pas sur cet ordinateur. » quand seul le moteur Python manque. Cause pas trouvée.
- Quatre étapes du contrôle d'interface ont échoué une fois puis passé (`rust/juge/INTERFACE.md`).
- `rust/juge/coupures.mjs` plante si le dossier de modèles n'a pas les fichiers du workflow.
- `moodix-agent` a deux façons d'écrire une expression régulière (`crate::motif!`, `passages::texte::motif!`).
- L'onde d'un son n'a pas été comparée à l'ancienne sur un vrai fichier.

### Comportements de l'ancien Moodix recopiés tels quels, à garder ou à changer
- « Générer » sur une carte qui propose de télécharger un autre modèle fait la vidéo avec le modèle d'avant.
- Revenir à LTX 2.5 après MiniMax H3 perd la taille tapée et garde le format.
- Une suite non demandée devenue une nouvelle vidéo perd la graine donnée par le modèle.
- OpenRouter connecté n'affiche que « Connecté » : l'adresse du compte n'est pas connue.

### Idée à plus gros gain
- Moodix pourrait choisir lui-même les outils à montrer au petit modèle local avant de l'appeler : environ 8 700 → 3 100 jetons.
  À mesurer avec le banc, jamais à l'œil.

### Hors de ce chantier
- Créer des images sur Mac ou sur une carte AMD : il faudrait porter `runner/` (PyTorch, noyaux CUDA).

## Où trouver quoi

| Fichier | Ce qu'il dit |
|---|---|
| `rust/ARCHITECTURE.md` | Toutes les décisions techniques. **À lire en premier.** |
| `rust/PORTAGE.md` | Où est passé chaque ancien fichier, et ce qui a été laissé exprès |
| `rust/juge/CREATION.md`, `ESSAIS.md`, `INTERFACE.md` | Ce que chaque ancien essai est devenu |
| `rust/outils/CLES.md` | La clé des mises à jour, et comment publier une version |
| `claude_design/` (hors git, dans `F:\Programmation\local-UI`) | Plans, maquettes, mesures. La maquette de l'installeur : `moodix-installeur/` |

Les crates, de bas en haut : `moodix-core` (erreurs, textes, file de travail, événements), `moodix-store` (base, reprise),
`moodix-net` (téléchargements), `moodix-machine` (cartes, processus), `moodix-models`, `moodix-engines` (llama.cpp, Python,
dictée, voix), `moodix-media` (FFmpeg), `moodix-agent` (textes et outils lus par le modèle, fonctions pures),
`moodix-distants` (ChatGPT, Claude, OpenRouter), `moodix-create` (création, cloud), `moodix-boucle` (le tour de conversation),
`moodix-server` (routes), `moodix-app` (fenêtre), `moodix-setup` (installeur), `moodix` (le programme).

## Travailler dessus

Il faut Rust (1.92 ou plus) et les outils C++ de Visual Studio sous Windows. Node 22 sert aux essais et à la fabrication de l'installeur.

```
cd rust
cargo run -p moodix -- serve --port 8797 --data-dir F:\essai --public-dir ..\public   # le serveur seul
cargo run -p moodix                                                                   # avec sa fenêtre
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo deny check                                                                      # licences et failles
```

- Fabriquer l'installeur : `node rust/outils/fabriquer.mjs`, résultat dans `rust/target/paquet/` (avec
  `CARGO_TARGET_DIR`, dans son `paquet/`). Le dernier fabriqué est gardé
  hors git dans `claude_design/reecriture-rust/essai/`. Son dessin est dans `rust/crates/moodix-setup/interface/`, à part de
  la logique ; il reprend tels quels les valeurs, les polices et les composants de `public/` (servis par
  `src/fenetre/page.rs` : une pièce de plus y est à ajouter, un essai le rappelle).
- Essayer l'installeur sans rien écrire chez soi : option `--racine-essai <dossier>`. Sans le montrer, avec ses images :
  `node rust/outils/essai-installeur.mjs etats --programme <installer-moodix.exe> --captures <dossier>` (compilation de
  mise au point) ; `parcours` installe, coupe, répare, met à jour et désinstalle pour de vrai.
- À la racine, `node --test tests/*.mjs` pour la page et `MOODIX_CHECK_NO_GPU=1 node scripts/check-ui.mjs`
  pour le navigateur invisible. Le contrôle compile le serveur Rust de développement et isole les données.
- Coupures du chat avec des moteurs fictifs, après compilation de `moodix` et de `moodix-juge-relais` en mode
  de développement, depuis la racine avec `node rust/juge/coupures.mjs`.

- Linux : `sh rust/outils/linux.sh` (Docker). Cela prend 5 à 10 Gio sur le disque de Docker pendant l'essai.
- Dans les essais, jamais le vrai coffre de clés : `MOODIX_COFFRE=memoire`.
- Un essai asynchrone prend son dossier avec `moodix_essais::dossier()`, pas `tempfile::tempdir()` : ce qui tourne encore
  à la fin tient la base, et Windows garderait le dossier sans rien dire. Dans un banc sans tâches, le `TempDir` se range
  en dernier champ, après la base. Un dossier resté s'écrit à l'écran (« dossier d'essai resté »).
- Un modèle de chat trop gros pour la carte s'ouvre (`moodix-engines/src/llama/`) : ceux que Moodix compte sont placés
  d'après leurs tenseurs, les autres laissés à `--fit` avec la marge de Moodix ; à un manque de mémoire, un cran plus
  bas, deux fois au plus (des couches choisies à la main sont suivies telles quelles). Ce qu'un moteur sait faire lui
  est demandé (`sonde.rs` : `--help`, `llama-fit-params`), jamais déduit de sa version. La dictée et la voix
  (`Lancement::chat` faux) comptent au contraire sur le refus de la carte. Les experts d'un modèle laissés au processeur
  sont copiés dans une mémoire vive réservée (`--load-mode none`) quand elle les tient avec 4 Go de plus et que le moteur
  sait le faire ; sinon ils sont lus dans le fichier, comme avant. Avec cette mémoire réservée, la carte garde aussi les
  plus demandés (`--moe-cache-mib`, `moe/cache.rs`), à une ou plusieurs cartes ; jamais sans elle à plusieurs : la
  vitesse serait divisée par deux. Le contexte est gardé en 16 bits, ou en 8 quand la carte tient ainsi au moins une
  couche d'experts de plus ; jamais en 4. Il n'est réduit qu'en dernier, et c'est dit (`moteur-contexte-reduit`).
- Un modèle de chat est toujours ouvert depuis son fichier, jamais depuis une copie. Refusé pendant sa lecture, il est
  relancé une fois avec les valeurs de son en-tête qui gênent remplacées au lancement (`gguf/mtp.rs`, `--override-kv`).
  Ce qu'est un GGUF (modèle, projecteur, pièce d'un autre, classement) se lit dans son en-tête (`gguf/nature.rs`), pas
  dans son nom ; le projecteur d'un modèle est celui qui a sa largeur. Les copies d'avant (`model-cache`) ne sont
  effacées que sur un clic (`copies.rs`).
- Sous Windows, une carte NVIDIA qui déborde n'échoue pas : elle ralentit sans rien dire. Une fois le modèle prêt, sa carte
  est relue ; presque pleine, c'est dit, et ce réglage lui laisse une marge de plus au lancement suivant (deux au plus,
  rendue quand la place revient). Ce que chaque réglage a montré (débordement, vitesses, mots devinés) est dans
  `moteur-constats.json` (`llama/constats.rs`) ; le journal du moteur est aussi sur le disque (`journaux/moteur.log`).
- La mémoire d'un modèle est comptée par son moteur (`llama-fit-params --fit-print on`, `besoin.rs`), quelle que soit son
  architecture ; nos formules (`moe.rs`) ne servent que s'il se tait. Aucun modèle n'a plus de placement à lui : une boucle de
  couches se lit dans l'en-tête (`loop.*`). « Entier sur sa carte » vient de ce compte, plus de la ligne « offloaded N/M », que
  les moteurs récents n'écrivent plus. Ce qu'un moteur a déjà dit est retenu (`moteur-reponses.json`, `llama/retenues.rs`).
- Cartes en Automatique : le plus petit groupe qui suffit au modèle (`profils::suffisent`, `moodix-machine/cartes.rs`), une
  carte seule plutôt que deux, celle des créations en dernier. Jusqu'à 15 % des experts hors d'une carte seule, elle reste
  plus rapide que deux (Qwen 4, 22/12 : 122 contre 103 mots par seconde).

## Les pièges déjà payés

- **Les textes envoyés aux modèles se recopient au caractère près.** Une description d'outil « améliorée » a déjà fait baisser
  les bonnes réponses. Mesurer avec le banc, au moins huit tirages par cas.
- **Une demande lâchée par la page va au bout.** Sans la couche prévue pour cela (ARCHITECTURE.md § 3), fermer la page au
  mauvais moment laissait la carte « occupée » pour toujours.
- **Écrire avant d'annoncer.** Un tour qui se disait fini avant d'être écrit pouvait perdre une réponse.
- **Le JSON venu de l'extérieur se lit par `moodix_core::json::lire`** : la moitié d'un emoji coupé faisait refuser tout un
  fichier, et perdre une conversation.
- **Un essai qui échoue une fois sur dix** a montré deux fois un vrai défaut. Le comprendre avant de le dire fragile.
- **Ne jamais juger la vitesse sur deux passages**, surtout pendant une compilation.
- **Une création cloud se note AVANT l'envoi** et n'est jamais renvoyée toute seule : c'est de l'argent.
- Windows refuse parfois un renommage un court instant (antivirus) : les écritures réessaient.
- **Une fenêtre vide, la barre seule dessinée** : au démarrage, la surface où WebView2 dessine reste parfois à un pixel (un
  lancement sur quinze ici, un sur deux chez Léo du 16 au 19/12). La page tourne et n'en sait rien.
  `moodix-app/src/fenetre/affichage.rs` la surveille et la remet ; la remise change elle-même la taille des vues et
  pourrait se redéclencher (jusqu'à six fois en 9 s chez lui) : le journal détaille maintenant les dix premières
  (places de la vue et de sa surface, dernières mises en place), à lire avant d'y toucher.
  Pour essayer la fenêtre sans gêner l'utilisateur : compiler avec `--features pilotage`, `MOODIX_FENETRE_VOILEE=1` (l'installeur : compilation de mise au point, `MOODIX_INSTALLEUR_VOILE=1`), et
  lancer sans console (`CreateNoWindow`), sinon un terminal s'ouvre devant lui.
- **Un réglage incomplet ne s'écrit jamais** : l'installeur gardait le moteur seul, et le modèle local devenait inutilisable.

## Les règles du propriétaire

- Il parle français ; l'interface dit « vous », avec peu de texte. Tout tient dans la fenêtre, rien ne saute.
- Indisponible = grisé avec sa raison, jamais caché. Maquette avant toute nouvelle interface.
- Un choix de l'utilisateur (modèle, LoRA, taille, graine) n'est jamais changé en silence. Jamais de fondu à l'export.
- Un changement retire ce qu'il remplace, dans le même commit. Aucune bibliothèque GPL dans le programme.
- Vérifier la licence de tout ce qu'on ajoute (`THIRD_PARTY_NOTICES.md`). À savoir : MiniMax H3,
  LTX 2.5 et Krea 2 ont des limites commerciales.

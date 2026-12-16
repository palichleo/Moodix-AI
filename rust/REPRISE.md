# Moodix en Rust : reprendre le travail

Ce document est écrit pour quelqu'un qui n'a pas suivi le chantier : une personne, ou une autre IA. Il dit ce qui est
fait, ce qui reste, comment vérifier, et les pièges déjà rencontrés.

État au 16/12/2026, après les premiers essais réels du propriétaire. Aucun travail n'est resté en cours.

## En deux minutes

Moodix crée des images, des vidéos et des sons sur l'ordinateur, avec un chat qui pilote la création. Son serveur était en
Node.js ; il est réécrit en Rust. **Tout l'ancien serveur est porté**, la fenêtre et le serveur forment un seul programme,
et un installeur à part existe. La page (`public/`, JavaScript) et le moteur d'images (`runner/`, Python) sont gardés.

- **Branche : `moodix-rust`**, sur GitHub depuis le 16/12/2026.
- **`main` n'a pas bougé** : c'est l'ancien Moodix (0.6.947), complet et fonctionnel.
- L'ancien code Node est encore dans la branche, à côté du nouveau. Il sert de référence et part en dernier.
- `moodix-rust` contient tout `main` : la passer sur `main` un jour sera une simple avance, sans conflit. **Pas avant que le
  propriétaire le décide** : `main` est ce que les anciens Moodix installés téléchargent comme mise à jour.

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
| Nouvel installeur selon la maquette (un seul parcours, modèle de chat choisi pendant l'installation) | Fait, essayé pour de vrai sous Windows |
| Page toujours à la taille de la fenêtre ; ancien parcours d'installation retiré de Moodix | Fait, vérifié sur une installation neuve ouverte par l'installeur |
| Chat : un personnage mis dans une vidéo sans son image (Moodix la crée et la fait vérifier) | Fait, contre de faux moteurs |

Vérifié à la fin : 892 essais Rust sous Windows, 890 sous Linux, et les 441 étapes du contrôle d'interface sur
l'ancien ET le nouveau serveur.

Mesuré (ancien → Rust) : ouverture 1,1 → 0,8 s ; mémoire du serveur 116 → 54 Mo ; vitesse de création identique (c'est la
carte qui travaille).

## Ce qui reste

### Avant de donner Moodix à d'autres
1. **Le propriétaire crée la clé des mises à jour** (`rust/outils/CLES.md`). Elle ne doit jamais entrer dans git. Sans elle,
   Moodix refuse toute mise à jour : c'est voulu.
2. **Retirer l'ancien code Node**, une fois la nouvelle version adoptée : `server.mjs`, `lib/`, `scripts/`, `desktop/`, les
   essais Node de `tests/`, l'ancien chemin de la page (`sendMessage` dans `public/app.js`, isolé du nouveau par
   `tours: true` dans `/api/bootstrap`). À faire d'un coup. Attention : `rust/juge/` et `rust/outils/comparer-*.mjs` comparent
   à cet ancien code et partent avec lui ; `scripts/check-ui.mjs` (le contrôle d'interface) est à GARDER.
3. **Signature du programme** : sans elle, Windows avertit et Mac bloque l'ouverture. Il faut un certificat payant.
4. `DISTRIBUTION.md` (à la racine du dossier de travail) décrit l'ancien Moodix : à réécrire.

### Jamais essayé

- La fenêtre sous Linux et Mac depuis la surveillance de l'affichage (16/12) : compilée et essayée sous Windows seulement.
- Un vrai Mac (le code est écrit ; la fenêtre n'a même jamais été compilée pour Mac).
- La fenêtre ouverte sous Linux ; une carte AMD ou Intel ; deux vraies cartes.
- La voix (son modèle ZONOS3 n'était pas installé) ; un vrai service distant payant.

### Petits défauts connus
- Sous Linux, l'installeur a lui-même besoin de WebKitGTK pour s'ouvrir : l'écran « Il manque WebKitGTK » ne peut presque
  jamais se voir. Le lancer dans un terminal (`--sans-fenetre`) marche sans. À faire : dire la commande dans le terminal
  quand la fenêtre ne s'ouvre pas.
- `Boucle::fermer` n'est jamais appelé (sans doute du code mort). Un tour arrêté depuis un autre onglet dit « La connexion a
  été interrompue. » au lieu de « arrêté ».
- `lit_une_consigne` laisse peut-être une proposition cloud sans suite jusqu'à son expiration : soupçon, pas vérifié.
- Remplacer un personnage (SCAIL-2) demande le fichier `clip_tokenizer` : absent du dossier de modèles du propriétaire.
- L'ancienne suite `npm test` a 8 échecs (`check-ui-passed`, `work-miniature`, `launcher`…) : elle part avec Node.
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

Il faut Rust (1.92 ou plus) et les outils C++ de Visual Studio sous Windows. Node 22 ne sert qu'aux contrôles.

```
cd rust
cargo run -p moodix -- serve --port 8797 --data-dir F:\essai --public-dir ..\public   # le serveur seul
cargo run -p moodix                                                                   # avec sa fenêtre
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cargo deny check                                                                      # licences et failles
```

- Fabriquer l'installeur : `node rust/outils/fabriquer.mjs`, résultat dans `rust/target/paquet/`. Le dernier fabriqué est gardé
  hors git dans `claude_design/reecriture-rust/essai/`. Son dessin est dans `rust/crates/moodix-setup/interface/`, à part de
  la logique (`pont-essai.js` affiche chaque écran sans rien installer).
- Essayer l'installeur sans rien écrire chez soi : option `--racine-essai <dossier>`.
- Contrôle d'interface sur le serveur Rust : `MOODIX_CHECK_SERVEUR=<programme moodix> MOODIX_CHECK_NO_GPU=1 node scripts/check-ui.mjs`
  (compilation de mise au point obligatoire).
- Juges : `MOODIX_JUGE_MODELES=<dossier de modèles> node rust/juge/boucle.mjs`, `coupures.mjs`, `juge.mjs`.
- Linux : `sh rust/outils/linux.sh` (Docker). Cela prend 5 à 10 Gio sur le disque de Docker pendant l'essai.
- Dans les essais, jamais le vrai coffre de clés : `MOODIX_COFFRE=memoire`.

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
  lancement sur quinze). La page tourne et n'en sait rien. `moodix-app/src/fenetre/affichage.rs` la surveille et la remet.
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

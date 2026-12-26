# Moodix

Une application Windows qui crée des images, des vidéos, des sons, des objets 3D et des films sur votre ordinateur, avec un modèle de chat qui conduit et un agent qui travaille sur vos fichiers.

## Ce que Moodix fait

**Le Chat crée.** Vous demandez en français. L'assistant, Moodix AI, propose la création avec son modèle, son format, sa taille et sa durée. Vous pouvez les changer avant de lancer. Une création refusée ou ratée garde ses réglages.

**Le Studio, pour créer à la main.** Vidéo, image, son ou objet 3D. Vous écrivez le prompt, donnez les images de départ, réglez le modèle. Les créations attendent leur tour dans une file. Une prise peut être modifiée, animée, agrandie, et une vidéo rendue plus fluide.

**Un film, plan par plan.** Un film demandé au Chat s'écrit dans une bobine. Chaque plan a son texte, sa durée et ses réglages. Un plan raté se refait seul. La bobine se lit et s'exporte en un film.

**La caméra.** On la pousse sur un plateau, à la souris ou aux flèches. Cela règle le mouvement d'une vidéo ou l'angle d'une image. Il faut un modèle qui le permet.

**Les Archives.** Toutes vos prises, avec des filtres et une recherche par prompt, numéro, modèle, conversation ou bobine.

**Un agent sur vos fichiers.** Moodix AI peut lire, chercher, écrire et modifier des fichiers, lancer des commandes, chercher sur le web et confier une partie du travail à des sous-agents, pendant que vous continuez à lui parler. Il lit aussi Word, Excel, PowerPoint et PDF, un document ou tout un dossier. Dans le dossier d'un projet, il suit son fichier `AGENTS.md`, ou `CLAUDE.md`. Chaque étape se relit : ce qui a été demandé et ce qui a été reçu. Un clic remet vos fichiers comme avant sa réponse.

**Des maquettes.** Demandez une page ou un écran : Moodix AI l'écrit en HTML et la montre dans la conversation. Un clic l'ouvre en grand, vivante. Chaque version est gardée.

**La mémoire.** Moodix AI retient seul ce que vous dites de durable, et retrouve vos anciennes conversations. Dans les Paramètres, vous voyez ce qu'il a retenu, vous le corrigez, l'oubliez, ou coupez le tout.

**La dictée.** Parlez au lieu d'écrire. Le modèle, 2,6 Go, se télécharge d'un clic, et le son reste sur votre ordinateur. Moodix la place seul : sur une carte graphique qui a de la place, où vos mots s'affichent pendant que vous parlez, sinon sur le processeur.

## Installer

1. Téléchargez `Installer-Moodix-<version>-windows-x86_64.exe` sur la [page de la dernière version](../../releases/latest). Il pèse environ 50 Mo.
2. Lancez-le. Il propose un dossier, installe, et télécharge les moteurs utiles à votre ordinateur (plusieurs Go avec une carte NVIDIA). Coupé, il reprend où il en était.
3. Windows peut afficher « Windows a protégé votre ordinateur », car le programme n'est pas signé par un certificat Windows. Cliquez sur « Informations complémentaires », puis « Exécuter quand même ».

Pour vérifier le fichier avant de le lancer, dans PowerShell :

```powershell
Get-FileHash .\Installer-Moodix-<version>-windows-x86_64.exe -Algorithm SHA256
```

Comparez le résultat (sans tenir compte des majuscules) avec l'empreinte donnée sur la page de la version, sous « Vérifier le fichier ».

### La machine qu'il faut

- **Windows 64 bits.** La fenêtre utilise WebView2, le composant de Microsoft Edge.
- **Images, vidéos, sons et objets 3D : une carte NVIDIA**, RTX 20 ou plus récente, avec un pilote à jour. La création est essayée sur une RTX 4070 SUPER (12 Go) et une RTX 3090 (24 Go). Aucun minimum de mémoire n'est établi : cela dépend du modèle et de la taille demandée.
- **Sans carte NVIDIA :** le chat tourne sur le processeur. Images, vidéos et sons peuvent se créer en ligne, avec un compte payant.
- **Cartes AMD et Intel :** pas de création sur l'ordinateur. Le chat avec ces cartes n'a pas été essayé.
- **Linux et Mac :** pas d'installeur publié. Sous Linux, la création n'a pas été essayée sur une vraie carte. Sur un vrai Mac, rien n'a été essayé.
- **Place sur le disque :** plusieurs Go pour les bibliothèques de création, puis les modèles, souvent de 5 à 60 Go chacun.

### Mettre à jour

Les mises à jour se font dans l'application : « Mettre à jour », en bas à gauche des Paramètres. Une barre montre l'avancée. Moodix attend la fin d'une création, redémarre et revient où vous étiez. Il n'accepte qu'une version signée. Une version qui ne sait pas encore se mettre à jour seule le dit sur sa page : la suivante s'installe avec son installeur, par-dessus, sans rien perdre.

## Les modèles

Aucun modèle n'est fourni. À l'installation, Moodix propose un modèle de chat adapté à votre carte. Pour un modèle de création que Moodix connaît, il propose de télécharger les fichiers manquants chez leur éditeur. Rien ne part sans votre clic, et une licence qui pose des conditions est montrée avant.

| Sorte | Modèles pris en charge |
| --- | --- |
| Images | Krea 2, MOSS Image, Qwen-Image-Edit |
| Vidéos | LTX 2.5, MiniMax H3, pi H3, Wan 2.2, Wan 2.2 Caméra, Wan 2.1 SCAIL-2 (remplacer un personnage) |
| Sons | ACE-Step 1.5 (musique), MOSS-SoundEffect v2 (bruitages) |
| Objets 3D | TRELLIS, TRELLIS.2 |
| Agrandir, fluidifier | SeedVR2, Real-ESRGAN, RIFE |
| Chat | vos modèles au format GGUF, avec llama.cpp. L'assistant a besoin d'un modèle qui sait appeler des outils. |

Chaque modèle garde sa licence. Certaines limitent l'usage commercial ou les pays. MiniMax H3 n'est pas licencié dans l'Union européenne, au Royaume-Uni, en Corée du Sud ni aux États-Unis. Lisez le [tableau des licences](THIRD_PARTY_NOTICES.md#models).

## Vos données

**Sur l'ordinateur :** les créations, les conversations, les souvenirs et les réglages. Avec un modèle de chat local et des créations locales, vos demandes sont traitées sur place. Le serveur de Moodix n'écoute que sur `127.0.0.1`.

**Ce que Moodix va chercher en ligne :** ses mises à jour, les moteurs et bibliothèques à installer, et les modèles que vous demandez à télécharger.

**Ce qui peut partir, selon vos choix :**

- Un modèle en ligne (ChatGPT, Claude, OpenRouter ou un autre service compatible) reçoit vos messages, les images jointes ou montrées au modèle, une copie réduite de vos créations s'il voit les images, les consignes du projet (`AGENTS.md`), ce que l'agent lit dans vos fichiers, les souvenirs utiles et ce qu'il retrouve dans vos anciennes conversations.
- La création en ligne (OpenRouter, Runware) reçoit la demande. Elle est payante. Elle n'a été essayée que contre de faux services.
- La recherche web de l'agent passe par le service Exa. Une clé Exa est facultative.
- Les pages que l'agent lit et les commandes qu'il lance peuvent aussi accéder au réseau.

Les clés et les comptes sont gardés dans le coffre du système.

**Ce qui demande votre accord.** Vous choisissez un niveau pour chaque fournisseur de chat :

- « Toujours demander » : seule la lecture dans le dossier du projet est libre. C'est le réglage de départ d'un modèle en ligne.
- « Dans le Workspace » : lire est libre, écrire l'est dans le dossier du projet, une commande qui modifie demande. C'est le réglage de départ d'un modèle local.
- « Tout autoriser » : l'agent ne demande plus rien. À choisir en connaissance de cause.

Pour les créations locales, rien ne part sans votre clic (« Créer », « Autoriser »), sauf si vous choisissez « Tout autoriser ». Une création en ligne demande toujours, avec son prix.

## Venir de l'ancienne version

L'ancienne version, écrite en Node, ne passe pas toute seule à celle-ci. Lancez l'installeur. Il cherche l'ancien dossier par le raccourci « Moodix » et montre ce qu'il contient. S'il ne le trouve pas : « Modifier », puis « Localiser » à la ligne « Ancien Moodix ».

Un dossier mis à jour par `git pull` n'a plus l'ancien programme. Vos conversations, créations et modèles y sont toujours : l'installeur les reprend. Pour garder l'ancien, dans ce dossier : `git fetch --tags`, puis `git checkout v0.6.947`.

Il reprend les conversations, les prises, les références, les bobines, les réglages, les corbeilles et les clés. L'ancien dossier n'est pas modifié. Les créations et les pièces jointes sont copiées : prévoyez la place. Vos modèles peuvent rester dans l'ancien dossier.

## Compiler soi-même

Il faut Rust stable (1.89 au moins), Node.js 22 et les outils de compilation C++ de Visual Studio. Depuis la racine du dépôt :

```sh
cargo run --manifest-path rust/Cargo.toml -p moodix
cargo test --manifest-path rust/Cargo.toml --workspace
node --test tests/*.mjs
node rust/outils/fabriquer.mjs
```

La dernière commande fabrique l'installeur dans `rust/target/paquet/`. Les choix techniques sont dans [rust/ARCHITECTURE.md](rust/ARCHITECTURE.md).

## Licence et crédits

Moodix est publié sous [PolyForm Noncommercial 1.0.0](LICENSE) : usage, modification et partage libres pour tout usage non commercial. Un usage commercial demande une autorisation. Ce n'est pas une licence « open source » au sens de l'OSI.

Les moteurs, bibliothèques, polices et modèles gardent leurs licences : voir [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Le chat local utilise [llama.cpp](https://github.com/ggml-org/llama.cpp).

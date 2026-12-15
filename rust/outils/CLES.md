# La clé qui signe les mises à jour, et comment publier

Chaque Moodix installé ne prend une mise à jour que si son manifeste (`canal.json`) est signé par une clé dont il
connaît la partie publique (`rust/crates/moodix-setup/cle-publique.txt`, compilée dans le programme). La partie
privée signe ; elle ne doit jamais entrer dans git, ni dans GitHub, ni dans un message.

**Si la clé privée est perdue**, les copies installées ne prennent plus aucune mise à jour : il faudra réinstaller
chacune à la main. **Si elle est volée**, quelqu'un peut faire installer n'importe quoi. D'où les deux copies, hors
de cet ordinateur pour l'une, et rien d'autre.

## Créer la clé (une fois)

1. Compiler l'outil : `cd rust && cargo build -p moodix-setup --bin moodix-publier --release`.
2. Créer la clé, hors du dépôt :
   `rust/target/release/moodix-publier cle --vers "D:\Cles\moodix-signature.cle"`
   L'outil refuse d'écrire sur une clé qui existe. Il affiche la clé publique (64 caractères).
3. Copier ce fichier sur un support à part (une clé USB rangée, un coffre de mots de passe qui garde des fichiers).
4. Ajouter la ligne de la clé publique à `rust/crates/moodix-setup/cle-publique.txt`, puis commiter : les versions
   compilées ensuite la connaissent. Une version compilée avant ne la connaît pas : il faut l'installer avec
   l'installeur d'une version qui la connaît.

## Publier une version

1. Fixer la version dans `rust/Cargo.toml` (`[workspace.package] version`), commiter, poser la balise `v<version>`.
2. Fabriquer sur les trois systèmes : le modèle `rust/outils/installeur-github.yml`, copié dans `.github/workflows/`,
   le fait à chaque balise et joint les paquets et les installeurs au brouillon de la publication `v<version>`. Sans
   lui, sur chaque système : `node rust/outils/fabriquer.mjs --version <version>` (dans `rust/target/paquet/`).
3. Télécharger les paquets (`moodix-<version>-<système>-<processeur>.zip`) et les installeurs dans un dossier, puis
   signer le manifeste du canal, sur l'ordinateur qui garde la clé :

   ```
   moodix-publier canal --version <version> --numero <n> \
     --paquet moodix-<version>-windows-x86_64.zip --paquet moodix-<version>-linux-x86_64.zip \
     --paquet moodix-<version>-macos-aarch64.zip \
     --installeur Installer-Moodix-<version>-windows-x86_64.exe \
     --adresse https://github.com/palichleo/Moodix-AI/releases/download/v<version> \
     --cle "D:\Cles\moodix-signature.cle" --vers canal
   ```

   `--numero` augmente à chaque publication (1, 2, 3…) : une copie refuse un manifeste plus ancien que le dernier
   qu'elle a vu, même bien signé. Ne jamais le réutiliser ni le faire baisser.
4. Vérifier : `moodix-publier verifier canal/canal.json` (avec les clés compilées dans l'outil).
5. Publier la version (le brouillon `v<version>`), puis remplacer le manifeste du canal, que les copies lisent à
   `releases/download/canal-stable/canal.json` :
   `gh release upload canal-stable canal/canal.json canal/canal.json.sig --clobber`
   (la publication `canal-stable` se crée une fois : `gh release create canal-stable --title "Canal stable" --notes ""`).

Une copie installée ne revient jamais en arrière : une version égale ou plus ancienne que la sienne n'est pas
proposée, quel que soit le manifeste.

## Changer de clé

Ajouter la nouvelle clé publique à `cle-publique.txt` (sans retirer l'ancienne), publier une version signée par
l'ancienne, attendre que les copies l'aient prise, puis signer avec la nouvelle et retirer l'ancienne ligne.

## Les essais

Aucune vraie clé n'y sert : ils en fabriquent une à la volée. Un programme compilé sans optimisation (jamais
distribué) prend aussi la clé publique de `MOODIX_CLE_PUBLIQUE_ESSAI` ; un programme de publication l'ignore.

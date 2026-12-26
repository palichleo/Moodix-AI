# La clé qui signe les mises à jour, et comment publier

Chaque Axolithe installé ne prend une mise à jour que si son manifeste (`canal.json`) est signé par une clé dont il
connaît la partie publique (`rust/crates/axolithe-setup/cle-publique.txt`, compilée dans le programme). La partie
privée signe ; elle ne doit jamais entrer dans git, ni dans GitHub, ni dans un message.

**Si la clé privée est perdue**, les copies installées ne prennent plus aucune mise à jour : il faudra réinstaller
chacune à la main. **Si elle est volée**, quelqu'un peut faire installer n'importe quoi. D'où les deux copies, hors
de cet ordinateur pour l'une, et rien d'autre.

## Créer la clé (une fois)

```
node rust/outils/publier.mjs cle
```

Elle est écrite dans `axolithe-signature.cle`, dans le dossier `.axolithe` de l'utilisateur (une clé déjà créée sous
l'ancien nom du programme reste où elle est : elle est lue là aussi) ; sa moitié publique s'ajoute toute seule à `rust/crates/axolithe-setup/cle-publique.txt`. Une clé qui existe n'est jamais remplacée. Puis :

1. copier `axolithe-signature.cle` sur une clé USB rangée, ou dans un gestionnaire de mots de passe ;
2. enregistrer `cle-publique.txt` (git commit) : les versions fabriquées ensuite la connaissent. Une copie installée avant ne
   la connaît pas : elle se met à jour une dernière fois avec l'installeur.

## Publier une version (Windows)

1. Envoyer la branche `moodix-rust` : GitHub y joue tous les essais sur sa machine Windows (`essais-windows.yml`). Attendre
   qu'ils passent. Un raté s'y lit dans les annotations, et ne coûte pas un numéro de version.
2. La première fois, ou après un gros changement : la répétition. Chez GitHub, « Actions », « Publier Axolithe pour Windows »,
   « Run workflow » avec la version. Tout se fabrique et s'essaie, rien n'est publié.
3. `node rust/outils/publier.mjs version` dit la version et les deux commandes de la balise. La balise envoyée, GitHub essaie,
   fabrique, installe et ouvre l'installeur fini (`verifier-installeur.mjs`), puis publie la version, avec sa page
   (`notes-de-version.md`) : elle devient la principale. Une étape rate : rien n'est publié.
4. `node rust/outils/publier.mjs signer <version>` : relit les fichiers publiés, signe leur description, l'envoie sur la
   branche `canal`. Les copies installées la lisent à leur prochain lancement. Sans cette commande, aucune ne bouge.
   Puis la branche `main`, la page d'accueil de GitHub, avance jusqu'à la balise `v<version>`, par une avance simple,
   jamais forcée. Déjà là ou plus loin : rien ne change. Si l'avance est impossible, la commande dit pourquoi ; la
   signature reste faite. Avec `--sans-envoi`, rien n'est envoyé.

La branche `canal` ne tient que `stable/canal.json` et sa signature. Son numéro avance d'un à chaque fois : une copie refuse
un manifeste plus ancien que le dernier qu'elle a vu, même bien signé.

Trois systèmes d'un coup : le modèle `rust/outils/installeur-github.yml`, et `axolithe-publier canal` avec un `--paquet` par
système.

Une copie installée ne revient jamais en arrière : une version égale ou plus ancienne que la sienne n'est pas
proposée, quel que soit le manifeste.

## Changer de clé

Ajouter la nouvelle clé publique à `cle-publique.txt` (sans retirer l'ancienne), publier une version signée par
l'ancienne, attendre que les copies l'aient prise, puis signer avec la nouvelle et retirer l'ancienne ligne.

## Les essais

Aucune vraie clé n'y sert : ils en fabriquent une à la volée (toute la chaîne : `node rust/outils/essai-publication.mjs` ;
la branche `main` seule, sur un dépôt fabriqué : `node --test tests/publier.mjs`). Un programme compilé sans optimisation (jamais
distribué) prend aussi la clé publique d'`AXOLITHE_CLE_PUBLIQUE_ESSAI` ; un programme de publication l'ignore.

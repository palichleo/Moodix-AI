# À faire : les retours de Léo du 16/12/2026

Coche et déplace en bas ce qui est fait, dans le même enregistrement que le code. Ses règles d'interface sont dans
`AGENTS.md`. Les points marqués **gros** demandent de lire le code de bout en bout avant de commencer.

## Proposition de Moodix AI dans le Studio

- [x] La case « Image à modifier » disparaît pendant une proposition. Vérifié le 16/12 : avec le MÊME modèle elle reste (essai
      « keeps the cases of the panel »). Elle part quand Moodix AI propose un AUTRE modèle qui ne prend pas d'image. À décider
      avec Léo : la garder grisée.

## Prises


## « Animer » (**gros**)

- [x] Voir la vidéo se créer en direct dans la fenêtre des prises. Fait : une fois créée, la fenêtre passe dessus toute seule.
      Reste : pouvoir s'y rendre PENDANT la création (`public/media-window.mjs`, l'entrée `making` du fil, et l'image en
      cours de `public/live-preview.mjs`).
- [x] Résolution trop basse : pouvoir la choisir avant. Faire une maquette d'abord.

## Archives


## Champs de texte


## Fait

- [x] « ‹ Chat » dans la ligne du résumé : à retirer, l'onglet Chat suffit (`public/studio-explain.mjs`).
- [x] « Proposition · Une image en 1:1 avec Krea 2 » mange le haut de l'image : à mettre en plein milieu du média à créer.
- [x] Le numéro d'une prise d'image n'a pas d'icône, alors que vidéo, son, 3D, personnage et lieu en ont une. Lui en donner
      une, et entourer icône et numéro d'un petit fond sombre, dans le style de Moodix.
- [x] « Tous les projets » après une conversation : « Cannot read properties of null (reading 'has') », et plus rien à voir.
- [x] Une bobine vide est moins haute que les autres médias (vérifier aussi une bobine pleine).
- [x] Dans un projet ou une conversation, l'en-tête dit seulement « 7 prises » avec sa case, comme dans « Tous les projets ».
- [x] Le contour d'un champ actif est trop gros (recherche des Archives). Partout : le contour discret du prompt du Studio, et
      un fond un peu plus clair au survol.

À regarder avec Léo : la hauteur d'une bobine (un filet la délimite maintenant) et le fond du numéro, aussi dans la fenêtre
d'une prise, qui n'a pas encore le sien.
- [x] Petite fenêtre du chat : la carte d'une prise en cours est énorme et son bouton coupé. La montrer comme une prise du
      Studio.
- [x] Une vidéo qu'on vient d'animer, ouverte en grand, a un fond noir au lieu du fond aux couleurs du média.
- [x] Cliquable tout de suite, sans attendre que le modèle de chat revienne : la demande attend dans la file. Garder le refus
      quand le modèle ne voit pas les images.
- [x] Depuis le Studio : passer dans Vidéo, l'image en départ et le prompt trouvé par le modèle, sans confirmation.

Tout est écrit au 16/12, et vérifié par les essais et le contrôle d'interface. À confirmer par Léo avec une VRAIE création :
« Animer » (la file d'attente, la résolution choisie, la vidéo en direct dans la fenêtre des prises, depuis le Studio aussi).

## La règle d'une proposition (Léo, 16/12)

Moodix AI **pré-remplit** le Studio, rien d'autre : rien n'est grisé, retiré ni bloqué, l'utilisateur change ce qu'il veut, et
« Créer » fait ce qui est à l'écran. Dans `public/studio.mjs` : ce que la proposition sait prendre part avec elle (`edits`) ; tout
autre changement (modèle, image, caméra, nombre de versions, `asShown`) la lâche et fait une création à la main
(`makeAsShown`), écrite dans la conversation telle qu'elle est faite. Le modèle lit la prise faite, jamais sa proposition.

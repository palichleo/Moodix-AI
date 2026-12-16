# À faire : les retours de Léo du 16/12/2026

Coche et déplace en bas ce qui est fait, dans le même enregistrement que le code. Ses règles d'interface sont dans
`AGENTS.md`. Les points marqués **gros** demandent de lire le code de bout en bout avant de commencer.

## Proposition de Moodix AI dans le Studio

- [ ] **Rien ne bouge** quand une proposition arrive : seuls « Créer » et « Valider » changent (déjà fait). Le panneau garde
      ses cases et sa taille. Vu : la case « Image à modifier » disparaît pendant une proposition (`public/studio.mjs`,
      chercher `answering()` dans `inputs`, `shapeBlock` et l'ajout de pièces).

## Prises

- [ ] Petite fenêtre du chat : la carte d'une prise en cours est énorme et son bouton coupé. La montrer comme une prise du
      Studio.
- [ ] Une vidéo qu'on vient d'animer, ouverte en grand, a un fond noir au lieu du fond aux couleurs du média.

## « Animer » (**gros**)

- [ ] Cliquable tout de suite, sans attendre que le modèle de chat revienne : la demande attend dans la file. Garder le refus
      quand le modèle ne voit pas les images.
- [ ] Aussitôt cliqué, on est porté sur la vidéo qui se crée, visible en direct dans la fenêtre des prises.
- [ ] Depuis le Studio : passer dans Vidéo, l'image en départ et le prompt trouvé par le modèle, sans confirmation.
- [ ] Résolution trop basse : pouvoir la choisir avant. Faire une maquette d'abord.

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

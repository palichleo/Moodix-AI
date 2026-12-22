#!/usr/bin/env sh
# Ce dossier était celui de l'ancien Moodix ; ses sources ont été mises à jour.
cat <<'FIN'

  Moodix a changé. Le nouveau n'a pas encore d'installeur pour Linux.

  Pour garder l'ancien, qui marche comme avant, dans ce dossier :

    git fetch --tags
    git checkout v0.6.947

  Vos conversations, vos créations et vos modèles n'ont pas bougé.
  Compiler le nouveau soi-même : README.md, « Compiler soi-même ».

FIN

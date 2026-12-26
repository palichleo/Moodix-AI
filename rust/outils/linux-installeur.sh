#!/bin/sh
# L'installeur essayé sous Linux, dans Docker, sans fenêtre : le paquet et l'installeur fabriqués
# (rust/outils/fabriquer.mjs --sans-fenetre), une installation dans un dossier d'essai (le moteur du chat et FFmpeg
# téléchargés pour de vrai, sauf AXOLITHE_SANS_MOTEURS=1), Axolithe ouvert par son lanceur, puis désinstallé par
# l'installeur posé. Depuis Windows (Git Bash), Linux ou Mac : `sh rust/outils/linux-installeur.sh`.
# Comme rust/outils/linux.sh : le dépôt monté en lecture seule, la compilation dans un volume propre à ce dépôt.
set -eu
depot=$(cd "$(dirname "$0")/../.." && pwd)
if (cd "$depot" && pwd -W) >/dev/null 2>&1; then
  dossier=$(cd "$depot" && pwd -W)
  export MSYS_NO_PATHCONV=1
else
  dossier=$depot
fi
empreinte=$(printf '%s' "$dossier" | sha256sum | cut -c1-12)
moteurs=""
if [ "${AXOLITHE_SANS_MOTEURS:-0}" = 1 ]; then moteurs="--sans-moteurs"; fi
docker run --rm \
  -v "$dossier:/depot:ro" \
  -v "axolithe-cible-$empreinte:/cible" \
  -v "axolithe-registre:/usr/local/cargo/registry" \
  -e CARGO_TARGET_DIR=/cible \
  -e CARGO_TERM_COLOR=never \
  -e MOTEURS="$moteurs" \
  -w /depot \
  "${AXOLITHE_LINUX_IMAGE:-rust:1}" \
  sh -c '
    set -e
    apt-get update -qq >/dev/null && apt-get install -y -qq nodejs >/dev/null
    node rust/outils/fabriquer.mjs --travail --sans-fenetre > /tmp/fabrique.json
    installeur=$(ls /cible/paquet/Installer-Axolithe-*-linux-*)
    echo "== installer ($installeur)"
    "$installeur" --sans-fenetre --racine-essai /tmp/essai $MOTEURS
    racine=/tmp/essai/Programmes/Axolithe
    ls -la "$racine" /tmp/essai/Menu
    cat /tmp/essai/Menu/axolithe.desktop
    cat "$racine/actuelle.json"; echo
    echo "== ouvrir (le lanceur)"
    "$racine/axolithe" serve --port 8915 > /tmp/serveur.log 2>&1 &
    sleep 6
    curl -s "http://127.0.0.1:8915/api/bootstrap?brief=1" | head -c 160; echo
    ls /tmp/essai/Donnees
    if [ -d /tmp/essai/Donnees/engines/ffmpeg ]; then
      f=$(ls -d /tmp/essai/Donnees/engines/ffmpeg/*/)
      "$f/ffmpeg" -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=320x240:rate=24 -t 2 -c:v libx264 -pix_fmt yuv420p /tmp/essai.mp4
      "$f/ffprobe" -v error -show_entries format=duration:stream=codec_name -of csv=p=0 /tmp/essai.mp4
    fi
    echo "== désinstaller : refusé tant qu’Axolithe est ouvert"
    "$racine/installer-axolithe" --sans-fenetre --desinstaller || true
    kill %1 2>/dev/null || pkill -f "axolithe serve" || true
    sleep 3
    echo "== désinstaller"
    "$racine/installer-axolithe" --sans-fenetre --desinstaller
    sleep 2
    ls /tmp/essai /tmp/essai/Programmes /tmp/essai/Menu
    echo "données gardées :"; ls /tmp/essai/Donnees
  '

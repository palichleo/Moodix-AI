#!/bin/sh
# Le workspace compilé et essayé sous Linux, dans Docker (image `rust` officielle) : cargo fmt, clippy et les essais,
# comme avant un commit. Depuis Windows (Git Bash), Linux ou Mac : `sh rust/outils/linux.sh`.
# Tout le dépôt est monté (des essais lisent runner/ et public/), en lecture seule ; ce que Linux compile va dans
# un volume Docker propre à ce dépôt (`moodix-cible-<empreinte de son chemin>`) : deux copies de travail ne se
# partagent jamais leur compilation, et rien n'est écrit dans le dépôt. Le cache des bibliothèques est commun.
# MOODIX_LINUX_IMAGE : une autre image (par défaut rust:1, la dernière version stable).
set -eu
depot=$(cd "$(dirname "$0")/../.." && pwd)
# Sous Git Bash, Docker veut le chemin Windows du dossier, sans conversion par MSYS.
if (cd "$depot" && pwd -W) >/dev/null 2>&1; then
  dossier=$(cd "$depot" && pwd -W)
  export MSYS_NO_PATHCONV=1
else
  dossier=$depot
fi
empreinte=$(printf '%s' "$dossier" | sha256sum | cut -c1-12)
image=${MOODIX_LINUX_IMAGE:-rust:1}
docker run --rm \
  -v "$dossier:/depot:ro" \
  -v "moodix-cible-$empreinte:/cible" \
  -v "moodix-registre:/usr/local/cargo/registry" \
  -e CARGO_TARGET_DIR=/cible \
  -e CARGO_TERM_COLOR=never \
  -w /depot/rust \
  "$image" \
  sh -c 'rustup component add clippy rustfmt >/dev/null 2>&1; rustc --version && cargo fmt --all --check && cargo clippy --workspace --all-targets --locked -- -D warnings && cargo test --workspace --locked'

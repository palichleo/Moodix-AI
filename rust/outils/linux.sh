#!/bin/sh
# Le workspace compilé et essayé sous Linux, dans Docker (image `rust` officielle) : cargo fmt, clippy et les essais,
# comme avant un commit. Depuis Windows (Git Bash), Linux ou Mac : `sh rust/outils/linux.sh`.
# Ce que Linux compile reste dans rust/target/linux (ignoré par git), le cache des bibliothèques aussi. Tout le dépôt
# est monté : des essais lisent ce qui est à côté de rust/ (runner/uv.lock, runner/families).
# MOODIX_LINUX_IMAGE : une autre image (par défaut rust:1, la dernière version stable).
set -eu
ici=$(cd "$(dirname "$0")/.." && pwd)
# Sous Git Bash, Docker veut le chemin Windows du dossier, sans conversion par MSYS.
if (cd "$ici" && pwd -W) >/dev/null 2>&1; then
  dossier=$(cd "$ici" && pwd -W)
  depot=$(cd "$ici/.." && pwd -W)
  export MSYS_NO_PATHCONV=1
else
  dossier=$ici
  depot=$(cd "$ici/.." && pwd)
fi
image=${MOODIX_LINUX_IMAGE:-rust:1}
mkdir -p "$ici/target/linux/registre"
docker run --rm \
  -v "$depot:/depot" \
  -v "$dossier/target/linux/registre:/usr/local/cargo/registry" \
  -e CARGO_TARGET_DIR=/depot/rust/target/linux/cible \
  -e CARGO_TERM_COLOR=never \
  -w /depot/rust \
  "$image" \
  sh -c 'rustup component add clippy rustfmt >/dev/null 2>&1; rustc --version && cargo fmt --all --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace'

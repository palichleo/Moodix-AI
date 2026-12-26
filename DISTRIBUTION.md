# Distribution des sources

Ce dépôt contient les sources d'Axolithe. Il exclut les réglages d'un ordinateur, les conversations, les créations, les caches, les modèles et tout programme compilé.

## Licence de l'application

Les sources sont publiées sous **PolyForm Noncommercial 1.0.0** (texte complet dans `LICENSE`). Elles peuvent être téléchargées, utilisées, modifiées et redistribuées pour tout usage non commercial, à condition de transmettre la licence et la ligne `Required Notice:`. Tout usage commercial demande une autorisation séparée. Ce n'est pas une licence « open source » au sens de l'OSI.

Conséquence pour le développement : aucun code sous licence GPL ou AGPL (notamment ComfyUI et une partie de ses nœuds) ne peut être intégré, car ces licences interdisent d'ajouter une restriction non commerciale. Du code MIT, BSD ou Apache-2.0 peut l'être en conservant ses mentions ; il est alors listé dans `THIRD_PARTY_NOTICES.md`.

## Programme Windows

L'installeur et le programme se fabriquent par `node rust/outils/fabriquer.mjs`, ici ou chez GitHub (`.github/workflows/installeur-windows.yml`), et se téléchargent sur la page des versions : aucun n'est dans le dépôt. Ils ne sont pas signés par un certificat Windows. Les bibliothèques Rust compilées dedans sont listées avec leur version et leur licence dans `BIBLIOTHEQUES.txt`, livré à côté du programme. La fabrication s'arrête si le programme garde un chemin de l'ordinateur qui l'a compilé, ou s'il contient une bibliothèque sous licence GPL seule. La fenêtre est affichée par WebView2 (Microsoft Edge), qui fait partie de Windows.

## Composants fournis séparément

- llama.cpp : moteur d'inférence externe, non inclus dans l'archive, sous licence MIT : https://github.com/ggml-org/llama.cpp/blob/master/LICENSE. L'application peut télécharger sa version officielle depuis GitHub ; les bibliothèques CUDA publiées à côté sont celles de NVIDIA, sous leur propre licence.
- Les modèles et projecteurs GGUF sont fournis séparément et restent soumis aux licences de leurs auteurs.
- Modèle en ligne pour le chat (facultatif, Paramètres › Axolithe) : ChatGPT (le compte de l'utilisateur), Claude (sa clé de la Claude Console : Anthropic n'autorise pas la connexion par compte Claude.ai ni l'usage des abonnements dans une application tierce), OpenRouter, ou un service « compatible OpenAI » avec sa propre clé, chacun sous ses propres conditions. La connexion « Se connecter à OpenRouter » suit le parcours OAuth PKCE d'OpenRouter (https://openrouter.ai/docs/guides/overview/auth/oauth) : sans inscription d'application, elle crée une clé du compte OpenRouter de l'utilisateur, gardée sur son ordinateur comme une clé collée. La connexion « Continuer avec ChatGPT » suit le parcours d'OpenAI pour les applications open source et installées localement (https://developers.openai.com/siwc/token-sharing-open-source) ; pour proposer cet usage dans une application payante, OpenAI demande de remplir son formulaire d'intérêt au préalable. L'application ne réutilise l'identité d'aucun autre outil (Codex, Claude Code…) et n'utilise pas les abonnements Claude ni Gemini, dont les conditions l'interdisent.
- Les modèles de génération ne sont jamais inclus dans l'archive. Pour un workflow fourni, l'application propose de télécharger les fichiers manquants depuis leur éditeur (liste dans `runner/downloads.json`) ; rien n'est téléchargé sans demande. Chaque modèle garde sa licence : certaines limitent l'usage commercial ou les pays où le modèle peut servir (MiniMax H3 n'est pas licencié dans l'Union européenne, au Royaume-Uni, en Corée du Sud ni aux États-Unis). Le tableau est dans `THIRD_PARTY_NOTICES.md`.
- Moteur de génération (`runner/`) : les bibliothèques Python de génération sont des dépendances externes, non embarquées ; leurs licences sont listées dans `THIRD_PARTY_NOTICES.md`. Les modèles d'image, de vidéo et de son, tokenizers, LoRAs et leurs licences restent séparés des sources. Consulter `runner/README.md` pour ce que fait ce moteur.
- L’activation de la génération prépare automatiquement Python et ses bibliothèques dans `runtime/` du dossier des données, avec uv. Ces téléchargements ne sont pas publiés dans Git ; ils restent soumis aux licences de leurs projets. uv : https://github.com/astral-sh/uv ; distributions Python : https://github.com/astral-sh/python-build-standalone. `runner/pyproject.toml` et `runner/uv.lock` décrivent les dépendances installées.

L'application n'embarque aucun modèle et aucune bibliothèque npm.

## Configuration après utilisation

Axolithe écrit ses données (base, conversations, créations, moteurs) dans le dossier choisi à l'installation, hors des sources. Les clés d'API et les comptes vont dans le coffre du système. Lancé depuis les sources, donnez-lui un dossier à part (`--data-dir`).

## Historique facultatif

Lorsque la conservation est activée, history/ contient des conversations, raisonnements et copies des images compressées. Ce dossier est exclu de Git. Ne pas l’inclure dans une archive de sources ni dans un téléversement manuel. Désactiver l’option ne supprime pas les fichiers existants.

Le dossier models/ contient uniquement un guide de placement dans les sources. Les poids GGUF sont ignorés par Git. Les chemins de la bibliothèque personnelle sont dans sa base, jamais dans les sources.

-- Axolithe, format 1 de la base des fiches. Les médias restent des fichiers : la base dit où ils sont.
-- Jusqu'à la première version livrée, ce fichier se corrige sur place ; ensuite, tout changement est une
-- nouvelle migration (rust/ARCHITECTURE.md, « La base »).
--
-- Conventions : identifiants en texte (UUID, ou 'inbox' pour « Sans projet ») ; dates en texte ISO 8601 UTC à la
-- milliseconde (« 2026-12-15T11:56:51.123Z », comme toISOString) ; `json` : l'objet tel qu'il était écrit, clés
-- dans leur ordre, pour ce qui se relit au caractère près ou n'a pas besoin d'être cherché.

-- Les réglages, un objet JSON par clé : 'config' (config.json), 'preferences', 'generation', 'consignes',
-- 'studio-presets', 'model-choices'… Un fichier de réglages de l'ancien dossier devient une ligne.
CREATE TABLE reglages (
    cle TEXT PRIMARY KEY,
    json TEXT NOT NULL
) STRICT;

-- Les projets, dans l'ordre de la liste. 'inbox' (« Conversations ») est toujours là.
CREATE TABLE projets (
    id TEXT PRIMARY KEY,
    nom TEXT NOT NULL,
    rang INTEGER NOT NULL
) STRICT;
INSERT INTO projets (id, nom, rang) VALUES ('inbox', 'Conversations', 0);

-- Les conversations. `corbeille_le` : dans la corbeille depuis (30 jours), sinon NULL. Ses pièces jointes restent
-- des fichiers (`history/<id>/`), ses prises restent les siennes : rien ne bouge quand elle va à la corbeille.
-- `projet` n'est pas une clé étrangère : une conversation d'avant peut nommer un projet que la liste n'a plus, elle
-- reste montrée dans « Sans projet » comme avant.
CREATE TABLE conversations (
    id TEXT PRIMARY KEY,
    projet TEXT NOT NULL,
    -- Le nom enregistré, et celui montré (`shownTitle` : l'ancien nom fait d'une création du Studio est refait).
    titre TEXT NOT NULL,
    titre_montre TEXT NOT NULL,
    -- 'utilisateur' (nommée au crayon), 'auto' (nommée par le modèle), NULL (nommée d'après son premier message).
    titre_donne TEXT CHECK (titre_donne IN ('utilisateur', 'auto')),
    cree_le TEXT NOT NULL,
    modifie_le TEXT NOT NULL,
    incomplete INTEGER NOT NULL DEFAULT 0,
    -- Le nombre d'enregistrements de ses messages : une page enregistre sur celui qu'elle a lu.
    revision INTEGER NOT NULL DEFAULT 0,
    consignes TEXT,
    -- Ce que la liste dit d'elle sans relire ses messages : son premier message (`firstPrompt`), la prise ou
    -- l'image de sa couverture (`preview`, JSON), son nombre de messages.
    premier TEXT NOT NULL DEFAULT '',
    apercu TEXT,
    nombre_messages INTEGER NOT NULL DEFAULT 0,
    corbeille_le TEXT,
    -- 'user', 'user-all', 'prune', 'studio-empty', 'recovery-empty'.
    corbeille_raison TEXT,
    corbeille_onglet TEXT
) STRICT;
CREATE INDEX conversations_projet ON conversations(projet, cree_le);
CREATE INDEX conversations_corbeille ON conversations(corbeille_le) WHERE corbeille_le IS NOT NULL;

-- Les messages, chacun dans sa forme JSON exacte (rôle, contenu, appels d'outils, réflexion) : le modèle les
-- relit au caractère près. Les images jointes y sont nommées par leur fichier, jamais copiées.
CREATE TABLE messages (
    conversation TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    rang INTEGER NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (conversation, rang)
) STRICT, WITHOUT ROWID;

-- Les versions gardées d'une conversation quand un enregistrement lui retire des messages (« Modifier »,
-- « Régénérer ») : les cinq dernières, l'enregistrement entier.
CREATE TABLE versions_conversation (
    id INTEGER PRIMARY KEY,
    conversation TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    garde_le TEXT NOT NULL,
    json TEXT NOT NULL
) STRICT;
CREATE INDEX versions_conversation_par_conversation ON versions_conversation(conversation, garde_le);

-- Ce que devient chaque conversation (history-journal.jsonl) : créée, déplacée, à la corbeille, effacée…
CREATE TABLE journal (
    id INTEGER PRIMARY KEY,
    le TEXT NOT NULL,
    evenement TEXT NOT NULL,
    conversation TEXT,
    json TEXT NOT NULL
) STRICT;
CREATE INDEX journal_conversation ON journal(conversation);

-- Une création (un « run » de lib/gallery.mjs) : une demande, une ou plusieurs sorties.
CREATE TABLE creations (
    id TEXT PRIMARY KEY,
    conversation TEXT NOT NULL,
    -- 'image', 'video', 'audio', 'object' ; NULL pour une image d'avant ce champ.
    media TEXT CHECK (media IN ('image', 'video', 'audio', 'object')),
    -- 'native' (le moteur d'Axolithe), 'comfy' (un ComfyUI d'avant : seule sa copie compressée reste).
    fournisseur TEXT NOT NULL CHECK (fournisseur IN ('native', 'comfy')),
    workflow_id TEXT NOT NULL,
    workflow_nom TEXT NOT NULL,
    prompt TEXT NOT NULL,
    parametres TEXT NOT NULL,
    cree_le TEXT NOT NULL,
    comfy_url TEXT,
    analyse TEXT,
    appel TEXT,
    bobine TEXT
) STRICT;
CREATE INDEX creations_conversation ON creations(conversation, cree_le);

-- Les sorties d'une création, à leur rang (l'index des adresses des médias ne change jamais). Une sortie retirée
-- garde sa ligne (`retiree`), son rang n'est jamais redonné.
CREATE TABLE sorties (
    creation TEXT NOT NULL REFERENCES creations(id) ON DELETE CASCADE,
    rang INTEGER NOT NULL,
    retiree INTEGER NOT NULL DEFAULT 0,
    source_dossier TEXT,
    source_nom TEXT,
    -- Son numéro dans son projet, « PRISE n ».
    prise INTEGER,
    largeur INTEGER,
    hauteur INTEGER,
    favori INTEGER NOT NULL DEFAULT 0,
    avis TEXT CHECK (avis IN ('like', 'dislike')),
    -- Dans la corbeille des prises depuis, et le lot de sa suppression (une suppression = un lot).
    corbeille_le TEXT,
    corbeille_lot TEXT,
    corbeille_projet TEXT,
    PRIMARY KEY (creation, rang)
) STRICT, WITHOUT ROWID;
CREATE INDEX sorties_corbeille ON sorties(corbeille_lot) WHERE corbeille_lot IS NOT NULL;

-- Le compteur des prises de chaque projet, et les numéros effacés pour de bon (jamais redonnés, jamais montrés).
CREATE TABLE compteurs_prises (
    projet TEXT PRIMARY KEY,
    dernier INTEGER NOT NULL
) STRICT;
CREATE TABLE prises_effacees (
    projet TEXT NOT NULL,
    prise INTEGER NOT NULL,
    PRIMARY KEY (projet, prise)
) STRICT, WITHOUT ROWID;

-- Les références d'un projet (« #ref2 ») : leurs fichiers restent dans `resources/<id>/` (source, images).
-- `json` : sa fiche entière, telle que la page la lit (lib/resources.mjs) ; les autres colonnes en sont des copies,
-- écrites avec elle, pour chercher. Son numéro n'est jamais redonné, même après sa suppression.
CREATE TABLE references_projet (
    id TEXT PRIMARY KEY,
    projet TEXT NOT NULL,
    numero INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    nom TEXT NOT NULL,
    mime TEXT NOT NULL,
    taille INTEGER NOT NULL,
    cree_le TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    prete INTEGER NOT NULL DEFAULT 0,
    utilisations INTEGER NOT NULL DEFAULT 0,
    dernier_usage TEXT,
    origine TEXT,
    json TEXT NOT NULL,
    UNIQUE (projet, numero)
) STRICT;
CREATE INDEX references_projet_empreinte ON references_projet(projet, sha256);

-- Le prochain numéro de référence de chaque projet : il ne redescend jamais.
CREATE TABLE compteurs_references (
    projet TEXT PRIMARY KEY,
    prochain INTEGER NOT NULL
) STRICT;

-- Les bobines d'un projet (lib/montages.mjs), chacune dans son texte JSON exact, champs inconnus compris ; un texte
-- illisible est gardé tel quel (la liste le dit illisible, rien ne l'écrase). `corbeille_le` : mise de côté depuis
-- (30 jours), sinon NULL ; une bobine peut avoir plusieurs copies mises de côté, la dernière revient d'abord.
-- `modifie_le` : son `updatedAt`, ou pour un texte illisible la date de son ancien fichier.
CREATE TABLE bobines (
    rang INTEGER PRIMARY KEY,
    id TEXT NOT NULL,
    projet TEXT NOT NULL,
    modifie_le TEXT NOT NULL,
    corbeille_le TEXT,
    texte TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX bobines_ouvertes ON bobines(projet, id) WHERE corbeille_le IS NULL;

-- La Distribution d'un projet (lib/distribution.mjs) : ses personnages et ses lieux dans leur ordre, chacun dans sa
-- forme JSON ; un membre qui ne se lit plus est gardé tel quel, à sa place.
CREATE TABLE distribution (
    projet TEXT NOT NULL,
    rang INTEGER NOT NULL,
    json TEXT NOT NULL,
    PRIMARY KEY (projet, rang)
) STRICT, WITHOUT ROWID;

-- Les vignettes faites par la page : le fichier reste un fichier (`thumbnails/<clé>.jpg`) ; ici, sa version (l'instant
-- où il a été écrit, en millisecondes, NULL sans fichier) et ses couleurs (2 à 4 « #rrggbb », en JSON).
CREATE TABLE vignettes (
    cle TEXT PRIMARY KEY,
    version INTEGER,
    couleurs TEXT
) STRICT;

-- Les tours de l'agent conduits par le serveur (étape 6) : où en est chaque demande, pour la reprendre.
CREATE TABLE tours (
    id TEXT PRIMARY KEY,
    conversation TEXT NOT NULL,
    etat TEXT NOT NULL,
    cree_le TEXT NOT NULL,
    modifie_le TEXT NOT NULL,
    -- L'effet commencé et pas encore enregistré comme fini, ou la proposition qui attend l'utilisateur.
    en_cours TEXT,
    json TEXT NOT NULL
) STRICT;
CREATE INDEX tours_ouverts ON tours(etat) WHERE etat NOT IN ('fini', 'interrompu', 'echec');

-- Le registre des dépenses des créations cloud (lib/cloud/ledger.mjs) : une ligne par création envoyée, notée AVANT
-- l'envoi puis réglée après (son état, son coût réel quand le service le dit, sa prise), dans sa forme JSON ; les
-- 5 000 dernières. `rang` : l'ordre d'écriture.
CREATE TABLE depenses_cloud (
    rang INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    json TEXT NOT NULL
) STRICT;

-- La reprise de l'ancien dossier : faite une fois, son rapport (comptes lus, écartés et pourquoi).
CREATE TABLE reprises (
    id INTEGER PRIMARY KEY,
    ancien_dossier TEXT NOT NULL,
    faite_le TEXT NOT NULL,
    rapport TEXT NOT NULL
) STRICT;

-- Les créations envoyées au moteur et pas encore rangées (rust/ARCHITECTURE.md § 11) : la fiche de la prise à venir,
-- sans ses sorties, et le nom du fichier que le moteur écrira. La prise rangée, la ligne part dans la même
-- transaction ; une ligne qui reste au lancement est reprise (le fichier trouvé : la prise est rangée).
CREATE TABLE creations_en_cours (
    id TEXT PRIMARY KEY,
    conversation TEXT NOT NULL,
    appel TEXT,
    -- Le nom du fichier que le moteur écrit (`outputName`), sans son extension.
    nom_de_sortie TEXT NOT NULL,
    media TEXT NOT NULL CHECK (media IN ('image', 'video', 'audio', 'object')),
    -- Écrite dans la base (l'historique gardé), ou pour la session seulement.
    ecrite INTEGER NOT NULL,
    commencee_le TEXT NOT NULL,
    fiche TEXT NOT NULL
) STRICT;

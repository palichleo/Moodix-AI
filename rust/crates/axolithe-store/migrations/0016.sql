-- Axolithe, format 16 : retrouver une ancienne conversation (25/12). Un passage est un échange : le message de l'utilisateur et ce
-- qu'Axolithe y a répondu, leurs mots visibles seuls. Celles de la corbeille gardent les leurs, qu'une recherche écarte ; celles
-- des sous-agents n'en ont pas.
CREATE TABLE passages (
    -- Le modèle ouvre un passage par ce numéro : il ne change pas, et n'est jamais redonné à un autre.
    numero INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Le numéro du premier passage de sa conversation.
    fiche INTEGER NOT NULL,
    conversation TEXT NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    -- Son rang parmi les échanges de sa conversation.
    echange INTEGER NOT NULL,
    le TEXT NOT NULL,
    UNIQUE (conversation, echange)
) STRICT;

-- Leurs mots, sans accents ni majuscules. `rowid` : (fiche << 20) | echange, pour compter les conversations qui portent un mot sans
-- rien lire d'autre que l'index. Les débuts de 4 à 7 lettres sont les racines que la recherche demande.
CREATE VIRTUAL TABLE passages_mots USING fts5(lui, moodix, tokenize = 'unicode61 remove_diacritics 2', prefix = '4 5 6 7');
-- Un mot effacé quitte le fichier aussitôt ; sans cela, l'index ne ferait que le barrer jusqu'à une fusion.
INSERT INTO passages_mots (passages_mots, rank) VALUES ('secure-delete', 1);

-- Les conversations dont les passages restent à écrire, en fond : celles d'avant ce format, celles reprises d'un autre dossier.
CREATE TABLE passages_a_faire (
    conversation TEXT PRIMARY KEY REFERENCES conversations (id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
INSERT INTO passages_a_faire SELECT id FROM conversations WHERE parent IS NULL;

CREATE INDEX conversations_cherchables ON conversations (id) WHERE corbeille_le IS NULL AND parent IS NULL;

-- L'index suit la base, quel que soit le chemin : rien d'une conversation effacée ou d'un sous-agent n'y reste.
CREATE TRIGGER passages_effaces AFTER DELETE ON passages BEGIN
    DELETE FROM passages_mots WHERE rowid = (old.fiche << 20) | old.echange;
END;
CREATE TRIGGER passages_d_un_sous_agent AFTER UPDATE OF parent ON conversations WHEN new.parent IS NOT NULL BEGIN
    DELETE FROM passages_a_faire WHERE conversation = new.id;
    DELETE FROM passages WHERE conversation = new.id;
END;

-- Les anciennes conversations dites au modèle avec un message, telles qu'il les a lues : redites au même endroit, avec les mêmes
-- mots, le moteur n'a rien à relire. Une conversation effacée en sort.
CREATE TABLE indices (
    conversation TEXT NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    -- Le rang du message parmi ceux que l'utilisateur a écrits dans cette conversation.
    message INTEGER NOT NULL,
    ordre INTEGER NOT NULL,
    -- Le texte de ce message, haché : modifié, il n'a plus cet indice.
    empreinte TEXT NOT NULL,
    visee TEXT NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    numero INTEGER NOT NULL,
    titre TEXT NOT NULL,
    le TEXT NOT NULL,
    PRIMARY KEY (conversation, message, ordre)
) STRICT, WITHOUT ROWID;
CREATE INDEX indices_de_la_visee ON indices (visee);

-- « Toujours autoriser » la recherche dans les anciennes conversations, avec un modèle en ligne.
CREATE TABLE accords_16 (
    projet TEXT NOT NULL,
    genre TEXT NOT NULL CHECK (genre IN ('commande', 'lecture-dehors', 'lecture-partout', 'lecture-dossier',
        'ecriture-dedans', 'ecriture-dehors', 'ecriture-partout', 'ecriture-dossier', 'site', 'recherche', 'conversations')),
    commande TEXT NOT NULL DEFAULT '',
    retenu_le TEXT NOT NULL,
    PRIMARY KEY (projet, genre, commande)
) STRICT;
INSERT INTO accords_16 (projet, genre, commande, retenu_le) SELECT projet, genre, commande, retenu_le FROM accords;
DROP TABLE accords;
ALTER TABLE accords_16 RENAME TO accords;

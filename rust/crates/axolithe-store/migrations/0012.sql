-- Axolithe, format 12 : « Toujours autoriser » un dossier (22/12). Hors du Workspace, l'accord retenu vaut pour le dossier du
-- fichier demandé, gardé à la place de la commande. Les accords d'avant, valables partout, sont gardés.
CREATE TABLE accords_12 (
    projet TEXT NOT NULL,
    genre TEXT NOT NULL CHECK (genre IN ('commande', 'lecture-dehors', 'lecture-partout', 'lecture-dossier',
        'ecriture-dedans', 'ecriture-dehors', 'ecriture-partout', 'ecriture-dossier', 'site', 'recherche')),
    commande TEXT NOT NULL DEFAULT '',
    retenu_le TEXT NOT NULL,
    PRIMARY KEY (projet, genre, commande)
) STRICT;
INSERT INTO accords_12 (projet, genre, commande, retenu_le) SELECT projet, genre, commande, retenu_le FROM accords;
DROP TABLE accords;
ALTER TABLE accords_12 RENAME TO accords;

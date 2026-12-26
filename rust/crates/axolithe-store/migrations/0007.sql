-- Axolithe, format 7 : lire une page du web (21/12). « Toujours autoriser » retient un site pour le projet : le genre
-- 'site', son hôte gardé dans `commande` (« docs.rs »). Les accords d'avant sont gardés.
CREATE TABLE accords_7 (
    projet TEXT NOT NULL,
    genre TEXT NOT NULL CHECK (genre IN ('commande', 'lecture-dehors', 'lecture-partout', 'ecriture-dedans',
        'ecriture-dehors', 'ecriture-partout', 'site')),
    commande TEXT NOT NULL DEFAULT '',
    retenu_le TEXT NOT NULL,
    PRIMARY KEY (projet, genre, commande)
) STRICT;
INSERT INTO accords_7 (projet, genre, commande, retenu_le) SELECT projet, genre, commande, retenu_le FROM accords;
DROP TABLE accords;
ALTER TABLE accords_7 RENAME TO accords;

-- Axolithe, format 8 : chercher sur le web (21/12). Au niveau « Toujours demander », « Toujours autoriser » une recherche
-- retient « chercher » pour le projet : le genre 'recherche', sans commande. Les accords d'avant sont gardés.
CREATE TABLE accords_8 (
    projet TEXT NOT NULL,
    genre TEXT NOT NULL CHECK (genre IN ('commande', 'lecture-dehors', 'lecture-partout', 'ecriture-dedans',
        'ecriture-dehors', 'ecriture-partout', 'site', 'recherche')),
    commande TEXT NOT NULL DEFAULT '',
    retenu_le TEXT NOT NULL,
    PRIMARY KEY (projet, genre, commande)
) STRICT;
INSERT INTO accords_8 (projet, genre, commande, retenu_le) SELECT projet, genre, commande, retenu_le FROM accords;
DROP TABLE accords;
ALTER TABLE accords_8 RENAME TO accords;

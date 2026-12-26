-- Axolithe, format 3 : les accords retenus pour un projet, valables pour toutes ses conversations.
-- 'commande' : « Toujours autoriser » cette commande exacte (`commande`) ;
-- 'ecriture-dehors' : écrire hors du Workspace, sans redemander ;
-- 'ecriture-partout' : sans Workspace, écrire sur tout l'ordinateur (demandé une seule fois par projet).
-- `commande` est vide pour les deux écritures. Ils ne s'écrivent que par une réponse de l'utilisateur.
CREATE TABLE accords (
    projet TEXT NOT NULL,
    genre TEXT NOT NULL CHECK (genre IN ('commande', 'ecriture-dehors', 'ecriture-partout')),
    commande TEXT NOT NULL DEFAULT '',
    retenu_le TEXT NOT NULL,
    PRIMARY KEY (projet, genre, commande)
) STRICT;

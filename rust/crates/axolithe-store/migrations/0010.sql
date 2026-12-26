-- Axolithe, format 10 : la trace d'une création lancée à la main (22/12). Du départ d'une création du Studio ou de la Bobine
-- à sa ligne dans la conversation : elle s'écrit réussie ou ratée, la page fermée ou Axolithe relancé entre-temps. Une
-- ligne part dès que la conversation la porte.
CREATE TABLE traces (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation TEXT NOT NULL,
    projet TEXT NOT NULL,
    lieu TEXT NOT NULL CHECK (lieu IN ('studio', 'bobine')),
    existait INTEGER NOT NULL,
    media TEXT NOT NULL,
    prompt TEXT NOT NULL,
    appel TEXT NOT NULL,
    cree_le TEXT NOT NULL
) STRICT;

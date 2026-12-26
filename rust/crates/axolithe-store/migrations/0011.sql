-- Axolithe, format 11 : la file des créations (22/12), au serveur, commune au Chat et au Studio. Une ligne par création
-- demandée, dans l'ordre ; elle part quand la création est faite. `appel` : l'identifiant de l'appel en cours, écrit
-- avant que la création ne parte ; Axolithe relancé, il dit si sa prise a été rangée (la ligne part) ou non (elle attend
-- de nouveau). `essais` : les départs coupés par un arrêt d'Axolithe.
CREATE TABLE file_creations (
    rang INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    conversation TEXT NOT NULL,
    projet TEXT NOT NULL,
    lieu TEXT NOT NULL CHECK (lieu IN ('studio', 'bobine')),
    etat TEXT NOT NULL CHECK (etat IN ('attend', 'encours', 'echec')),
    media TEXT NOT NULL,
    modele TEXT NOT NULL,
    prompt TEXT NOT NULL,
    demande TEXT NOT NULL,
    bobine TEXT,
    plan TEXT,
    appel TEXT,
    essais INTEGER NOT NULL DEFAULT 0,
    erreur TEXT,
    cree_le TEXT NOT NULL
) STRICT;

CREATE TABLE file_pause (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    pause INTEGER NOT NULL
) STRICT;

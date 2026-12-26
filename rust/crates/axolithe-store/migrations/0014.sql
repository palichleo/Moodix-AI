-- Axolithe, format 14 : la même question posée à chaque fichier (24/12). Une ligne par lecture, une par fichier, écrite dès que
-- sa réponse est là : un arrêt, un plantage ou une pause ne fait rien relire. Tout part avec la conversation.
CREATE TABLE lectures (
    conversation TEXT NOT NULL,
    numero INTEGER NOT NULL,
    question TEXT NOT NULL,
    -- Les noms des valeurs à trouver, un tableau JSON ; vide : une courte réponse par fichier.
    colonnes TEXT NOT NULL,
    -- Le plus petit dossier qui contient tous les fichiers, et celui du Workspace.
    dossier TEXT NOT NULL,
    racine TEXT,
    -- Le service en ligne où l'utilisateur a accepté que les fichiers partent ; rien : ils ne quittent pas la maison.
    service TEXT,
    etat TEXT NOT NULL DEFAULT 'en-cours' CHECK (etat IN ('en-cours', 'pause', 'finie', 'arretee')),
    -- Pourquoi elle s'est mise en pause d'elle-même.
    raison TEXT NOT NULL DEFAULT '',
    ms INTEGER NOT NULL DEFAULT 0,
    commencee_le TEXT NOT NULL,
    PRIMARY KEY (conversation, numero)
) STRICT;

CREATE TABLE fichiers_lus (
    conversation TEXT NOT NULL,
    numero INTEGER NOT NULL,
    rang INTEGER NOT NULL,
    chemin TEXT NOT NULL,
    -- `ecarte` : su illisible avant de commencer (une photo) ; `illisible` : on l'a su en le lisant.
    etat TEXT NOT NULL DEFAULT 'attend' CHECK (etat IN ('attend', 'lu', 'illisible', 'ecarte')),
    -- Une valeur par colonne, et les rangs de celles que le fichier n'écrit pas telles quelles : deux tableaux JSON.
    valeurs TEXT NOT NULL DEFAULT '[]',
    absentes TEXT NOT NULL DEFAULT '[]',
    -- Pourquoi il n'est pas lu, ou pas entier : ce que le modèle en lit, et ce que l'utilisateur en lit.
    note TEXT NOT NULL DEFAULT '',
    remarque TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (conversation, numero, rang),
    FOREIGN KEY (conversation, numero) REFERENCES lectures (conversation, numero) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

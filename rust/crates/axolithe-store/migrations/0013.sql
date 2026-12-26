-- Axolithe, format 13 : les programmes que l'agent laisse tourner (24/12). Une ligne par programme, écrite quand il part,
-- gardée jusqu'à l'effacement de sa conversation : son numéro n'est jamais redonné, et un programme encore `en-cours` au
-- lancement est d'avant, donc arrêté avec l'Axolithe qui le tenait. Sa sortie est un fichier du dossier de sa conversation.
CREATE TABLE programmes (
    conversation TEXT NOT NULL,
    numero INTEGER NOT NULL,
    commande TEXT NOT NULL,
    dossier TEXT NOT NULL,
    automatique INTEGER NOT NULL,
    etat TEXT NOT NULL DEFAULT 'en-cours' CHECK (etat IN ('en-cours', 'fini', 'arrete')),
    cause TEXT CHECK (cause IN ('utilisateur', 'modele', 'moodix', 'conversation')),
    code INTEGER,
    derniere TEXT NOT NULL DEFAULT '',
    adresse TEXT,
    lance_le TEXT NOT NULL,
    fini_le TEXT,
    PRIMARY KEY (conversation, numero)
) STRICT;

-- La boîte d'arrivée reçoit aussi l'avis de leur fin (`origine` 'programme', `de` son numéro) : il attend la prochaine
-- réponse du modèle, sans se montrer ni en lancer une.
CREATE TABLE arrivees_13 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation TEXT NOT NULL,
    origine TEXT NOT NULL DEFAULT 'utilisateur' CHECK (origine IN ('utilisateur', 'sous-agent', 'programme')),
    de TEXT NOT NULL DEFAULT '',
    nouveau TEXT NOT NULL,
    etat TEXT NOT NULL DEFAULT 'attente' CHECK (etat IN ('attente', 'livre')),
    depose_le TEXT NOT NULL
) STRICT;
INSERT INTO arrivees_13 (id, conversation, origine, de, nouveau, etat, depose_le)
    SELECT id, conversation, origine, de, nouveau, etat, depose_le FROM arrivees;
DROP TABLE arrivees;
ALTER TABLE arrivees_13 RENAME TO arrivees;
CREATE INDEX arrivees_conversation ON arrivees (conversation, id);

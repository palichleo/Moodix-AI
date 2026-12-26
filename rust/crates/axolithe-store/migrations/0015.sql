-- Axolithe, format 15 : ce qu'Axolithe retient (25/12). Un souvenir est une phrase que l'utilisateur a dite, et l'endroit où elle
-- sert. La réflexion d'une réponse et la page « Mémoire » se lisent ici : rien n'en est copié dans les messages, oublier
-- l'efface donc partout.
CREATE TABLE souvenirs (
    id TEXT PRIMARY KEY,
    -- Où il sert : la conversation où il a été dit, un projet, ou partout.
    ou TEXT NOT NULL CHECK (ou IN ('conversation', 'projet', 'partout')),
    -- Le projet où il sert, quand c'est un projet.
    projet TEXT,
    -- D'où il vient : la conversation, et le rang du message de l'utilisateur. Rien : elle a été effacée pour de bon.
    conversation TEXT,
    rang INTEGER,
    texte TEXT NOT NULL,
    -- Ses mots d'avant, quand l'utilisateur l'a corrigé dans la page « Mémoire » : ceux que connaît encore la conversation où il
    -- a été dit, jusqu'à ce qu'elle lise les nouveaux.
    lu TEXT,
    -- La phrase de l'utilisateur, dans ce message ; vide une fois sa conversation effacée.
    dit TEXT NOT NULL DEFAULT '',
    le TEXT NOT NULL,
    -- Un plus récent dit autre chose : celui-ci ne sert plus, et part avec lui.
    remplace_par TEXT REFERENCES souvenirs (id) ON DELETE CASCADE,
    -- Oublié : il ne sert plus, « Remettre » le rend, il est effacé pour de bon 30 jours après. Demandé dans une conversation
    -- (« oublie ça ») : laquelle, et à quel message, même une fois remis ; d'un clic : rien.
    oublie_le TEXT,
    oublie_conversation TEXT,
    oublie_rang INTEGER,
    CHECK ((ou = 'projet') = (projet IS NOT NULL))
) STRICT;
CREATE INDEX souvenirs_de_la_conversation ON souvenirs (conversation, rang);
CREATE INDEX souvenirs_oublies_ici ON souvenirs (oublie_conversation, oublie_rang) WHERE oublie_conversation IS NOT NULL;
CREATE INDEX souvenirs_remplaces ON souvenirs (remplace_par) WHERE remplace_par IS NOT NULL;
CREATE INDEX souvenirs_en_service ON souvenirs (ou, projet) WHERE remplace_par IS NULL AND oublie_le IS NULL;

-- Les souvenirs donnés au modèle dans une conversation, tels qu'il les a lus, et avec quel message. Donnés une fois, ils gardent
-- leur place et leurs mots à chaque passage : le moteur n'a rien à relire. Un souvenir effacé en sort.
CREATE TABLE rappels (
    conversation TEXT NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    -- Le rang du message de l'utilisateur ; 0 : au début, avec le premier message.
    rang INTEGER NOT NULL,
    ordre INTEGER NOT NULL,
    souvenir TEXT NOT NULL REFERENCES souvenirs (id) ON DELETE CASCADE,
    -- Où il servait alors : la partie du début où il a été lu.
    ou TEXT NOT NULL CHECK (ou IN ('conversation', 'projet', 'partout')),
    texte TEXT NOT NULL,
    -- Ce que le modèle en avait lu plus haut dans cette conversation, quand il a changé depuis.
    avant TEXT,
    PRIMARY KEY (conversation, rang, ordre)
) STRICT, WITHOUT ROWID;
CREATE INDEX rappels_du_souvenir ON rappels (souvenir);

-- Les messages où il reste à chercher ce qui est à retenir : inscrits quand la réponse finit, retirés une fois lus. Un arrêt 
-- d'Axolithe n'en perd aucun.
CREATE TABLE a_retenir (
    conversation TEXT NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    rang INTEGER NOT NULL,
    le TEXT NOT NULL,
    essais INTEGER NOT NULL DEFAULT 0,
    -- Le service en ligne qui y a répondu ; vide : il n'a pas quitté la maison. Aucun autre service ne le lira.
    dehors TEXT NOT NULL,
    PRIMARY KEY (conversation, rang)
) STRICT, WITHOUT ROWID;

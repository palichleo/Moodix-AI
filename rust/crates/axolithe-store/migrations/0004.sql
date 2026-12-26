-- Axolithe, format 4 : la boîte d'arrivée d'une conversation. Ce que l'utilisateur écrit pendant qu'Axolithe répond y
-- attend (« EN ATTENTE ») au lieu d'être refusé ; il peut le modifier ou le retirer tant qu'il n'est pas parti. Il part
-- avant la prochaine réponse du modèle, ou lance une nouvelle réponse quand la sienne finit.
-- `nouveau` : le message entier, comme la page l'envoie pour commencer une réponse (texte, images, réglages du tour).
-- `etat` : 'attente', puis 'livre' le temps que la conversation l'écrive ; la ligne part ensuite. Après un arrêt du
-- serveur, une ligne encore 'livre' redevient 'attente' : rien n'est perdu.
-- `origine` : 'utilisateur' ; demain aussi un sous-agent, avec la conversation qu'il écrit (`de`).
CREATE TABLE arrivees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation TEXT NOT NULL,
    origine TEXT NOT NULL DEFAULT 'utilisateur' CHECK (origine IN ('utilisateur', 'sous-agent')),
    de TEXT NOT NULL DEFAULT '',
    nouveau TEXT NOT NULL,
    etat TEXT NOT NULL DEFAULT 'attente' CHECK (etat IN ('attente', 'livre')),
    depose_le TEXT NOT NULL
) STRICT;

CREATE INDEX arrivees_conversation ON arrivees (conversation, id);

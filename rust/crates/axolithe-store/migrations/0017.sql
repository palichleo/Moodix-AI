-- Axolithe, format 17 : un message modifié, une réponse refaite n'ont jamais existé (26/12). Rien d'eux ne se garde plus.
DROP TABLE versions_conversation;

-- Lancé par une réponse qui n'est plus là, et encore en marche : à sa fin, il ne laisse rien et n'annonce rien.
ALTER TABLE programmes ADD COLUMN orphelin INTEGER NOT NULL DEFAULT 0;

-- Les messages qui cherchent dans les anciennes conversations : ce qu'ils en citent part avec elles.
CREATE INDEX messages_qui_cherchent ON messages (conversation) WHERE instr(json, '"name":"recall"') > 0;

-- Le journal ne dit d'une conversation que son nom de maintenant : un autre venait peut-être d'un message modifié depuis.
UPDATE journal SET json = json_remove(json, '$.title')
WHERE json_valid(json) AND EXISTS (
    SELECT 1 FROM conversations
    WHERE conversations.id = journal.conversation
      AND json_extract(journal.json, '$.title') IS NOT substr(conversations.titre, 1, 120)
);

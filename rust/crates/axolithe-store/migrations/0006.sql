-- Axolithe, format 6 : les Autorisations (21/12). Ce qu'Axolithe fait sans demander se règle par fournisseur
-- (`niveaux` du réglage 'agent' : `toujours-demander`, `workspace`, `tout-autoriser`) au lieu d'un réglage général.

-- Les accords retenus pour un projet gagnent trois genres : lire hors du Workspace, lire sur tout l'ordinateur (sans
-- Workspace), écrire dans le Workspace (demandé au niveau « Toujours demander »). Ceux d'avant sont gardés.
CREATE TABLE accords_6 (
    projet TEXT NOT NULL,
    genre TEXT NOT NULL CHECK (genre IN ('commande', 'lecture-dehors', 'lecture-partout', 'ecriture-dedans',
        'ecriture-dehors', 'ecriture-partout')),
    commande TEXT NOT NULL DEFAULT '',
    retenu_le TEXT NOT NULL,
    PRIMARY KEY (projet, genre, commande)
) STRICT;
INSERT INTO accords_6 (projet, genre, commande, retenu_le) SELECT projet, genre, commande, retenu_le FROM accords;
DROP TABLE accords;
ALTER TABLE accords_6 RENAME TO accords;

-- L'ancien réglage général (`accords`) est repris une fois : « tout autoriser », choisi exprès, donne « Tout autoriser »
-- à tous les fournisseurs connus ; « tout refuser » donne « Toujours demander » à tous ; « demander » (le défaut) ne
-- donne rien d'écrit, chacun garde son défaut. Un fournisseur connecté plus tard prend son défaut. Les fournisseurs
-- connus : vos LLM locaux, et le compte de chaque connexion gardée (`remote-llms`) : ChatGPT, Claude, OpenRouter par
-- leur nom, un autre service par son hôte, comme `axolithe_distants::Connexion::autorisation` (le port d'usage retiré).
UPDATE reglages SET json = json_set(json, '$.niveaux', json((
    SELECT json_group_object(cle, CASE json_extract(reglages.json, '$.accords')
        WHEN 'tout' THEN 'tout-autoriser' ELSE 'toujours-demander' END)
    FROM (
        SELECT 'local' AS cle
        UNION
        SELECT CASE
            WHEN preset IN ('chatgpt', 'claude', 'openrouter') THEN preset
            WHEN schema = 'https' AND hote LIKE '%:443' THEN 'service:' || substr(hote, 1, length(hote) - 4)
            WHEN schema = 'http' AND hote LIKE '%:80' THEN 'service:' || substr(hote, 1, length(hote) - 3)
            ELSE 'service:' || hote
        END
        FROM (
            SELECT preset, schema,
                CASE WHEN instr(reste, '/') > 0 THEN substr(reste, 1, instr(reste, '/') - 1) ELSE reste END AS hote
            FROM (
                SELECT json_extract(connexion.value, '$.preset') AS preset,
                    lower(substr(adresse, 1, instr(adresse, '://') - 1)) AS schema,
                    lower(substr(adresse, instr(adresse, '://') + 3)) AS reste
                FROM (
                    SELECT connexion.value AS value, json_extract(connexion.value, '$.baseUrl') AS adresse
                    FROM reglages AS distants, json_each(distants.json, '$.connections') AS connexion
                    WHERE distants.cle = 'remote-llms' AND json_valid(distants.json)
                ) AS connexion
                WHERE json_extract(connexion.value, '$.preset') IN ('chatgpt', 'claude', 'openrouter')
                    OR instr(coalesce(adresse, ''), '://') > 0
            )
        )
    )
)))
WHERE cle = 'agent' AND json_valid(json) AND json_extract(json, '$.accords') IN ('tout', 'rien');
UPDATE reglages SET json = json_remove(json, '$.accords')
WHERE cle = 'agent' AND json_valid(json) AND json_type(json, '$.accords') IS NOT NULL;

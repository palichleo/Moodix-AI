-- Axolithe, format 18 : une bobine n'est à aucun projet (26/12).

-- Le même identifiant dans deux projets (un dossier recopié à la main) : la bobine changée en dernier le garde, l'autre en
-- reçoit un neuf, avec ses copies de la corbeille, partout où elle est nommée. `rang` 1 : celle qui le garde.
CREATE TABLE bobines_en_double (projet TEXT NOT NULL, de TEXT NOT NULL, vers TEXT NOT NULL) STRICT;
INSERT INTO bobines_en_double (projet, de, vers)
SELECT projet, id, lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-'
    || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))
FROM (SELECT projet, id, row_number() OVER (PARTITION BY id ORDER BY max(modifie_le) DESC, max(rang) DESC) AS rang
    FROM bobines GROUP BY projet, id)
WHERE rang > 1;

-- Un texte illisible reste tel quel.
UPDATE bobines SET
    texte = CASE json_valid(bobines.texte) WHEN 1 THEN CASE json_type(bobines.texte) WHEN 'object'
        THEN json_set(bobines.texte, '$.id', un.vers) ELSE bobines.texte END ELSE bobines.texte END,
    id = un.vers
FROM bobines_en_double AS un WHERE bobines.projet = un.projet AND bobines.id = un.de;
UPDATE file_creations SET bobine = un.vers
FROM bobines_en_double AS un WHERE file_creations.projet = un.projet AND file_creations.bobine = un.de;
-- Le film d'une réponse nomme sa bobine par son projet et son identifiant.
UPDATE messages SET json = replace(messages.json, un.de, un.vers)
FROM bobines_en_double AS un WHERE instr(messages.json, un.de) > 0
    AND instr(replace(messages.json, '\', ''), '"project":"' || un.projet || '","id":"' || un.de || '"') > 0;
UPDATE creations SET parametres = replace(parametres, un.de, un.vers), bobine = replace(bobine, un.de, un.vers)
FROM bobines_en_double AS un, conversations
WHERE conversations.id = creations.conversation AND conversations.projet = un.projet
    AND (instr(creations.parametres, un.de) > 0 OR instr(creations.bobine, un.de) > 0);
DROP TABLE bobines_en_double;

-- Les sons apportés étaient rangés par projet : au lancement qui les met ensemble (`bobines::d_avant`), deux sons du même nom
-- et différents en prennent chacun un, et chaque bobine garde le sien. Vide ensuite.
CREATE TABLE bobines_d_avant (bobine TEXT PRIMARY KEY, projet TEXT NOT NULL) STRICT, WITHOUT ROWID;
INSERT INTO bobines_d_avant SELECT DISTINCT id, projet FROM bobines;

DROP INDEX bobines_ouvertes;
ALTER TABLE bobines DROP COLUMN projet;
CREATE UNIQUE INDEX bobines_ouvertes ON bobines(id) WHERE corbeille_le IS NULL;

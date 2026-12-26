-- Axolithe, format 2 : le Workspace de chaque projet, le dossier de l'ordinateur que l'agent lit et modifie, partagé
-- par toutes les conversations du projet. NULL : pas de Workspace, l'agent travaille sur tout l'ordinateur.
ALTER TABLE projets ADD COLUMN workspace TEXT;

-- Avant, il était gardé dans le réglage 'agent' (`{"workspaces": {"<projet>": "<dossier>"}}`) : il passe au projet,
-- et le réglage ne le garde plus. Un dossier vide, ou qui n'est pas un texte, ne devient rien.
UPDATE projets SET workspace = (
    SELECT NULLIF(trim(json_extract(reglages.json, '$.workspaces."' || projets.id || '"')), '')
    FROM reglages
    WHERE reglages.cle = 'agent'
        AND json_type(reglages.json, '$.workspaces."' || projets.id || '"') = 'text'
);
UPDATE reglages SET json = json_remove(json, '$.workspaces')
WHERE cle = 'agent' AND json_type(json, '$.workspaces') IS NOT NULL;

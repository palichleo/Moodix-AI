-- Axolithe, format 5 : la conversation d'un sous-agent (sous-agents-plan.md § 4.8). `parent` : la conversation qui
-- l'a lancée (NULL : une conversation de l'utilisateur) ; `appel` : l'appel de l'outil `task` qui l'a lancée. Une
-- conversation qui a un parent n'est montrée ni dans le panneau, ni dans les Archives, ni dans la corbeille : elle
-- suit son parent (corbeille, projet, suppression).
ALTER TABLE conversations ADD COLUMN parent TEXT;
ALTER TABLE conversations ADD COLUMN appel TEXT;

CREATE INDEX conversations_parent ON conversations (parent);

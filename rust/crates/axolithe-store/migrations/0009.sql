-- Axolithe, format 9 : la création ratée d'une conversation (22/12). L'appel de sa dernière création quand elle a échoué,
-- rien sinon : la liste le dit, et l'onglet montre son carré ambre même quand la page n'était pas là. Écrit à chaque
-- enregistrement ; les échecs d'avant n'allument rien.
ALTER TABLE conversations ADD COLUMN echec TEXT;

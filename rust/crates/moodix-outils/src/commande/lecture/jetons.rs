//! Une ligne de commande lue comme l'interprète la lira (Git Bash ou un shell POSIX, ou PowerShell) : ses mots, et ce
//! qui sépare ses commandes. Rien au moindre doute : ce qui lance autre chose au milieu d'un mot (`$(…)`, un accent
//! grave, `<(…)`), ce qui écrit d'autres signes que ceux qu'on lit (`$'…'`), une redirection vers un fichier, un
//! sous-shell, un document en ligne.

use super::mots::{MARQUES, Mot, Prise};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Jeton {
    Mot(Mot),
    /// `|` : ce qu'écrit une commande entre dans la suivante.
    Tuyau,
    /// `||`, `&&`, `;`, un saut de ligne.
    Fin,
}

/// Ce qui finit la cible d'une redirection.
const APRES_UNE_CIBLE: [char; 6] = [' ', '\t', '\n', ';', '|', '&'];

pub(super) fn jetons(ligne: &str, powershell: bool) -> Option<Vec<Jeton>> {
    // Même entre guillemets. `--%` : PowerShell ne lit plus les guillemets de la suite.
    let lance = ["`", "$(", "<(", ">("].iter().any(|signe| ligne.contains(signe));
    if lance || (powershell && ligne.contains("--%")) || ligne.contains(MARQUES) {
        return None;
    }
    let mut lecteur = Lecteur {
        c: ligne.chars().collect(),
        i: 0,
        powershell,
        mot: None,
        lus: Vec::new(),
    };
    while let Some(c) = lecteur.prendre() {
        lecteur.lire(c)?;
    }
    lecteur.fin_du_mot();
    Some(lecteur.lus)
}

struct Lecteur {
    c: Vec<char>,
    i: usize,
    powershell: bool,
    /// Le mot en cours ; rien entre deux mots.
    mot: Option<Mot>,
    lus: Vec<Jeton>,
}

impl Lecteur {
    fn suivant(&self) -> Option<char> {
        self.c.get(self.i).copied()
    }

    fn prendre(&mut self) -> Option<char> {
        let c = self.suivant()?;
        self.i += 1;
        Some(c)
    }

    /// Les signes qui suivent, tant que `garde` les veut.
    fn prendre_tant_que(&mut self, garde: impl Fn(char) -> bool) -> String {
        let pris: String = self.c[self.i..].iter().take_while(|c| garde(**c)).collect();
        self.i += pris.chars().count();
        pris
    }

    fn mot(&mut self) -> &mut Mot {
        self.mot.get_or_insert_default()
    }

    fn fin_du_mot(&mut self) {
        self.lus.extend(self.mot.take().map(Jeton::Mot));
    }

    fn separer(&mut self, jeton: Jeton) {
        self.fin_du_mot();
        self.lus.push(jeton);
    }

    /// `'` ou `"` quand `c` ouvre ou ferme un texte : PowerShell tient aussi les guillemets courbes pour les siens.
    fn guillemet(&self, c: char) -> Option<char> {
        match c {
            '\'' | '"' => Some(c),
            '‘' | '’' | '‚' | '‛' if self.powershell => Some('\''),
            '“' | '”' | '„' if self.powershell => Some('"'),
            _ => None,
        }
    }

    fn lire(&mut self, c: char) -> Option<()> {
        if let Some(guillemet) = self.guillemet(c) {
            return self.entre(guillemet);
        }
        match c {
            // Un commentaire va jusqu'au bout de sa ligne : une apostrophe n'y ouvre rien.
            '#' if self.mot.is_none() => {
                let powershell = self.powershell;
                self.prendre_tant_que(|c| c != '\n' && !(powershell && c == '\r'));
            }
            '\\' if !self.powershell => match self.prendre()? {
                '\n' => {}
                c => self.mot().ajouter(c.encode_utf8(&mut [0; 4]), true),
            },
            '$' => self.variable(false)?,
            ' ' | '\t' => self.fin_du_mot(),
            '\n' | ';' => self.separer(Jeton::Fin),
            '\r' if self.powershell => self.separer(Jeton::Fin),
            // Sous PowerShell, une virgule sépare deux valeurs ; `@` ouvre un texte, une liste, ou des arguments.
            ',' if self.powershell => self.fin_du_mot(),
            '@' if self.powershell && self.mot.is_none() => return None,
            '|' => match self.suivant() {
                // `|&` mêle les erreurs : sans danger, mais rare ; refusé.
                Some('&') => return None,
                Some('|') => {
                    self.i += 1;
                    self.separer(Jeton::Fin);
                }
                Some(_) | None => self.separer(Jeton::Tuyau),
            },
            '&' => match self.prendre()? {
                '&' => self.separer(Jeton::Fin),
                '>' => {
                    self.fin_du_mot();
                    self.redirection()?;
                }
                // Lancé en fond, ou l'opérateur d'appel de PowerShell.
                _ => return None,
            },
            '>' => {
                // Un numéro collé devant est celui du flux redirigé (`2>`) ; `*` : tous, sous PowerShell.
                let numero = |flux: &str| flux.bytes().all(|o| o.is_ascii_digit()) || (self.powershell && flux == "*");
                if self.mot.as_ref().and_then(Mot::nu).is_some_and(numero) {
                    self.mot = None;
                }
                self.fin_du_mot();
                self.redirection()?;
            }
            '<' | '(' | ')' | '{' | '}' | '\r' => return None,
            // PowerShell sépare aussi ses mots à une espace insécable, et ses lignes à d'autres signes.
            c if self.powershell && c.is_whitespace() => return None,
            c => self.mot().ajouter(c.encode_utf8(&mut [0; 4]), false),
        }
        Some(())
    }

    /// Un texte entre guillemets, jusqu'à celui qui le ferme.
    fn entre(&mut self, guillemet: char) -> Option<()> {
        self.mot().ajouter("", true);
        loop {
            let c = self.prendre()?;
            if self.guillemet(c) == Some(guillemet) {
                // Doublé, PowerShell l'écrit et le texte continue.
                if self.powershell && self.suivant().and_then(|c| self.guillemet(c)) == Some(guillemet) {
                    self.i += 1;
                    self.mot().ajouter(guillemet.encode_utf8(&mut [0; 4]), true);
                    continue;
                }
                return Some(());
            }
            match c {
                '$' if guillemet == '"' => self.variable(true)?,
                '\\' if guillemet == '"' && !self.powershell => match self.prendre()? {
                    '\n' => {}
                    c @ ('$' | '"' | '\\') => self.mot().ajouter(c.encode_utf8(&mut [0; 4]), true),
                    // Devant un autre signe, la barre reste.
                    c => {
                        self.mot().ajouter("\\", true);
                        self.mot().ajouter(c.encode_utf8(&mut [0; 4]), true);
                    }
                },
                c => self.mot().ajouter(c.encode_utf8(&mut [0; 4]), true),
            }
        }
    }

    /// Ce qui suit un `$` : une variable, ou le signe lui-même. Rien pour ce qui calcule ou transforme.
    fn variable(&mut self, cite: bool) -> Option<()> {
        let powershell = self.powershell;
        let accolades = self.suivant() == Some('{');
        let (nom, prise) = match self.suivant() {
            Some('{') => {
                self.i += 1;
                let dedans = self.prendre_tant_que(|c| c != '}');
                self.prendre()?;
                self.entre_accolades(&dedans)?
            }
            // Un texte qui écrit d'autres signes, un calcul ; pour zsh, une valeur coupée ou développée.
            Some('[' | '=' | '~' | '+' | '^') if !powershell => return None,
            Some(c) if !cite && !powershell && self.guillemet(c).is_some() => return None,
            Some(c) if c.is_ascii_alphabetic() || c == '_' => {
                let nom = self.prendre_tant_que(|c| lettre(c) || (powershell && c == ':'));
                (nom, Prise::Entiere)
            }
            Some(c) if c.is_ascii_digit() || "@*#?-!$".contains(c) => {
                self.i += 1;
                (c.to_string(), Prise::Entiere)
            }
            Some(_) | None => {
                self.mot().ajouter("$", true);
                return Some(());
            }
        };
        // `$x[2,8]` et `$x:s/a/b/` sont des morceaux de la valeur, pour zsh.
        let morceau = match self.suivant() {
            Some('[') => true,
            Some(':') => self.c.get(self.i + 1).is_some_and(char::is_ascii_alphabetic),
            Some(_) | None => false,
        };
        // Sous PowerShell, `$F:notes` est le contenu d'un fichier.
        let fichier = powershell && nom.contains(':') && !nom.to_lowercase().starts_with("env:");
        if (morceau && !powershell && !accolades) || fichier {
            return None;
        }
        self.mot().ajouter_variable(nom, prise, cite);
        Some(())
    }

    /// `${nom}`, sa longueur (`${#nom}`), son début (`${nom%.txt}`) ou sa fin (`${nom##*/}`) ; le reste (`${x@P}`,
    /// `${!x}`, `${x:=…}`) se demande.
    fn entre_accolades(&self, dedans: &str) -> Option<(String, Prise)> {
        let nomme = |c: char| lettre(c) || (self.powershell && c == ':');
        if let Some(nom) = dedans.strip_prefix('#') {
            return (!nom.is_empty() && nom.chars().all(nomme)).then(|| ("#".to_owned(), Prise::Entiere));
        }
        let nom: String = dedans.chars().take_while(|c| nomme(*c)).collect();
        let suite = &dedans[nom.len()..];
        let prise = match suite.chars().next() {
            None => Prise::Entiere,
            _ if self.powershell || suite.contains(['$', '[', '\'', '"', '\\']) => return None,
            Some('%') => Prise::Debut,
            Some('#') => Prise::Fin,
            Some(_) => return None,
        };
        (!nom.is_empty()).then_some((nom, prise))
    }

    /// Après `>` : vers rien, ou vers un autre flux ; rien si elle écrit dans un fichier.
    fn redirection(&mut self) -> Option<()> {
        self.prendre_tant_que(|c| c == ' ');
        if self.suivant() == Some('&') {
            self.i += 1;
            let flux = self.prendre_tant_que(|c| c.is_ascii_digit());
            // `>&1x` : un fichier nommé « 1x ».
            let finie = self.suivant().is_none_or(|c| APRES_UNE_CIBLE.contains(&c) || c == '\r');
            return (!flux.is_empty() && finie).then_some(());
        }
        let cible = self.prendre_tant_que(|c| !APRES_UNE_CIBLE.contains(&c) && c != '\r');
        let vers_rien = if self.powershell {
            cible.eq_ignore_ascii_case("$null")
        } else {
            cible == "/dev/null"
        };
        vers_rien.then_some(())
    }
}

fn lettre(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

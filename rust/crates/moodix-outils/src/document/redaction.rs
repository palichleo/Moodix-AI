//! Le Markdown d'un document de texte, écrit au fil de sa lecture : titres, listes, paragraphes, tableaux, et les notes
//! et commentaires rendus à la fin. Un bloc par ligne ; un long paragraphe est coupé en plusieurs lignes, parce que
//! `read` ne montre que le début d'une ligne trop longue.

use super::Refus;

/// Le texte rendu, au plus : autant qu'un fichier de texte que `read` accepte.
pub(super) const MAX_TEXTE: usize = 10 * 1024 * 1024;
/// La longueur visée d'une ligne, sous celle où `read` la couperait (2000 caractères, numéro compris).
const LIGNE: usize = 1600;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Bloc {
    /// Un titre, de 1 (le plus haut) à 6, et son numéro quand il en a un.
    Titre(usize, String),
    /// Un élément de liste : son retrait et sa marque (`-`, `2.`, `a)`).
    Element(usize, String),
    Paragraphe,
}

/// Ce que dit une diapositive.
#[derive(Default)]
pub(super) struct Page {
    pub(super) titre: String,
    pub(super) corps: String,
    pub(super) notes: String,
}

#[derive(Default)]
struct Tableau {
    lignes: Vec<Vec<String>>,
    cellule: Option<String>,
    /// Les colonnes que la cellule ouverte couvre en plus de la sienne.
    en_plus: usize,
}

#[derive(Default)]
pub(super) struct Redaction {
    texte: String,
    /// Les tableaux ouverts, l'un dans l'autre.
    tableaux: Vec<Tableau>,
    /// La taille des cellules gardées, comptée avec le texte ; une cellule vide coûte aussi sa place.
    en_attente: usize,
}

impl Redaction {
    /// Une rédaction qui tiendra sur une ligne (`en_une_ligne`) : celle d'une cellule, où un tableau n'en est plus un.
    pub(super) fn d_une_ligne() -> Self {
        let mut redaction = Self::default();
        redaction.ouvrir_tableau();
        redaction.ouvrir_cellule();
        redaction
    }

    pub(super) fn en_une_ligne(mut self) -> String {
        let cellule = self.tableaux.pop().and_then(|tableau| tableau.cellule);
        let cellule = cellule.unwrap_or_default();
        let lignes: Vec<&str> = cellule.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        lignes.join(" ; ")
    }

    /// Ce qui s'écrit va-t-il dans une cellule ?
    pub(super) fn dans_un_tableau(&self) -> bool {
        !self.tableaux.is_empty()
    }

    /// Où en est le texte écrit.
    pub(super) fn place(&self) -> usize {
        self.texte.len()
    }

    /// Met chacun de ces paragraphes à sa place (`place`), du début à la fin.
    pub(super) fn inserer(&mut self, ajouts: &[(usize, String)]) -> Result<(), Refus> {
        let ecrit = std::mem::take(&mut self.texte);
        let mut pris = 0;
        for (place, texte) in ajouts {
            self.texte.push_str(&ecrit[pris..*place]);
            pris = *place;
            self.bloc(&Bloc::Paragraphe, texte)?;
        }
        self.texte.push_str(&ecrit[pris..]);
        self.mesurer()
    }

    /// Un bloc fini. Dans un tableau, il va dans sa cellule.
    pub(super) fn bloc(&mut self, bloc: &Bloc, texte: &str) -> Result<(), Refus> {
        let texte = texte.trim();
        if texte.is_empty() {
            return Ok(());
        }
        if self.texte.len() + self.en_attente + texte.len() > MAX_TEXTE {
            return Err(Refus::TropGros("its text exceeds 10 MB".into()));
        }
        let marque = match bloc {
            Bloc::Titre(_, numero) if numero.is_empty() => String::new(),
            Bloc::Titre(_, marque) | Bloc::Element(_, marque) => format!("{marque} "),
            Bloc::Paragraphe => String::new(),
        };
        if let Some(cellule) = self.tableaux.last_mut().and_then(|tableau| tableau.cellule.as_mut()) {
            if !cellule.is_empty() {
                cellule.push('\n');
            }
            cellule.push_str(&marque);
            cellule.push_str(texte);
            self.en_attente += marque.len() + texte.len() + 1;
            return Ok(());
        }
        match bloc {
            Bloc::Titre(niveau, _) => {
                self.separer();
                self.texte.push_str(&"#".repeat((*niveau).clamp(1, 6)));
                self.texte.push(' ');
                self.texte.push_str(&marque);
                // Un titre tient sur une ligne.
                self.texte.push_str(&texte.replace('\n', " "));
                self.texte.push('\n');
            }
            Bloc::Element(retrait, _) => {
                let retrait = "  ".repeat((*retrait).min(8));
                self.lignes(&format!("{retrait}{marque}"), &format!("{retrait}  "), texte);
            }
            Bloc::Paragraphe => self.lignes("", "", texte),
        }
        Ok(())
    }

    /// Un morceau déjà rédigé, recopié tel quel.
    pub(super) fn redige(&mut self, texte: &str) -> Result<(), Refus> {
        if self.texte.len() + texte.len() > MAX_TEXTE {
            return Err(Refus::TropGros("its text exceeds 10 MB".into()));
        }
        if !texte.is_empty() {
            self.texte.push_str(texte);
            self.texte.push('\n');
        }
        Ok(())
    }

    /// Une diapositive : son titre, son contenu, ses notes.
    pub(super) fn diapositive(&mut self, rang: usize, cachee: bool, page: &Page) -> Result<(), Refus> {
        let cachee = if cachee { " (hidden)" } else { "" };
        let deux_points = if page.titre.is_empty() { "" } else { ": " };
        self.bloc(
            &Bloc::Titre(2, String::new()),
            &format!("Slide {rang}{cachee}{deux_points}{}", page.titre),
        )?;
        self.redige(&page.corps)?;
        if !page.notes.is_empty() {
            self.redige("Speaker notes:")?;
            self.redige(&page.notes)?;
        }
        Ok(())
    }

    /// Une ligne vide avant ce qui suit, sauf au début.
    fn separer(&mut self) {
        if !self.texte.is_empty() && !self.texte.ends_with("\n\n") {
            self.texte.push('\n');
        }
    }

    fn lignes(&mut self, premiere: &str, suivantes: &str, texte: &str) {
        let mut debut = premiere;
        for ligne in texte.split('\n').flat_map(|ligne| morceaux(ligne, LIGNE)) {
            self.texte.push_str(debut);
            self.texte.push_str(ligne.trim_end());
            self.texte.push('\n');
            debut = suivantes;
        }
    }

    pub(super) fn ouvrir_tableau(&mut self) {
        self.tableaux.push(Tableau::default());
    }

    pub(super) fn ouvrir_ligne(&mut self) -> Result<(), Refus> {
        if let Some(tableau) = self.tableaux.last_mut() {
            tableau.lignes.push(Vec::new());
            self.en_attente += 32;
        }
        self.mesurer()
    }

    fn mesurer(&self) -> Result<(), Refus> {
        if self.texte.len() + self.en_attente > MAX_TEXTE {
            return Err(Refus::TropGros("its text exceeds 10 MB".into()));
        }
        Ok(())
    }

    pub(super) fn ouvrir_cellule(&mut self) {
        if let Some(tableau) = self.tableaux.last_mut() {
            tableau.cellule = Some(String::new());
            tableau.en_plus = 0;
        }
    }

    /// La cellule ouverte couvre `colonnes` colonnes : les suivantes restent à leur place.
    pub(super) fn etendre(&mut self, colonnes: usize) {
        if let Some(tableau) = self.tableaux.last_mut() {
            tableau.en_plus = colonnes.saturating_sub(1).min(64);
        }
    }

    pub(super) fn fermer_cellule(&mut self) -> Result<(), Refus> {
        if let Some(tableau) = self.tableaux.last_mut()
            && let Some(cellule) = tableau.cellule.take()
            && let Some(ligne) = tableau.lignes.last_mut()
        {
            ligne.push(cellule);
            ligne.resize(ligne.len() + tableau.en_plus, String::new());
            self.en_attente += 8 * (1 + tableau.en_plus);
        }
        self.mesurer()
    }

    pub(super) fn fermer_tableau(&mut self) -> Result<(), Refus> {
        let Some(mut tableau) = self.tableaux.pop() else {
            return Ok(());
        };
        tableau
            .lignes
            .retain(|ligne| ligne.iter().any(|cellule| !cellule.is_empty()));
        if !self.tableaux.is_empty() {
            // Dans la cellule d'un autre : ses lignes, sans en faire un tableau que Markdown ne sait pas imbriquer.
            let lignes: Vec<String> = tableau.lignes.iter().map(|ligne| ligne.join(" ; ")).collect();
            return self.bloc(&Bloc::Paragraphe, &lignes.join("\n"));
        }
        self.en_attente = 0;
        let colonnes = tableau.lignes.iter().map(Vec::len).max().unwrap_or_default();
        if colonnes == 0 {
            return Ok(());
        }
        self.separer();
        for (rang, ligne) in tableau.lignes.iter().enumerate() {
            let mut rendue = String::from("|");
            for colonne in 0..colonnes.min(ligne.len().max(1)) {
                rendue.push(' ');
                rendue.push_str(&en_cellule(ligne.get(colonne).map_or("", String::as_str)));
                rendue.push_str(" |");
            }
            self.lignes("", "", &rendue);
            if rang == 0 {
                self.texte.push_str(&format!("|{}\n", "---|".repeat(colonnes.min(200))));
            }
        }
        self.texte.push('\n');
        Ok(())
    }

    /// Une suite de remarques numérotées (notes, commentaires), à la fin.
    pub(super) fn remarques(&mut self, titre: &str, remarques: &[(String, impl AsRef<str>)]) -> Result<(), Refus> {
        if remarques.is_empty() {
            return Ok(());
        }
        self.bloc(&Bloc::Titre(2, String::new()), titre)?;
        for (marque, texte) in remarques {
            self.bloc(&Bloc::Paragraphe, &format!("[{marque}] {}", texte.as_ref().trim()))?;
        }
        Ok(())
    }

    /// Le texte fini, précédé de ce qu'il faut savoir pour le lire. Vide quand le document n'a pas de texte.
    pub(super) fn finir(self, avis: &[String]) -> String {
        let texte = self.texte.trim_end();
        if avis.is_empty() {
            return texte.to_owned();
        }
        let avis: Vec<String> = avis.iter().map(|avis| format!("[{avis}]")).collect();
        format!("{}\n\n{texte}", avis.join("\n")).trim_end().to_owned()
    }
}

/// Ce qu'il faut dire d'un document dont les modifications sont suivies ; rien quand il n'en a pas.
pub(super) fn suivi(supprimes: usize, ajoutes: usize) -> Option<String> {
    (supprimes + ajoutes > 0).then(|| {
        format!(
            "Tracked changes are shown as accepted: deletions left out ({supprimes}), insertions included ({ajoutes})."
        )
    })
}

/// Le texte d'une cellule de tableau Markdown, sur une ligne.
pub(super) fn en_cellule(texte: &str) -> String {
    texte
        .trim()
        .replace('|', "\\|")
        .replace("\r\n", "<br>")
        .replace(['\n', '\r'], "<br>")
}

/// `ligne` en morceaux de `max` caractères au plus, coupés à une espace quand il y en a une.
pub(super) fn morceaux(ligne: &str, max: usize) -> Vec<&str> {
    let mut trouves = Vec::new();
    let mut reste = ligne;
    while let Some((bout, _)) = reste.char_indices().nth(max) {
        let coupure = reste[..bout]
            .rfind(' ')
            .filter(|place| *place > 0)
            .map_or(bout, |place| place + 1);
        trouves.push(&reste[..coupure]);
        reste = &reste[coupure..];
    }
    trouves.push(reste);
    trouves
}

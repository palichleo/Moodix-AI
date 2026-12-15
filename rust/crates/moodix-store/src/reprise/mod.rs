//! La reprise de l'ancien dossier de Moodix (étape 2). Les règles, fixées ici avant le code :
//!
//! 1. L'ancien dossier n'est jamais modifié : il est lu, rien n'y est écrit, déplacé ni effacé. On peut reprendre
//!    deux fois le même dossier (dans une base neuve) et obtenir la même base.
//! 2. La reprise se fait dans une base neuve, en une transaction : réussie, la base est là ; ratée, il n'y a pas de
//!    base (le fichier en cours est retiré) et l'ancien dossier reste la seule source.
//! 3. Les fiches passent dans la base (conversations, prises, références, bobines, distribution, réglages,
//!    compteurs, corbeilles, journal) ; les médias (sorties, pièces jointes, références, vignettes, sons importés)
//!    sont copiés dans le nouveau dossier des données, jamais déplacés. Un média déjà là, de même empreinte,
//!    n'est pas recopié.
//! 4. Les messages sont repris dans leur forme JSON exacte : ce que l'ancien serveur relisait, le nouveau le
//!    relit à l'identique (clés dans leur ordre, textes au caractère près).
//! 5. Ce qui ne se lit pas (un fichier abîmé, une prise sans fichier) est écarté et compté, jamais deviné : le
//!    rapport de la reprise (table `reprises`) dit combien de chaque chose a été lu, repris, écarté, et pourquoi.
//!    La version précédente d'une conversation illisible (`conversation.json.prev`) est reprise comme
//!    l'ancien serveur l'aurait fait.
//! 6. Les clés d'API et les comptes (`*keys*`, `*account*`, `*token*`) vont dans le coffre du système, jamais
//!    dans la base ; sans coffre, dans le repli décrit par rust/ARCHITECTURE.md (« Clés d'API »), et le rapport
//!    le dit.
//! 7. Les numéros des prises et les compteurs des projets sont gardés tels quels : « PRISE 32 » reste la prise 32.

// Les fiches des références, des bobines, de la Distribution et des vignettes : pour chacune, les médias à copier
// (avant la transaction) et les fiches à écrire (dedans). Le cadre qui les appelle, dans l'ordre réglages, projets,
// conversations, prises, références, bobines, Distribution (puis vignettes), vient avec les conversations et les prises.
pub mod bobines;
pub mod distribution;
pub mod references;
pub mod vignettes;

use std::path::PathBuf;

/// Un média à copier de l'ancien dossier vers le nouveau dossier des données.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Copie {
    pub de: PathBuf,
    pub vers: PathBuf,
}

/// Ce que la reprise a lu, repris et écarté, par partie. Forme minimale, en attendant le cadre de la reprise
/// (même nom, mêmes méthodes) qui la remplace.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Rapport {
    pub comptes: Vec<(&'static str, &'static str, u64)>,
    pub ecarts: Vec<(&'static str, String)>,
}

impl Rapport {
    /// Ajoute `n` à ce qui est compté de `quoi` dans `partie`.
    pub fn compter(&mut self, partie: &'static str, quoi: &'static str, n: u64) {
        match self
            .comptes
            .iter_mut()
            .find(|(sienne, son_quoi, _)| *sienne == partie && *son_quoi == quoi)
        {
            Some(compte) => compte.2 += n,
            None => self.comptes.push((partie, quoi, n)),
        }
    }

    /// Dit ce qui est écarté de `partie`, et pourquoi.
    pub fn ecarter(&mut self, partie: &'static str, raison: impl Into<String>) {
        self.ecarts.push((partie, raison.into()));
    }

    /// Le compte de `quoi` dans `partie`.
    pub fn compte(&self, partie: &str, quoi: &str) -> u64 {
        self.comptes
            .iter()
            .find(|(sienne, son_quoi, _)| *sienne == partie && *son_quoi == quoi)
            .map_or(0, |compte| compte.2)
    }
}

/// Les noms des entrées d'un dossier de l'ancien dossier (vide s'il n'existe pas), triés.
pub(crate) fn entrees(dossier: &std::path::Path) -> std::io::Result<Vec<(String, std::fs::FileType)>> {
    let lues = match std::fs::read_dir(dossier) {
        Ok(lues) => lues,
        Err(erreur) if erreur.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(erreur) => return Err(erreur),
    };
    let mut entrees = Vec::new();
    for entree in lues {
        let entree = entree?;
        // Le type de l'entrée elle-même : un lien n'est jamais suivi.
        entrees.push((entree.file_name().to_string_lossy().into_owned(), entree.file_type()?));
    }
    entrees.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(entrees)
}

#[cfg(test)]
mod essais;

//! Ce que les bobines d'avant le format 18 doivent encore à leur projet : leurs sons apportés de l'ordinateur, rangés
//! projet par projet, alors qu'il n'y a plus qu'un dossier (`axolithe_media::sons::d_avant`).

use axolithe_core::Probleme;
use rusqlite::params;

use crate::{Base, Sql};

/// Un son dont le nom est déjà celui d'un autre : les bobines de `projet` le disent `vers`, et plus `de`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SonRenomme {
    pub projet: String,
    pub de: String,
    pub vers: String,
}

/// Les bobines d'avant nomment leurs sons comme ils s'appellent dans le dossier commun, celles de la corbeille et des
/// Archives comprises, tout ou rien ; un texte illisible reste tel quel. Fait une fois : une bobine changée depuis nomme
/// déjà les siens.
pub async fn nommer_les_sons(base: &Base, renommes: Vec<SonRenomme>) -> Result<(), Probleme> {
    base.faire(move |connexion| {
        let transaction = connexion.transaction().sql()?;
        for SonRenomme { projet, de, vers } in &renommes {
            transaction
                .execute(
                    "UPDATE bobines SET texte = replace(texte, ?2, ?3) WHERE json_valid(texte) \
                     AND id IN (SELECT bobine FROM bobines_d_avant WHERE projet = ?1)",
                    params![projet, de, vers],
                )
                .sql()?;
        }
        transaction.execute("DELETE FROM bobines_d_avant", []).sql()?;
        transaction.commit().sql()
    })
    .await
}

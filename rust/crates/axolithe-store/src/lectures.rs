//! La même question posée à chaque fichier (format 14) : de quoi ne rien oublier et ne rien relire. Chaque réponse est écrite dès
//! qu'elle est là ; ce que la page montre et le tableau se font de ces lignes, jamais d'un compte gardé à côté.

use std::path::{Path, PathBuf};

use axolithe_core::textes::{Raison, texte};
use axolithe_core::{Code, Probleme};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};

use crate::effacement::{Quoi, Reste};
use crate::{Sql, arrivees, instants};

/// Le dossier des tableaux, dans celui de la conversation.
pub const DOSSIER: &str = "lectures";
/// La colonne d'une lecture qui n'en demande aucune : une courte réponse par fichier.
pub const REPONSE: &str = "answer";

/// Des états et leur mot dans la base.
macro_rules! etats {
    ($(#[$dit:meta])* $nom:ident { $($cas:ident => $mot:literal,)* }) => {
        $(#[$dit])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq)]
        pub enum $nom { $($cas,)* }

        impl $nom {
            pub fn mot(self) -> &'static str {
                match self { $($nom::$cas => $mot,)* }
            }

            fn lu(mot: &str) -> Option<$nom> {
                match mot { $($mot => Some($nom::$cas),)* _ => None }
            }
        }
    };
}

etats! { Etat { EnCours => "en-cours", Pause => "pause", Finie => "finie", Arretee => "arretee", } }
etats! {
    /// `Ecarte` : su illisible avant de commencer (une photo) ; `Illisible` : on l'a su en le lisant.
    EtatFichier { Attend => "attend", Lu => "lu", Illisible => "illisible", Ecarte => "ecarte", }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lecture {
    pub conversation: String,
    pub numero: u32,
    pub question: String,
    pub colonnes: Vec<String>,
    /// Le plus petit dossier qui contient tous les fichiers, et celui du Workspace.
    pub dossier: String,
    pub racine: Option<String>,
    /// Le service en ligne où l'utilisateur a accepté que les fichiers partent.
    pub service: Option<String>,
    pub etat: Etat,
    /// Pourquoi elle s'est mise en pause d'elle-même.
    pub raison: String,
    /// Le temps passé à lire, sans les attentes.
    pub ms: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Fichier {
    pub rang: u32,
    pub chemin: String,
    pub etat: EtatFichier,
    /// Une valeur par colonne, et les rangs de celles que le fichier n'écrit pas telles quelles.
    pub valeurs: Vec<Value>,
    pub absentes: Vec<usize>,
    /// Pourquoi il n'est pas lu, ou pas entier ; vide : il l'est.
    pub raison: Raison,
}

impl Fichier {
    /// Un fichier à lire, ou `ecarte` avec sa raison.
    pub fn nouveau(rang: u32, chemin: String, ecarte: Option<Raison>) -> Self {
        let etat = if ecarte.is_some() {
            EtatFichier::Ecarte
        } else {
            EtatFichier::Attend
        };
        Fichier {
            rang,
            chemin,
            etat,
            valeurs: Vec::new(),
            absentes: Vec::new(),
            raison: ecarte.unwrap_or_default(),
        }
    }
}

impl Lecture {
    /// Le chemin d'un fichier tel que `read` le prend et qu'on le montre : depuis le Workspace quand il y est.
    pub fn affiche(&self, chemin: &str) -> String {
        let entier = Path::new(chemin);
        let dedans = self.racine.as_ref().and_then(|racine| entier.strip_prefix(racine).ok());
        dedans.unwrap_or(entier).to_string_lossy().replace('\\', "/")
    }
}

/// Les noms des valeurs d'une lecture.
pub fn cles(colonnes: &[String]) -> Vec<&str> {
    match colonnes {
        [] => vec![REPONSE],
        colonnes => colonnes.iter().map(String::as_str).collect(),
    }
}

/// Une lecture commence, avec tous ses fichiers : son numéro dans sa conversation. (`neuve.numero` n'est pas lu.)
pub fn commencer(connexion: &mut Connection, neuve: &Lecture, fichiers: &[Fichier]) -> Result<u32, Probleme> {
    let transaction = connexion.transaction().sql()?;
    let numero: u32 = transaction
        .query_row(
            "INSERT INTO lectures (conversation, numero, question, colonnes, dossier, racine, service, commencee_le) \
             SELECT ?1, COALESCE(MAX(numero), 0) + 1, ?2, ?3, ?4, ?5, ?6, ?7 FROM lectures WHERE conversation = ?1 \
             RETURNING numero",
            params![
                neuve.conversation,
                neuve.question,
                json!(neuve.colonnes).to_string(),
                neuve.dossier,
                neuve.racine,
                neuve.service,
                instants::maintenant()
            ],
            |ligne| ligne.get(0),
        )
        .sql()?;
    for un in fichiers {
        let mut ajout = transaction
            .prepare_cached(
                "INSERT INTO fichiers_lus (conversation, numero, rang, chemin, etat, note, remarque) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .sql()?;
        let (note, remarque) = (&un.raison.au_modele, &un.raison.a_l_utilisateur);
        let valeurs = params![
            neuve.conversation,
            numero,
            un.rang,
            un.chemin,
            un.etat.mot(),
            note,
            remarque
        ];
        ajout.execute(valeurs).sql()?;
    }
    transaction.commit().sql()?;
    Ok(numero)
}

/// Celles de `conversation`, la plus ancienne d'abord.
pub fn liste(connexion: &Connection, conversation: &str) -> Result<Vec<Lecture>, Probleme> {
    let mut requete = connexion
        .prepare_cached(
            "SELECT conversation, numero, question, colonnes, dossier, racine, service, etat, raison, ms FROM lectures \
             WHERE conversation = ?1 ORDER BY numero",
        )
        .sql()?;
    let lignes = requete.query_map(params![conversation], |ligne| {
        let (colonnes, etat): (String, String) = (ligne.get(3)?, ligne.get(7)?);
        Ok(Lecture {
            conversation: ligne.get(0)?,
            numero: ligne.get(1)?,
            question: ligne.get(2)?,
            colonnes: serde_json::from_str(&colonnes).unwrap_or_default(),
            dossier: ligne.get(4)?,
            racine: ligne.get(5)?,
            service: ligne.get(6)?,
            etat: Etat::lu(&etat).unwrap_or(Etat::Pause),
            raison: ligne.get(8)?,
            ms: ligne.get(9)?,
        })
    });
    lignes.sql()?.collect::<rusqlite::Result<Vec<_>>>().sql()
}

/// La lecture `numero` et ses fichiers, dans leur ordre.
pub fn lire(
    connexion: &Connection,
    conversation: &str,
    numero: u32,
) -> Result<Option<(Lecture, Vec<Fichier>)>, Probleme> {
    let siennes = liste(connexion, conversation)?;
    let Some(lecture) = siennes.into_iter().find(|une| une.numero == numero) else {
        return Ok(None);
    };
    let mut requete = connexion
        .prepare_cached(
            "SELECT rang, chemin, etat, valeurs, absentes, note, remarque FROM fichiers_lus \
             WHERE conversation = ?1 AND numero = ?2 ORDER BY rang",
        )
        .sql()?;
    let lignes = requete.query_map(params![conversation, numero], |ligne| {
        let (etat, valeurs, absentes): (String, String, String) = (ligne.get(2)?, ligne.get(3)?, ligne.get(4)?);
        Ok(Fichier {
            rang: ligne.get(0)?,
            chemin: ligne.get(1)?,
            etat: EtatFichier::lu(&etat).unwrap_or(EtatFichier::Attend),
            valeurs: serde_json::from_str(&valeurs).unwrap_or_default(),
            absentes: serde_json::from_str(&absentes).unwrap_or_default(),
            raison: Raison {
                au_modele: ligne.get(5)?,
                a_l_utilisateur: ligne.get(6)?,
            },
        })
    });
    let fichiers = lignes.sql()?.collect::<rusqlite::Result<Vec<_>>>().sql()?;
    Ok(Some((lecture, fichiers)))
}

/// Un fichier a sa réponse, ou sa raison de ne pas en avoir ; `ms` : le temps qu'il a pris de plus. Faux : la lecture n'existe
/// plus.
pub fn repondre(connexion: &mut Connection, lecture: &Lecture, lu: &Fichier, ms: i64) -> Result<bool, Probleme> {
    let (valeurs, absentes) = (json!(lu.valeurs).to_string(), json!(lu.absentes).to_string());
    let transaction = connexion.transaction().sql()?;
    transaction
        .execute(
            "UPDATE fichiers_lus SET etat = ?4, valeurs = ?5, absentes = ?6, note = ?7, remarque = ?8 \
             WHERE conversation = ?1 AND numero = ?2 AND rang = ?3",
            params![
                lecture.conversation,
                lecture.numero,
                lu.rang,
                lu.etat.mot(),
                valeurs,
                absentes,
                lu.raison.au_modele,
                lu.raison.a_l_utilisateur
            ],
        )
        .sql()?;
    let existe = transaction
        .execute(
            "UPDATE lectures SET ms = ms + ?3 WHERE conversation = ?1 AND numero = ?2",
            params![lecture.conversation, lecture.numero, ms],
        )
        .sql()?;
    transaction.commit().sql()?;
    Ok(existe > 0)
}

/// Passe la lecture `numero` à `vers`, si elle est dans l'un des états `de` ; faux : un autre geste est passé avant. `avis` : ce
/// que sa conversation en apprend, dans la même écriture ; une lecture finie rappelle le modèle, une arrêtée non.
pub fn passer(
    connexion: &mut Connection,
    (conversation, numero): (&str, u32),
    de: &[Etat],
    (vers, raison): (Etat, &str),
    avis: Option<&str>,
) -> Result<bool, Probleme> {
    let transaction = connexion.transaction().sql()?;
    let etat: Option<String> = transaction
        .query_row(
            "SELECT etat FROM lectures WHERE conversation = ?1 AND numero = ?2",
            params![conversation, numero],
            |ligne| ligne.get(0),
        )
        .optional()
        .sql()?;
    if !etat.is_some_and(|etat| de.iter().any(|un| un.mot() == etat)) {
        return Ok(false);
    }
    transaction
        .execute(
            "UPDATE lectures SET etat = ?3, raison = ?4 WHERE conversation = ?1 AND numero = ?2",
            params![conversation, numero, vers.mot(), raison],
        )
        .sql()?;
    if let Some(avis) = avis {
        arrivees::deposer_un_avis(&transaction, conversation, numero, avis, vers == Etat::Finie)?;
    }
    transaction.commit().sql()?;
    Ok(true)
}

/// Le début de ce que l'outil répond d'une lecture commencée : son numéro ; rien pour tout autre message.
fn commencee(message: &Value) -> Option<u32> {
    let dit = message.get("content").filter(|_| message["role"] == "tool")?.as_str()?;
    dit.strip_prefix("Reading ")?.split_once(" has started")?.0.parse().ok()
}

/// La conversation s'enregistre sans des messages d'avant (« Régénérer », « Modifier ») : une lecture dont l'appel part avec eux
/// n'a plus de bloc à l'écran, et part aussi ; le serveur l'arrête (`routes::lectures`). Ses tableaux, à effacer.
pub(crate) fn suivre_la_conversation(
    connexion: &Connection,
    conversation: &str,
    avant: &[Value],
    apres: &[Value],
) -> Result<Vec<Reste>, Probleme> {
    let restent: Vec<u32> = apres.iter().filter_map(commencee).collect();
    let mut restes = Vec::new();
    for numero in avant.iter().filter_map(commencee) {
        if restent.contains(&numero) {
            continue;
        }
        connexion
            .execute(
                "DELETE FROM lectures WHERE conversation = ?1 AND numero = ?2",
                params![conversation, numero],
            )
            .sql()?;
        arrivees::oublier_l_avis(connexion, conversation, &numero.to_string(), "<axolithe_reading ")?;
        restes.extend([false, true].map(|a_ouvrir| Reste {
            conversation: conversation.to_owned(),
            quoi: Quoi::Fichier(format!("{DOSSIER}/{}", nom_du_tableau(numero, a_ouvrir))),
        }));
    }
    Ok(restes)
}

/// Celles qui avançaient sont en pause : au lancement, ou quand `conversation` part à la corbeille. Rien ne reprend sans un clic.
pub fn mettre_en_pause(connexion: &Connection, conversation: Option<&str>) -> Result<usize, Probleme> {
    connexion
        .execute(
            "UPDATE lectures SET etat = 'pause' WHERE etat = 'en-cours' AND (?1 IS NULL OR conversation = ?1)",
            params![conversation],
        )
        .sql()
}

/// Oublie celles de `conversation` (effacée pour de bon) ; leurs tableaux partent avec son dossier.
pub fn vider(connexion: &Connection, conversation: &str) -> Result<(), Probleme> {
    connexion
        .execute("DELETE FROM lectures WHERE conversation = ?1", params![conversation])
        .sql()?;
    Ok(())
}

/// Ce que la page en lit. `etats` : un signe par fichier, dans l'ordre (`.` attend, `o` lu, `?` lu mais une valeur au moins n'est
/// pas écrite telle quelle, `x` illisible) ; ceux qu'on savait illisibles avant de commencer sont comptés à part.
pub fn vue(lecture: &Lecture, fichiers: &[Fichier]) -> Value {
    let signe = |un: &Fichier| match un.etat {
        EtatFichier::Attend => Some('.'),
        EtatFichier::Lu => Some(if un.absentes.is_empty() { 'o' } else { '?' }),
        EtatFichier::Illisible => Some('x'),
        EtatFichier::Ecarte => None,
    };
    let etats: String = fichiers.iter().filter_map(signe).collect();
    let restent = etats.matches('.').count();
    let faits = etats.len() - restent;
    let nom = Path::new(&lecture.dossier)
        .file_name()
        .unwrap_or(lecture.dossier.as_ref());
    json!({
        "conversation": lecture.conversation,
        "numero": lecture.numero,
        "etat": lecture.etat.mot(),
        "raison": lecture.raison,
        "dossier": nom.to_string_lossy(),
        "total": etats.len(),
        "faits": faits,
        "ecartes": fichiers.len() - etats.len(),
        "etats": etats,
        "ms": lecture.ms,
        // Au rythme de ce qui est lu ; rien tant qu'aucun fichier ne l'est.
        "resteMs": (faits > 0).then(|| (lecture.ms as f64 / faits as f64 * restent as f64).round() as i64),
    })
}

/// Comment un tableau s'écrit : ce qui sépare ses cases, la décimale de ses nombres, et pour qui sont ses mots.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ecriture {
    pub separateur: char,
    pub decimale: char,
    pub a_l_utilisateur: bool,
}

/// Le tableau que le modèle, `grep` et une commande lisent : le même sur tous les ordinateurs.
pub const DU_MODELE: Ecriture = Ecriture {
    separateur: ',',
    decimale: '.',
    a_l_utilisateur: false,
};

/// Le tableau de la lecture `numero` ; rien si ce n'est pas un identifiant. Celui que l'utilisateur ouvre (`a_ouvrir`) est à
/// part : son tableur tient le fichier tant qu'il est ouvert, et la fin de la lecture ne pourrait plus écrire l'autre.
pub fn tableau(historique: &Path, conversation: &str, numero: u32, a_ouvrir: bool) -> Option<PathBuf> {
    let sien = crate::js::est_uuid(conversation).then(|| crate::conversations::dossier(historique, conversation))?;
    Some(sien.join(DOSSIER).join(nom_du_tableau(numero, a_ouvrir)))
}

fn nom_du_tableau(numero: u32, a_ouvrir: bool) -> String {
    format!("{numero}{}.csv", if a_ouvrir { "-tableur" } else { "" })
}

/// Une valeur telle qu'on l'écrit : un texte sans ses guillemets, rien pour ce que le fichier ne dit pas.
pub fn ecrite(valeur: &Value) -> String {
    match valeur {
        Value::Null => String::new(),
        Value::String(texte) => texte.clone(),
        Value::Bool(_) | Value::Number(_) | Value::Array(_) | Value::Object(_) => valeur.to_string(),
    }
}

/// Une case du tableau : jamais une formule pour le tableur qui l'ouvrirait, son texte vient d'un fichier quelconque.
fn case(valeur: &str, separateur: char) -> String {
    let formule = valeur.starts_with(['=', '+', '-', '@', '\t', '\r']) && valeur.contains(char::is_alphabetic);
    let valeur = format!("{}{valeur}", if formule { "'" } else { "" });
    if valeur.contains(['"', separateur, '\n', '\r']) {
        format!("\"{}\"", valeur.replace('"', "\"\""))
    } else {
        valeur
    }
}

/// Le tableau, en CSV : le fichier, une colonne par valeur, celles que le fichier n'écrit pas telles quelles, et ce qui n'a pas
/// été lu. Une ligne par fichier, dans leur ordre. Un texte y reste tel quel : seuls les nombres prennent la décimale.
pub fn csv(lecture: &Lecture, fichiers: &[Fichier], ecriture: Ecriture) -> String {
    let Ecriture {
        separateur,
        decimale,
        a_l_utilisateur,
    } = ecriture;
    let cles = cles(&lecture.colonnes);
    let mot = |au_modele: &str, code| {
        if a_l_utilisateur {
            texte(code, &[])
        } else {
            au_modele.to_string()
        }
    };
    let ligne = |chemin: &str, valeurs: Vec<String>, absentes: &str, note: &str| {
        let cases = [chemin]
            .into_iter()
            .chain(valeurs.iter().map(String::as_str))
            .chain([absentes, note]);
        let cases: Vec<String> = cases.map(|une| case(une, separateur)).collect();
        cases.join(&separateur.to_string()) + "\n"
    };
    let ecrite = |valeur: &Value| match valeur {
        Value::Number(nombre) => nombre.to_string().replace('.', &decimale.to_string()),
        Value::Null | Value::Bool(_) | Value::String(_) | Value::Array(_) | Value::Object(_) => ecrite(valeur),
    };
    let titres = match lecture.colonnes.is_empty() {
        true => vec![mot(REPONSE, Code::LectureTitreReponse)],
        false => lecture.colonnes.clone(),
    };
    let mut tableau = ligne(
        &mot("file", Code::LectureTitreFichier),
        titres,
        &mot("not_found", Code::LectureTitreAVerifier),
        &mot("note", Code::LectureTitreRemarque),
    );
    let pas_encore = mot("not read yet", Code::LecturePasEncore);
    for un in fichiers {
        let valeurs = (0..cles.len())
            .map(|rang| un.valeurs.get(rang).map_or(String::new(), &ecrite))
            .collect();
        let absentes: Vec<&str> = un.absentes.iter().filter_map(|rang| cles.get(*rang).copied()).collect();
        let note = if un.etat == EtatFichier::Attend {
            &pas_encore
        } else if a_l_utilisateur {
            &un.raison.a_l_utilisateur
        } else {
            &un.raison.au_modele
        };
        tableau += &ligne(&lecture.affiche(&un.chemin), valeurs, &absentes.join("; "), note);
    }
    tableau
}

#[cfg(test)]
mod essais;

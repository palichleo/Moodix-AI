use std::sync::Mutex;

use axolithe_core::Annulation;

use super::*;
use crate::{Accord, Boite, Workspace};

/// Une recherche qui rend toujours la même chose, et un accord qui note ce qu'on lui demande.
struct Fausse;

impl Anciennes for Fausse {
    fn chercher(&self, mots: String) -> BoxFuture<'_, Result<Trouve, Echec>> {
        let trouve = Trouve {
            texte: format!("trouvé : {mots}"),
            vue: json!({"conversations": []}),
            titre: String::new(),
        };
        Box::pin(async { Ok(trouve) })
    }
    fn ouvrir(&self, numero: i64) -> BoxFuture<'_, Result<Option<Trouve>, Echec>> {
        let trouve = (numero == 42).then(|| Trouve {
            texte: "lu".into(),
            vue: Value::Null,
            titre: "Le logo".into(),
        });
        Box::pin(async { Ok(trouve) })
    }
}

struct Note(bool, Mutex<Vec<(Genre, String)>>);

impl Accord for Note {
    fn demander<'a>(&'a self, demande: &'a Demande) -> BoxFuture<'a, bool> {
        self.1.lock().unwrap().push((demande.genre, demande.detail.clone()));
        Box::pin(async { self.0 })
    }
}

fn boite() -> Boite {
    let limites = Limites {
        octets: 8 * 1024,
        dossier: None,
    };
    let workspace = Workspace::aucun(&std::env::temp_dir()).unwrap();
    Boite::new(
        std::sync::Arc::new(workspace),
        vec![Box::new(Rappeler::new(Box::new(Fausse), limites))],
    )
}

async fn appeler(boite: &Boite, accord: &Note, arguments: Value) -> String {
    let contexte = Contexte {
        accord,
        annulation: &Annulation::new(),
        lanceur: None,
        messager: None,
        ecoute: None,
        temoin: None,
    };
    boite
        .appeler(NOM, &arguments.to_string(), &contexte)
        .await
        .unwrap()
        .rendu
        .en_texte()
}

/// À l'octet près le texte mesuré le 25/12 (`memoire-textes.md`, § 4), l'ordre des clés compris.
#[test]
fn le_modele_lit_le_texte_mesure() {
    assert_eq!(
        boite().pour_le_modele()[0].to_string(),
        r#"{"type":"function","function":{"name":"recall","description":"Search what was said with this user in earlier conversations. Use it as soon as the user refers to something you cannot see here: something you made, said or decided together before. Returns short dated passages, each with a number. If none is about it, try other words once, then say you did not find it: never guess.","parameters":{"type":"object","additionalProperties":false,"properties":{"words":{"type":"array","items":{"type":"string"},"description":"About 10 single words the user or you may have written then: the names of things, their synonyms, what the subject is usually called. All are looked for at once; a word that is not there costs nothing."},"open":{"type":"integer","description":"The number of a passage, to read its whole conversation."}}}}}"#
    );
}

#[tokio::test]
async fn l_accord_se_demande_une_fois_par_reponse_et_un_numero_inconnu_ne_demande_rien() {
    let (boite, oui) = (boite(), Note(true, Mutex::default()));
    assert_eq!(appeler(&boite, &oui, json!({"open": 7})).await, INCONNU);
    assert_eq!(
        appeler(&boite, &oui, json!({"words": ["logo", "lampe"]})).await,
        "trouvé : logo lampe"
    );
    assert_eq!(appeler(&boite, &oui, json!({"open": "42"})).await, "lu");
    let demandes = oui.1.lock().unwrap().clone();
    assert_eq!(
        demandes,
        [(Genre::Conversations { ouvre: false }, "logo lampe".to_string())]
    );
}

#[tokio::test]
async fn refuse_rien_n_est_rendu_et_l_appel_suivant_redemande() {
    let (boite, non) = (boite(), Note(false, Mutex::default()));
    for _ in 0..2 {
        let lu = appeler(&boite, &non, json!({"open": 42})).await;
        assert_eq!(
            lu,
            "Error: the user did not allow this recall call (read). Do not retry it unchanged."
        );
    }
    let nommee = (Genre::Conversations { ouvre: true }, "Le logo".to_string());
    assert_eq!(*non.1.lock().unwrap(), [nommee.clone(), nommee]);
}

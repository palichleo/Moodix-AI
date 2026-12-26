//! Ce qu'un tour dit sur le fil (`tour`) : une liste fermée. La page lit `{id, conversationId, quoi, …}` ; `quoi` est
//! l'étiquette de chaque événement, ses champs suivent.

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::tour::EtatTour;
use axolithe_core::evenements::{Fil, Genre};

/// Un événement d'un tour.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "quoi", rename_all = "kebab-case", deny_unknown_fields)]
pub enum EvenementTour {
    /// Le tour change d'état ; sa vue entière.
    Etat { etat: EtatTour, tour: Value },
    /// L'étape en cours change pendant que le modèle répond (il écrit un appel d'outil) ; la vue du tour entière.
    Etape { tour: Value },
    /// Un morceau du modèle, tel que `/api/chat` le relayait.
    Morceau { morceau: Value },
    /// Le modèle se charge ; `apres` : il revient de la carte après une création.
    AttendModele {
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        apres: bool,
    },
    /// Des références retirées pour la liste du modèle (`{label, name}`).
    ReferencesRetirees { references: Vec<Value> },
    /// Les mots montrés remplacés (un appel écrit en texte, les mots au-dessus d'une carte).
    Texte { texte: String },
    /// Le tour finit sans un mot.
    Silence {},
    /// La demande refaite sans réflexion.
    Redemande { note: String },
    /// La réponse est écrite ; sa ligne et la raison de sa fin.
    FinDeReponse { note: String, fin: String },
    /// Un appel du modèle, lu (`local_tool_request`).
    Appel { demande: Value },
    /// Un film confié à la Bobine : la demande, le résultat gardé, les mots d'Axolithe.
    Film { demande: Value, garde: Value, mots: Value },
    /// Un plan du film que cet appel a demandé, écrit en entier et gardé dans sa bobine : `rang`, sa place à partir de 1.
    FilmPlan {
        appel: String,
        bobine: Value,
        rang: usize,
        plan: Value,
    },
    /// Le film est écrit (`complet`), ou coupé en chemin. `enFile` : ses plans partis dans la file (« Tout autoriser ») ;
    /// `retenu` : pourquoi ils n'ont pas pu y aller.
    FilmEcrit {
        appel: String,
        bobine: Value,
        total: usize,
        complet: bool,
        #[serde(rename = "enFile")]
        en_file: usize,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        retenu: Option<String>,
    },
    /// Un nouveau bloc de la réponse ; la ligne du bloc d'avant.
    Suite { note: String },
    /// La ligne sous le bloc.
    Note { note: String },
    /// Une vidéo jamais montrée : Axolithe écrit d'abord ses mots (ce qu'il avait écrit avec l'appel).
    Plan { avant: String },
    /// Une proposition refusée ; sa question, s'il y en avait une.
    Refusee { question: String },
    /// Le tour finit sans les mots d'Axolithe après sa création ; `nouvelle` : dans un nouveau bloc.
    FinDiscrete { texte: String, nouvelle: bool },
    /// Une proposition à montrer et à décider.
    Proposition { demande: Value },
    /// Ce que la commande de l'appel `appel` vient d'écrire, pendant qu'elle tourne : à la suite de la fois d'avant.
    Sortie { appel: String, texte: String },
    /// Une phrase pour l'utilisateur, hors du message (`notice`).
    Avertir { message: String },
    /// L'image d'un personnage à vérifier dans le Studio (sa fiche) : « OK », « Autre image », « Annuler ».
    VerifierPersonnage { fiche: Value },
    /// Le tour finit sur ce que l'application a fait, sans un mot d'Axolithe (le remplacement d'un personnage).
    Complet {},
    /// Des messages écrits pendant la réponse partent au modèle (la boîte d'arrivée) : la page les montre à la suite.
    /// `bilan` : celui du bloc qu'ils finissent ; rien quand Axolithe n'y a encore rien gardé, ils passent au-dessus de lui.
    Livres {
        arrivees: Vec<Value>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bilan: Option<Value>,
    },
    /// Un sous-agent de cette réponse démarre : l'appel `task` qui l'a lancé, sa conversation (dont la page suit le tour),
    /// son nom et son genre.
    SousAgent {
        appel: String,
        conversation: String,
        nom: String,
        genre: String,
    },
    /// Un sous-agent de cette réponse écrit à la conversation principale (`send_message`) : la page le montre aussitôt.
    MessageDuSousAgent {
        qui: String,
        conversation: String,
        texte: String,
    },
}

impl EvenementTour {
    /// Le JSON que la page lit : `{id, conversationId, quoi, …}`.
    pub fn json(&self, tour: &str, conversation: &str) -> Value {
        let mut objet = Map::new();
        objet.insert("id".into(), json!(tour));
        objet.insert("conversationId".into(), json!(conversation));
        if let Ok(Value::Object(champs)) = serde_json::to_value(self) {
            objet.extend(champs);
        }
        Value::Object(objet)
    }
}

/// Dit un événement d'un tour sur le fil.
pub fn publier(fil: &Arc<Fil>, tour: &str, conversation: &str, evenement: &EvenementTour) {
    fil.publier(Genre::Tour, evenement.json(tour, conversation));
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Chaque événement, et le JSON que la page en recevait.
    #[test]
    fn chaque_evenement_dit_ce_que_la_page_lisait() {
        let vus = [
            (
                EvenementTour::Etat {
                    etat: EtatTour::Attente,
                    tour: json!({"id": "t"}),
                },
                json!({"quoi": "etat", "etat": "attente", "tour": {"id": "t"}}),
            ),
            (
                EvenementTour::Etape {
                    tour: json!({"id": "t"}),
                },
                json!({"quoi": "etape", "tour": {"id": "t"}}),
            ),
            (
                EvenementTour::Morceau {
                    morceau: json!({"choices": []}),
                },
                json!({"quoi": "morceau", "morceau": {"choices": []}}),
            ),
            (
                EvenementTour::AttendModele { apres: false },
                json!({"quoi": "attend-modele"}),
            ),
            (
                EvenementTour::AttendModele { apres: true },
                json!({"quoi": "attend-modele", "apres": true}),
            ),
            (
                EvenementTour::ReferencesRetirees {
                    references: vec![json!({"label": "#ref1", "name": "a"})],
                },
                json!({"quoi": "references-retirees", "references": [{"label": "#ref1", "name": "a"}]}),
            ),
            (
                EvenementTour::Texte { texte: "mots".into() },
                json!({"quoi": "texte", "texte": "mots"}),
            ),
            (EvenementTour::Silence {}, json!({"quoi": "silence"})),
            (
                EvenementTour::Redemande { note: "n".into() },
                json!({"quoi": "redemande", "note": "n"}),
            ),
            (
                EvenementTour::FinDeReponse {
                    note: String::new(),
                    fin: "stop".into(),
                },
                json!({"quoi": "fin-de-reponse", "note": "", "fin": "stop"}),
            ),
            (
                EvenementTour::Appel {
                    demande: json!({"kind": "film"}),
                },
                json!({"quoi": "appel", "demande": {"kind": "film"}}),
            ),
            (
                EvenementTour::Film {
                    demande: json!({}),
                    garde: Value::Null,
                    mots: json!("m"),
                },
                json!({"quoi": "film", "demande": {}, "garde": null, "mots": "m"}),
            ),
            (
                EvenementTour::FilmPlan {
                    appel: "a".into(),
                    bobine: json!({"id": "b"}),
                    rang: 1,
                    plan: json!({"id": "p"}),
                },
                json!({"quoi": "film-plan", "appel": "a", "bobine": {"id": "b"}, "rang": 1, "plan": {"id": "p"}}),
            ),
            (
                EvenementTour::FilmEcrit {
                    appel: "a".into(),
                    bobine: json!({"id": "b"}),
                    total: 3,
                    complet: true,
                    en_file: 3,
                    retenu: None,
                },
                json!({"quoi": "film-ecrit", "appel": "a", "bobine": {"id": "b"}, "total": 3, "complet": true, "enFile": 3}),
            ),
            (
                EvenementTour::Suite { note: "n".into() },
                json!({"quoi": "suite", "note": "n"}),
            ),
            (
                EvenementTour::Note { note: "n".into() },
                json!({"quoi": "note", "note": "n"}),
            ),
            (
                EvenementTour::Plan { avant: "a".into() },
                json!({"quoi": "plan", "avant": "a"}),
            ),
            (
                EvenementTour::Refusee {
                    question: String::new(),
                },
                json!({"quoi": "refusee", "question": ""}),
            ),
            (
                EvenementTour::FinDiscrete {
                    texte: "t".into(),
                    nouvelle: true,
                },
                json!({"quoi": "fin-discrete", "texte": "t", "nouvelle": true}),
            ),
            (
                EvenementTour::Proposition {
                    demande: json!({"requestId": "r"}),
                },
                json!({"quoi": "proposition", "demande": {"requestId": "r"}}),
            ),
            (
                EvenementTour::Avertir { message: "m".into() },
                json!({"quoi": "avertir", "message": "m"}),
            ),
            (
                EvenementTour::VerifierPersonnage {
                    fiche: json!({"id": "p"}),
                },
                json!({"quoi": "verifier-personnage", "fiche": {"id": "p"}}),
            ),
            (EvenementTour::Complet {}, json!({"quoi": "complet"})),
            (
                EvenementTour::Sortie {
                    appel: "a".into(),
                    texte: "ok\n".into(),
                },
                json!({"quoi": "sortie", "appel": "a", "texte": "ok\n"}),
            ),
        ];
        assert_eq!(vus.len(), 24);
        for (evenement, attendu) in vus {
            let mut complet = json!({"id": "t1", "conversationId": "c1"});
            if let (Some(objet), Value::Object(champs)) = (complet.as_object_mut(), attendu) {
                objet.extend(champs);
            }
            let ecrit = evenement.json("t1", "c1");
            assert_eq!(
                axolithe_core::json::ecrire(&ecrit),
                axolithe_core::json::ecrire(&complet)
            );
            let relu: EvenementTour = serde_json::from_value(serde_json::to_value(&evenement).unwrap()).unwrap();
            assert_eq!(relu, evenement);
        }
        // Un champ inconnu est refusé.
        assert!(serde_json::from_value::<EvenementTour>(json!({"quoi": "note", "note": "n", "plus": 1})).is_err());
    }
}

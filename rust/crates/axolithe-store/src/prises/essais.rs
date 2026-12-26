//! Les essais des prises, repris de tests/gallery.mjs, tests/takes.mjs, tests/erase-media.mjs et
//! tests/output-presence.mjs (ce qui est encore vrai avec la base).

use std::fs;
use std::path::PathBuf;

use serde_json::{Map, json};

use super::*;
use crate::corbeille::{self, Dossiers, Pourquoi};
use crate::projets::INBOX;
use crate::{Base, conversations};

const CONV: &str = "11111111-2222-4333-8444-555555555555";
const AUTRE: &str = "22222222-2222-4333-8444-555555555555";

fn run(n: u32) -> String {
    format!("aaaaaaaa-0000-4000-8000-{n:012}")
}

fn creation(id: &str, conversation: &str, noms: &[&str], date: &str) -> Value {
    let sorties: Vec<Value> = noms
        .iter()
        .map(|nom| json!({ "source": { "filename": nom, "subfolder": "image", "type": "output" } }))
        .collect();
    json!({
        "mediaType": "image", "id": id, "conversationId": conversation, "workflowId": "krea-2",
        "workflowName": "Krea 2", "prompt": "un renard", "parameters": { "seed": 7, "cfg": 3.5 },
        "provider": "native", "createdAt": date, "outputs": sorties,
    })
}

struct Lieu {
    base: Base,
    session: Session,
    // Effacés après tout le reste : la base doit être fermée (Windows refuse sinon).
    dossier: tempfile::TempDir,
}

impl Lieu {
    fn historique(&self) -> PathBuf {
        self.dossier.path().join("history")
    }
    fn sorties(&self) -> PathBuf {
        self.dossier.path().join("output")
    }
}

fn lieu() -> Lieu {
    let dossier = tempfile::tempdir().unwrap();
    let base = Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap();
    fs::create_dir_all(dossier.path().join("output").join("image")).unwrap();
    Lieu {
        dossier,
        base,
        session: Session::default(),
    }
}

fn mettre_ecrite(lieu: &Lieu, entree: Value) -> Map<String, Value> {
    mettre(&mut lieu.base.tenir(), &lieu.session, &entree, true).unwrap()
}

fn enregistrer_conversation(lieu: &Lieu, id: &str, projet: Option<&str>) {
    let mut entree = json!({ "id": id, "messages": [{ "role": "user", "content": "bonjour" }] });
    if let Some(projet) = projet {
        entree["projectId"] = json!(projet);
    }
    conversations::enregistrer(
        &mut lieu.base.tenir(),
        &lieu.historique(),
        entree.as_object().unwrap(),
        &conversations::Options::default(),
    )
    .unwrap();
}

#[test]
fn chaque_projet_a_son_compteur_et_un_numero_ne_change_pas_quand_la_prise_est_reecrite() {
    let lieu = lieu();
    let premiere = mettre_ecrite(
        &lieu,
        creation(&run(1), CONV, &["a.png", "b.png"], "2026-12-01T10:00:00.000Z"),
    );
    assert_eq!(premiere["outputs"][0]["take"], 1);
    assert_eq!(premiere["outputs"][1]["take"], 2);
    // Réécrite sans numéro : elle garde les siens ; la suivante prend le 3.
    let reecrite = mettre_ecrite(
        &lieu,
        creation(&run(1), CONV, &["a.png", "b.png"], "2026-12-01T10:00:00.000Z"),
    );
    assert_eq!(reecrite["outputs"][1]["take"], 2);
    let suivante = mettre_ecrite(&lieu, creation(&run(2), CONV, &["c.png"], "2026-12-01T11:00:00.000Z"));
    assert_eq!(suivante["outputs"][0]["take"], 3);
    assert_eq!(dernier_numero(&lieu.base.tenir(), INBOX).unwrap(), 3);
    // La forme écrite est celle de `record()`, clés dans leur ordre.
    let lue = lire(&lieu.base.tenir(), CONV, &run(2)).unwrap().unwrap();
    assert_eq!(
        Value::Object(lue).to_string(),
        format!(
            r#"{{"mediaType":"image","id":"{}","conversationId":"{CONV}","workflowId":"krea-2","workflowName":"Krea 2","prompt":"un renard","parameters":{{"seed":7,"cfg":3.5}},"provider":"native","createdAt":"2026-12-01T11:00:00.000Z","outputs":[{{"source":{{"filename":"c.png","subfolder":"image","type":"output"}},"take":3}}]}}"#,
            run(2)
        )
    );
}

#[test]
fn une_conversation_qui_change_de_projet_donne_a_ses_prises_les_numeros_qui_suivent_la_bas() {
    let lieu = lieu();
    let projet =
        crate::projets::enregistrer(&lieu.base.tenir(), json!({ "name": "Film" }).as_object().unwrap()).unwrap();
    let projet = projet["id"].as_str().unwrap().to_string();
    enregistrer_conversation(&lieu, CONV, None);
    mettre_ecrite(&lieu, creation(&run(1), CONV, &["a.png"], "2026-12-01T10:00:00.000Z"));
    mettre_ecrite(&lieu, creation(&run(2), CONV, &["b.png"], "2026-12-01T09:00:00.000Z"));
    corbeille::deplacer(&mut lieu.base.tenir(), &lieu.session, &json!(CONV), &json!(projet), "").unwrap();
    let connexion = lieu.base.tenir();
    // Dans leur ordre de création : la plus ancienne d'abord.
    assert_eq!(
        lire(&connexion, CONV, &run(2)).unwrap().unwrap()["outputs"][0]["take"],
        1
    );
    assert_eq!(
        lire(&connexion, CONV, &run(1)).unwrap().unwrap()["outputs"][0]["take"],
        2
    );
    assert_eq!(dernier_numero(&connexion, &projet).unwrap(), 2);
    // Le compteur de « Sans projet » ne descend jamais.
    assert_eq!(dernier_numero(&connexion, INBOX).unwrap(), 2);
    let lignes = crate::journal::lignes(&connexion).unwrap();
    assert!(
        lignes
            .iter()
            .any(|ligne| ligne["event"] == "déplacée" && ligne["takes"] == 2)
    );
    drop(connexion);
    // Le projet supprimé : elles reviennent dans « Sans projet », sous les numéros qui y suivent.
    let deplacees = corbeille::supprimer_projet(&mut lieu.base.tenir(), &lieu.session, &projet, "").unwrap();
    assert_eq!(deplacees.len(), 1);
    assert_eq!(deplacees[0]["projectId"], INBOX);
    assert_eq!(
        lire(&lieu.base.tenir(), CONV, &run(2)).unwrap().unwrap()["outputs"][0]["take"],
        3
    );
}

#[test]
fn l_etoile_et_l_avis_sont_gardes_avec_la_prise_et_jamais_inventes() {
    let lieu = lieu();
    mettre_ecrite(
        &lieu,
        creation(&run(1), CONV, &["a.png", "b.png"], "2026-12-01T10:00:00.000Z"),
    );
    let connexion = lieu.base.tenir();
    let marquee = marquer(
        &connexion,
        &lieu.session,
        json!({ "conversationId": CONV, "id": run(1), "index": 1, "favorite": true, "opinion": "like" })
            .as_object()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(marquee["outputs"][1]["favorite"], true);
    assert!(marquee["outputs"][0].get("favorite").is_none());
    drop(connexion);
    let reecrite = mettre_ecrite(
        &lieu,
        creation(&run(1), CONV, &["a.png", "b.png"], "2026-12-01T10:00:00.000Z"),
    );
    assert_eq!(reecrite["outputs"][1]["opinion"], "like");
    let connexion = lieu.base.tenir();
    let retiree = marquer(
        &connexion,
        &lieu.session,
        json!({ "conversationId": CONV, "id": run(1), "index": 1, "opinion": null, "favorite": false })
            .as_object()
            .unwrap(),
    )
    .unwrap();
    assert!(retiree["outputs"][1].get("opinion").is_none() && retiree["outputs"][1].get("favorite").is_none());
    let mauvais = marquer(
        &connexion,
        &lieu.session,
        json!({ "conversationId": CONV, "id": run(1), "opinion": "bof" })
            .as_object()
            .unwrap(),
    );
    assert_eq!(mauvais.unwrap_err().code, Code::AvisInvalide);
}

#[test]
fn une_prise_supprimee_seule_va_a_la_corbeille_revient_a_sa_place_ou_part_avec_son_fichier() {
    let lieu = lieu();
    for nom in ["a.png", "b.png"] {
        fs::write(lieu.sorties().join("image").join(nom), b"png").unwrap();
    }
    mettre_ecrite(
        &lieu,
        creation(&run(1), CONV, &["a.png", "b.png"], "2026-12-01T10:00:00.000Z"),
    );
    let connexion = lieu.base.tenir();
    let entree = mettre_a_la_corbeille(&connexion, CONV, &run(1), Some(1), INBOX)
        .unwrap()
        .unwrap();
    assert_eq!(entree["indices"], json!([1]));
    let lue = lire(&connexion, CONV, &run(1)).unwrap().unwrap();
    assert_eq!(lue["outputs"][1], json!({ "removed": true }));
    // Le modèle la lit encore, dite `trashed`.
    let rendue = obtenir(&connexion, &lieu.session, CONV, &run(1), true).unwrap();
    assert_eq!(rendue["outputs"][1]["trashed"], true);
    let lot = entree["id"].as_str().unwrap().to_string();
    let revenue = rendre(&connexion, CONV, &lot, None).unwrap();
    assert_eq!(revenue["outputs"][1]["take"], 2);
    // De nouveau à la corbeille, puis effacée pour de bon : son fichier part, son numéro n'est jamais redonné.
    let entree = mettre_a_la_corbeille(&connexion, CONV, &run(1), Some(1), INBOX)
        .unwrap()
        .unwrap();
    drop(connexion);
    let (historique, sorties, donnees) = (lieu.historique(), lieu.sorties(), lieu.dossier.path().to_path_buf());
    let dossiers = Dossiers {
        historique: &historique,
        sorties: &sorties,
        donnees: &donnees,
    };
    let efface = corbeille::effacer_prise(
        &mut lieu.base.tenir(),
        &lieu.session,
        &dossiers,
        Some(&json!(CONV)),
        entree.get("id"),
        false,
    )
    .unwrap();
    assert_eq!(efface, Some(vec![format!("take/{CONV}/{}/1/", run(1))]));
    assert!(!sorties.join("image").join("b.png").exists());
    assert!(sorties.join("image").join("a.png").exists());
    let connexion = lieu.base.tenir();
    assert_eq!(numeros_effaces(&connexion, INBOX).unwrap(), [2]);
    let suivante = {
        drop(connexion);
        mettre_ecrite(&lieu, creation(&run(2), CONV, &["c.png"], "2026-12-02T10:00:00.000Z"))
    };
    assert_eq!(suivante["outputs"][0]["take"], 3);
    assert_eq!(entree_effacee(&lieu, &entree["id"]), Code::PrisePlusDansCorbeille);
}

fn entree_effacee(lieu: &Lieu, lot: &Value) -> Code {
    entree(&lieu.base.tenir(), Some(&json!(CONV)), Some(lot))
        .unwrap_err()
        .code
}

#[test]
fn un_fichier_qu_une_autre_prise_nomme_n_est_jamais_efface() {
    let lieu = lieu();
    fs::write(lieu.sorties().join("image").join("commun.png"), b"png").unwrap();
    enregistrer_conversation(&lieu, CONV, None);
    mettre_ecrite(
        &lieu,
        creation(&run(1), CONV, &["commun.png"], "2026-12-01T10:00:00.000Z"),
    );
    mettre_ecrite(
        &lieu,
        creation(&run(2), AUTRE, &["commun.png"], "2026-12-01T10:00:00.000Z"),
    );
    conversations::mettre_a_la_corbeille(&lieu.base.tenir(), CONV, conversations::Raison::Utilisateur, "").unwrap();
    let (historique, sorties, donnees) = (lieu.historique(), lieu.sorties(), lieu.dossier.path().to_path_buf());
    let dossiers = Dossiers {
        historique: &historique,
        sorties: &sorties,
        donnees: &donnees,
    };
    let pourquoi = Pourquoi {
        raison: "user",
        evenement: "effacée",
        onglet: "",
    };
    let origines =
        corbeille::effacer_conversation(&mut lieu.base.tenir(), &lieu.session, &dossiers, CONV, &pourquoi, false)
            .unwrap();
    // Les références tirées de ses prises partent avec elles (le serveur les retire par ces origines).
    assert_eq!(origines.unwrap().origines, [format!("take/{CONV}/{}/0/", run(1))]);
    assert!(sorties.join("image").join("commun.png").exists());
    assert!(lire(&lieu.base.tenir(), CONV, &run(1)).unwrap().is_none());
    assert_eq!(numeros_effaces(&lieu.base.tenir(), INBOX).unwrap(), [1]);
}

#[test]
fn le_numero_d_une_prise_effacee_est_dit_dans_le_projet_ou_elle_l_a_recu() {
    let lieu = lieu();
    let noms = ["a.png", "b.png"];
    mettre_ecrite(&lieu, creation(&run(1), CONV, &noms, "2026-12-01T10:00:00.000Z"));
    let connexion = lieu.base.tenir();
    mettre_a_la_corbeille(&connexion, CONV, &run(1), Some(0), INBOX).unwrap();
    // Sa conversation a changé de projet entre-temps, puis est effacée : la prise 1 de l'autre projet n'est pas celle-ci.
    effacer_conversation(&connexion, CONV, "voyage").unwrap();
    assert_eq!(numeros_effaces(&connexion, INBOX).unwrap(), [1]);
    assert_eq!(numeros_effaces(&connexion, "voyage").unwrap(), [2]);
}

#[test]
fn les_prises_d_une_conversation_a_la_corbeille_partent_et_reviennent_avec_elle() {
    let lieu = lieu();
    enregistrer_conversation(&lieu, CONV, None);
    mettre_ecrite(&lieu, creation(&run(1), CONV, &["a.png"], "2026-12-01T10:00:00.000Z"));
    mettre_ecrite(&lieu, creation(&run(2), AUTRE, &["b.png"], "2026-12-01T11:00:00.000Z"));
    let connexion = lieu.base.tenir();
    let nombres = |demandees: &[&str]| {
        let ids: Vec<String> = demandees.iter().map(ToString::to_string).collect();
        let listes = listes(&connexion, &lieu.session, &ids, false, false).unwrap().listes;
        assert_eq!(listes.len(), demandees.len());
        demandees.iter().map(|id| listes[*id].len()).collect::<Vec<_>>()
    };
    assert_eq!((nombres(&[CONV, AUTRE]), nombres(&[AUTRE])), (vec![1, 1], vec![1]));
    conversations::mettre_a_la_corbeille(&connexion, CONV, conversations::Raison::Utilisateur, "").unwrap();
    assert_eq!(nombres(&[CONV, AUTRE]), [0, 1]);
    assert!(liste(&connexion, &lieu.session, CONV, false, false).unwrap().is_empty());
    assert_eq!(
        obtenir(&connexion, &lieu.session, CONV, &run(1), true)
            .unwrap_err()
            .code,
        Code::PriseDansCorbeilleConversation
    );
    assert_eq!(
        obtenir(&connexion, &lieu.session, CONV, &run(9), false)
            .unwrap_err()
            .code,
        Code::EntreeIntrouvable
    );
    conversations::rendre(&connexion, Some(&json!(CONV)), "").unwrap();
    assert_eq!(liste(&connexion, &lieu.session, CONV, false, false).unwrap().len(), 1);
    assert_eq!(
        obtenir(&connexion, &lieu.session, CONV, &run(9), true)
            .unwrap_err()
            .code,
        Code::PriseEffacee
    );
}

#[test]
fn sans_historique_les_prises_restent_en_memoire_et_les_copies_d_analyse_jamais_ecrites() {
    let lieu = lieu();
    let mut entree = creation(&run(1), CONV, &["a.png"], "2026-12-01T10:00:00.000Z");
    entree["outputs"][0]["analysisDataUrl"] = json!("data:image/png;base64,iVBORw0KGgo=");
    let gardee = mettre(&mut lieu.base.tenir(), &lieu.session, &entree, false).unwrap();
    assert_eq!(
        gardee["outputs"][0]["analysisDataUrl"],
        "data:image/png;base64,iVBORw0KGgo="
    );
    let connexion = lieu.base.tenir();
    assert!(lire(&connexion, CONV, &run(1)).unwrap().is_none());
    let avec = liste(&connexion, &lieu.session, CONV, true, false).unwrap();
    assert_eq!(
        avec[0]["outputs"][0]["analysisDataUrl"],
        "data:image/png;base64,iVBORw0KGgo="
    );
    let sans = liste(&connexion, &lieu.session, CONV, false, false).unwrap();
    assert!(sans[0]["outputs"][0].get("analysisDataUrl").is_none());
    drop(connexion);
    // Écrite ensuite (« Garder l'historique ») : la base ne garde jamais la copie.
    mettre(
        &mut lieu.base.tenir(),
        &lieu.session,
        &Value::Object(sans[0].clone()),
        true,
    )
    .unwrap();
    let ecrite = lire(&lieu.base.tenir(), CONV, &run(1)).unwrap().unwrap();
    assert!(ecrite["outputs"][0].get("analysisDataUrl").is_none());
    assert!(lieu.session.creation(CONV, &run(1)).is_none());
}

#[test]
fn une_entree_mal_formee_n_ecrit_rien() {
    let lieu = lieu();
    let base = creation(&run(1), CONV, &["a.png"], "2026-12-01T10:00:00.000Z");
    let cas: Vec<(Value, Code)> = vec![
        (json!({ "id": "x" }), Code::WorkflowGalerieInvalide),
        (
            {
                let mut e = base.clone();
                e["id"] = json!("../x");
                e
            },
            Code::GalerieIdInvalide,
        ),
        (
            {
                let mut e = base.clone();
                e["outputs"][0]["source"]["subfolder"] = json!("../..");
                e
            },
            Code::CheminSortieInvalide,
        ),
        (
            {
                let mut e = base.clone();
                e["outputs"][0]["source"]["subfolder"] = json!("ailleurs");
                e
            },
            Code::CheminSortieInvalide,
        ),
        (
            {
                let mut e = base.clone();
                e["parameters"]["image"] = json!("data:image/png;base64,AAAA");
                e
            },
            Code::GalerieImagesSeparees,
        ),
        (
            {
                let mut e = base.clone();
                e["outputs"][0]["take"] = json!(0);
                e
            },
            Code::NumeroPriseInvalide,
        ),
        (
            {
                let mut e = base.clone();
                e["outputs"][0]["width"] = json!(10);
                e
            },
            Code::ResolutionInvalide,
        ),
        (
            {
                let mut e = base.clone();
                e["outputs"][0]["analysisDataUrl"] = json!("data:image/png;base64,AAAA");
                e
            },
            Code::ContenuCopieAnalyseInvalide,
        ),
        (
            {
                let mut e = base.clone();
                e["provider"] = json!("cloud");
                e
            },
            Code::FournisseurInvalide,
        ),
        (
            {
                let mut e = base.clone();
                e["outputs"] = json!([]);
                e
            },
            Code::SortiesGalerieInvalides,
        ),
    ];
    for (entree, code) in cas {
        assert_eq!(
            mettre(&mut lieu.base.tenir(), &lieu.session, &entree, true)
                .unwrap_err()
                .code,
            code,
            "{entree}"
        );
    }
    let compte: i64 = lieu
        .base
        .tenir()
        .query_row("SELECT COUNT(*) FROM creations", [], |ligne| ligne.get(0))
        .unwrap();
    assert_eq!(compte, 0);
    // Une place en bobine ou un appel qui ne se gardent pas sont laissés de côté, jamais la prise.
    let mut entree = base.clone();
    entree["callId"] = json!("appel avec espaces");
    entree["bobine"] = json!({ "id": "x" });
    let gardee = mettre_ecrite(&lieu, entree);
    assert!(gardee.get("callId").is_none() && gardee.get("bobine").is_none());
}

#[test]
fn les_prises_d_avant_les_numeros_sont_numerotees_dans_leur_ordre_de_creation() {
    let anciennes = [
        json!({ "id": "b", "createdAt": "2026-01-02T00:00:00.000Z", "outputs": [{ "source": {} }, { "removed": true }] }),
        json!({ "id": "a", "createdAt": "2026-01-01T00:00:00.000Z", "outputs": [{ "source": {}, "take": 4 }] }),
        json!({ "id": "c", "createdAt": "2026-01-03T00:00:00.000Z", "outputs": [{ "source": {} }, { "source": {} }] }),
    ];
    let creations: Vec<Map<String, Value>> = anciennes.iter().map(|c| c.as_object().unwrap().clone()).collect();
    let (changees, dernier) = numerotees(&creations, 2);
    assert_eq!(
        changees,
        vec![
            ("b".to_string(), vec![Some(5), None]),
            ("c".to_string(), vec![Some(6), Some(7)])
        ]
    );
    assert_eq!(dernier, 7);
}

/// La purge des 30 jours, avec un fichier qu'un lecteur tient sans partage : il attend le passage suivant, sans faire
/// attendre la base (son nombre de noms ne se lit pas : tenu, aussitôt), et les autres partent.
#[cfg(windows)]
#[test]
fn un_fichier_tenu_attend_le_passage_suivant_sans_retenir_la_purge() {
    use std::os::windows::fs::OpenOptionsExt;
    let lieu = lieu();
    let ids: Vec<String> = (1..=4).map(|n| format!("cccccccc-0000-4000-8000-{n:012}")).collect();
    for (rang, id) in ids.iter().enumerate() {
        enregistrer_conversation(&lieu, id, None);
        let nom = format!("{rang}.png");
        fs::write(lieu.sorties().join("image").join(&nom), b"png").unwrap();
        mettre_ecrite(
            &lieu,
            creation(&run(rang as u32 + 1), id, &[&nom], "2026-12-01T10:00:00.000Z"),
        );
        conversations::mettre_a_la_corbeille(&lieu.base.tenir(), id, conversations::Raison::Utilisateur, "").unwrap();
    }
    let tenu = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(lieu.sorties().join("image").join("0.png"))
        .unwrap();
    let (historique, sorties) = (lieu.historique(), lieu.sorties());
    let dossiers = Dossiers {
        historique: &historique,
        sorties: &sorties,
        donnees: lieu.dossier.path(),
    };
    let plus_tard = crate::instants::maintenant_ms() + conversations::CORBEILLE_MS + 60_000;
    let (purgees, _) = corbeille::purger(&mut lieu.base.tenir(), &lieu.session, &dossiers, plus_tard, false).unwrap();
    assert_eq!(purgees, 4);
    assert_eq!(crate::effacement::ATTENTES.get(), 0, "la base attend le fichier tenu");
    drop(tenu);
    for rang in 1..4 {
        assert!(!lieu.sorties().join("image").join(format!("{rang}.png")).exists());
    }
}

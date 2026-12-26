use super::super::demande::{Demande, messages};
use super::super::{arranger, lecture};
use super::*;
use crate::passages::demande::essais::Faux;

const PHARE: &str = "11111111-1111-4111-8111-111111111111";
const RENARD: &str = "22222222-2222-4222-8222-222222222222";

fn id(n: u32) -> String {
    format!("{n:08}-0000-4000-8000-000000000000")
}

fn fiche(conversation: &str, n: u32, media: &str, dit: &str, prise: i64) -> Value {
    json!({ "id": id(n), "conversationId": conversation, "mediaType": media, "prompt": dit,
        "parameters": { "frames": 120, "fps": 24 }, "outputs": [{ "take": prise }] })
}

fn source(conversation: &str, n: u32) -> Value {
    json!({ "conversationId": conversation, "runId": id(n), "output": 0 })
}

/// Le projet a sa prise 12, celui du renard aussi : les deux sont dans la bobine.
fn projet() -> Vec<Value> {
    vec![
        fiche(PHARE, 1, "image", "A lighthouse at night.", 12),
        fiche(PHARE, 2, "video", "The beam turns.", 13),
    ]
}

fn d_ailleurs() -> Vec<Ailleurs> {
    vec![
        Ailleurs {
            fiche: fiche(RENARD, 3, "video", "A fox runs.", 12),
            projet: "Renard roux".into(),
        },
        Ailleurs {
            fiche: fiche(RENARD, 4, "image", "A fox asleep.", 5),
            projet: "Renard roux".into(),
        },
    ]
}

fn bobine(conversations: [&str; 2], n: [u32; 2]) -> Value {
    json!({ "schemaVersion": 1, "id": id(900), "name": "Sans titre", "format": "16:9", "width": 1280, "height": 720, "fps": 24,
        "plans": [
            { "id": id(10), "source": source(conversations[0], n[0]), "kind": "video", "from": 0, "to": 5, "at": 0 },
            { "id": id(11), "kind": "video", "from": 0, "to": 5, "at": 5, "todo": { "prompt": "It stops." },
              "photos": { "start": source(conversations[1], n[1]) } },
        ], "sounds": [] })
}

fn lu_par_le_modele(bobine: &Value, prises: &[Value], demande: &str, simple: bool) -> String {
    messages(&Demande {
        bobine,
        prises,
        longueur_de: None,
        demande: &json!(demande),
        avant: &[],
        preferences: "",
        plus: 40.0,
        simple,
        distribution: &[],
    })
    .to_string()
}

#[test]
fn une_prise_d_ailleurs_a_un_numero_a_elle_et_dit_d_ou_elle_vient() {
    let mut prises = projet();
    prises.extend(emprunter(
        &projet(),
        d_ailleurs(),
        "Continue après la prise 12, en 1001 pas.",
    ));
    for simple in [true, false] {
        let lu = lu_par_le_modele(&bobine([RENARD, RENARD], [3, 4]), &prises, "Continue.", simple);
        // Ni un numéro du projet, ni 1001, que la demande écrit.
        for dit in [
            "video prise 1002 (prise 12 of the project \\\"Renard roux\\\"), shown whole",
            "Starts on image prise 1003 (prise 5 of the project \\\"Renard roux\\\").",
            "prise 12, image",
            "prise 1003 (prise 5 of the project \\\"Renard roux\\\"), image",
        ] {
            assert!(lu.contains(dit), "{dit}\n{lu}");
        }
    }
}

#[test]
fn sans_prise_d_ailleurs_le_modele_lit_la_meme_chose_au_caractere_pres() {
    let ici = bobine([PHARE, PHARE], [2, 1]);
    let mut prises = projet();
    prises.extend(emprunter(&projet(), Vec::new(), "Continue."));
    for simple in [true, false] {
        let lu = lu_par_le_modele(&ici, &prises, "Continue.", simple);
        assert_eq!(lu, lu_par_le_modele(&ici, &projet(), "Continue.", simple));
        assert!(
            lu.contains("video prise 13, shown whole: \\\"The beam turns.\\\"\\n")
                && !lu.contains("of the project \\\"")
        );
    }
}

/// Le modèle répond avec les numéros d'emprunt, partout où il peut : aucun n'arrive à l'utilisateur.
#[tokio::test]
async fn aucun_numero_d_emprunt_ne_sort_de_l_echange() {
    let empruntees = emprunter(&projet(), d_ailleurs(), "Encore le renard.");
    let mut prises = projet();
    prises.extend(empruntees.clone());
    let plan = json!({
        "asked": { "seconds": null, "shots": null, "reuse": [1001] },
        "say": "J’ai repris la prise 1001 (prise 12 of the project \"Renard roux\") puis la 1002, après la prise 12.",
        "fill": [{ "block": 2, "text": "Like prise 1002, the fox wakes up." }],
        "add": [
            { "take": "prise 1001" },
            { "text": "The fox of take 1001 turns.", "seconds": 5, "link": "cut", "start": "prise 1002", "end": "prise 12" },
            { "take": "prise 1001 ou presque" },
        ],
    });
    let faux = Faux::disant(false, &[&plan.to_string()]);
    let ici = bobine([RENARD, RENARD], [3, 4]);
    let demande = Demande {
        bobine: &ici,
        prises: &prises,
        longueur_de: None,
        demande: &json!("Encore le renard."),
        avant: &[],
        preferences: "",
        plus: 40.0,
        simple: false,
        distribution: &[],
    };
    let mut lu: lecture::Lu = arranger(&demande, &faux, std::time::Duration::from_secs(5), None)
        .await
        .unwrap()
        .lu;
    rendre(&empruntees, &mut lu.plan, &mut lu.problemes);
    assert_eq!(
        lu.plan["say"],
        "J’ai repris la prise 12 (Renard roux) puis la 5 (Renard roux), après la prise 12."
    );
    assert_eq!(
        lu.plan["fill"][0]["text"],
        "Like prise 5 (Renard roux), the fox wakes up."
    );
    assert_eq!(lu.plan["add"][0]["take"], source(RENARD, 3));
    assert_eq!(lu.plan["add"][1]["text"], "The fox of take 12 (Renard roux) turns.");
    assert_eq!(
        (&lu.plan["add"][1]["start"], &lu.plan["add"][1]["end"]),
        (&source(RENARD, 4), &json!(12))
    );
    let tout = format!("{}{:?}", lu.plan, lu.problemes);
    assert!(!tout.contains("1001") && !tout.contains("1002"), "{tout}");
}

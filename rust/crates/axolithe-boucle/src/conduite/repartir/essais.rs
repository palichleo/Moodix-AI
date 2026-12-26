use super::*;

fn vous(mots: &str) -> Value {
    json!({"role": "user", "content": mots})
}

fn axolithe(mots: &str) -> Value {
    json!({"role": "assistant", "content": mots})
}

fn interne(mots: &str) -> Value {
    json!({"role": "user", "internal": true, "content": mots})
}

/// Ce que chacun dit, et ce qui a fait refuser.
fn coupee(messages: &[Value], incomplete: bool, voulu: &Value) -> Result<(Vec<String>, String), Code> {
    let dit = |message: &Value| mots_et_images(message).0;
    couper(messages.to_vec(), incomplete, voulu)
        .map(|depart| (depart.restent.iter().map(dit).collect(), dit(&depart.message)))
        .map_err(|refus| refus.code)
}

const REMISE: &str = "Note from Axolithe, not written by the user: the user undid…";
const PROGRAMME: &str = "<axolithe_program>\nProgram 1 ended.\n</axolithe_program>";
const LECTURE: &str = "<axolithe_reading number=\"1\">\nDone.\n</axolithe_reading>";
const RAPPORT: &str = "<task id=\"x\">\nReport.\n</task>";

#[test]
fn ce_qui_reste_vrai_reste_la_reponse_et_ses_copies_partent() {
    let copies = json!({"role": "user", "internal": true, "content": [{"type": "text", "text": "Copies"}]});
    let mut messages = vec![vous("Un ?"), axolithe("Un."), vous("Deux ?"), axolithe("Deux."), copies];
    messages.extend([REMISE, PROGRAMME, LECTURE, RAPPORT, "Une consigne d'un tour."].map(interne));
    messages.push(axolithe("Fini."));
    let restent: Vec<String> = ["Un ?", "Un.", REMISE, PROGRAMME, LECTURE, RAPPORT]
        .map(String::from)
        .into();
    for voulu in [vous("Deux ?"), Value::Null, vous("")] {
        assert_eq!(coupee(&messages, false, &voulu), Ok((restent.clone(), "Deux ?".into())));
    }
}

/// Ce que la réponse partie avait lancé elle-même : sa fin n'a plus rien à dire. Un programme d'avant, au même mot près, reste.
#[test]
fn la_fin_de_ce_que_la_reponse_partie_avait_lance_part_avec_elle() {
    const FINI: &str = "<axolithe_program>\nAdded by Axolithe, not written by the user.\nProgram 1 (`npm test`) ended by itself.\n</axolithe_program>";
    let avec = |lance: &str| {
        let outil = json!({"role": "tool", "tool_call_id": "a", "content": lance});
        let mut messages = vec![vous("Un ?"), outil];
        messages.extend([FINI, LECTURE, RAPPORT].map(interne));
        coupee(&messages, false, &Value::Null).unwrap().0
    };
    assert_eq!(
        avec("Program 17 is running in the background."),
        [FINI, LECTURE, RAPPORT]
    );
    assert_eq!(avec("Program 1 is running in the background."), [LECTURE, RAPPORT]);
    assert_eq!(avec("Reading 1 has started: 3 files."), [FINI, RAPPORT]);
    assert_eq!(avec("<task id=\"x\" state=\"running\">"), [FINI, LECTURE]);
}

#[test]
fn un_autre_message_que_celui_de_la_page_ne_fait_rien_partir() {
    let messages = [vous("Un ?"), axolithe("Un."), vous("Deux ?"), axolithe("Deux.")];
    // Celui de la page n'est pas encore là, ou un autre est venu d'une autre fenêtre.
    for voulu in ["Trois ?", "Un ?"] {
        assert_eq!(coupee(&messages, false, &vous(voulu)), Err(Code::ConversationPerimee));
        assert_eq!(coupee(&messages, true, &vous(voulu)), Err(Code::ConversationPerimee));
    }
    assert_eq!(coupee(&[], false, &Value::Null), Err(Code::BoucleRienARegenerer));
    assert_eq!(
        coupee(&[interne(REMISE)], false, &Value::Null),
        Err(Code::BoucleRienARegenerer)
    );
}

#[test]
fn un_message_jamais_parti_se_renvoie_ou_efface_de_la_saisie_laisse_repartir_de_celui_d_avant() {
    let messages = [vous("Un ?"), axolithe("Un."), interne(REMISE), vous("Deux ?")];
    let avant = ["Un ?", "Un.", REMISE].map(String::from).to_vec();
    assert_eq!(
        coupee(&messages, true, &Value::Null),
        Ok((avant.clone(), "Deux ?".into()))
    );
    assert_eq!(coupee(&messages, true, &vous("Deux ?")), Ok((avant, "Deux ?".into())));
    assert_eq!(
        coupee(&messages, true, &vous("Un ?")),
        Ok((vec![REMISE.into()], "Un ?".into()))
    );
    // Parti, lui : resté sans réponse, il ne s'efface pas.
    assert_eq!(coupee(&messages, false, &vous("Un ?")), Err(Code::ConversationPerimee));
}

#[test]
fn les_images_comptent_et_une_creation_faite_a_la_main_ne_part_pas() {
    let image = |fichier: &str, plus: Value| {
        let mut partie = json!({"type": "image_url", "file": fichier});
        partie
            .as_object_mut()
            .unwrap()
            .extend(plus.as_object().unwrap().clone());
        json!({"role": "user", "content": [{"type": "text", "text": "Regarde."}, partie]})
    };
    let messages = [image("a.png", json!({}))];
    let de_la_page = image("a.png", json!({"view": "/a", "image_url": {"url": "data:"}}));
    assert_eq!(coupee(&messages, false, &de_la_page), Ok((vec![], "Regarde.".into())));
    assert_eq!(
        coupee(&messages, false, &image("b.png", json!({}))),
        Err(Code::ConversationPerimee)
    );
    assert_eq!(
        coupee(&messages, false, &vous("Regarde.")),
        Err(Code::ConversationPerimee)
    );
    let studio = [
        vous("Un ?"),
        axolithe("Un."),
        interne("Studio · Vidéo : un renard\n\n(Créée…"),
        axolithe(""),
    ];
    assert_eq!(coupee(&studio, false, &vous("Un ?")), Err(Code::BoucleRienARegenerer));
}

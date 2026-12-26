//! Ce qu'une création dit d'elle : son cadre, et les réglages que la page montre. Pour chaque famille livrée, chaque
//! clic proposé est accepté par `tools/revise`, donne le mot annoncé, et ne change rien d'autre.

#![cfg(test)]

mod commun;

use axolithe_create::demande::Contexte;
use axolithe_create::execution::Acceptation;
use commun::{Banc, Conduite, banc_dans, workflow_de};
use serde_json::{Map, Value, json};

const CONVERSATION: &str = "22222222-2222-4222-8222-222222222222";

fn appel(nom: &str, arguments: &Value) -> Value {
    json!({
        "id": "call_essai000000000000000002",
        "type": "function",
        "function": { "name": nom, "arguments": arguments.to_string() },
    })
}

async fn proposer(banc: &Banc, nom: &str, arguments: &Value, a_la_main: bool) -> Value {
    banc.createur
        .proposer(
            &[appel(nom, arguments)],
            Contexte {
                conversation: CONVERSATION.into(),
                tour: uuid::Uuid::new_v4().to_string(),
                a_la_main,
                ..Contexte::default()
            },
        )
        .await
        .unwrap_or_else(|refus| panic!("{nom} {arguments} : {}", refus.texte()))
}

async fn reviser(banc: &Banc, proposee: &Value, edits: &Value) -> Value {
    banc.createur
        .reviser(&json!({
            "requestId": proposee["requestId"],
            "approvalToken": proposee["approvalToken"],
            "edits": edits,
        }))
        .await
        .unwrap_or_else(|refus| panic!("{edits} : {}", refus.texte()))
}

async fn creer(banc: &Banc, proposee: &Value) -> Value {
    banc.createur
        .accepter(Acceptation {
            id: proposee["requestId"].as_str().unwrap().into(),
            permission: Some("once".into()),
            jeton: proposee["approvalToken"].as_str().map(str::to_string),
            studio: false,
            onglet: String::new(),
            bobine: None,
        })
        .await
        .unwrap();
    banc.fini().await
}

fn ligne<'a>(vue: &'a Value, cle: &str) -> Option<&'a Value> {
    vue["choix"].as_array()?.iter().find(|ligne| ligne["cle"] == cle)
}

fn mots(vue: &Value) -> Map<String, Value> {
    vue["choix"]
        .as_array()
        .unwrap()
        .iter()
        .map(|ligne| (ligne["cle"].as_str().unwrap().to_string(), ligne["mot"].clone()))
        .collect()
}

/// Une image et une vidéo faites ici, à donner aux familles qui partent d'une source.
async fn sources(banc: &Banc) -> (Value, Value) {
    let image = proposer(
        banc,
        "create_image",
        &json!({ "prompt": "Une rue", "workflow": workflow_de("krea2"), "format": "16:9" }),
        true,
    )
    .await;
    let image = creer(banc, &image).await["record"]["id"].clone();
    let video = proposer(
        banc,
        "create_video",
        &json!({ "prompt": "Une rue", "workflow": workflow_de("ltx25") }),
        true,
    )
    .await;
    let video = creer(banc, &video).await["record"]["id"].clone();
    (json!({ "output": image }), json!({ "output": video }))
}

#[tokio::test]
async fn chaque_clic_propose_est_accepte_et_donne_le_mot_annonce() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let (image, video) = sources(&banc).await;
    let familles = commun::monde_de(&banc).familles.clone();
    let mut clics = 0;
    for famille in familles.manifestes.keys() {
        let demandes: Vec<(&str, Value)> = match famille.as_str() {
            "krea2" | "moss" => vec![("create_image", json!({ "prompt": "Un renard" }))],
            "qwen_image_edit" => vec![("create_image", json!({ "prompt": "Un renard", "source": image }))],
            "seedvr2" | "realesrgan_image" => vec![("upscale", json!({ "source": image }))],
            "realesrgan_video" => vec![("upscale", json!({ "source": video }))],
            "rife" => vec![("interpolate", json!({ "source": video }))],
            "ltx25_refilm" => vec![(
                "refilm_video",
                json!({ "source": video, "camera": { "azimuth": 30, "elevation": 10 } }),
            )],
            "wan_scail2" => vec![(
                "replace_character",
                json!({ "prompt": "Un renard", "source": video, "reference": image }),
            )],
            "acestep15" | "moss_sfx" => vec![("create_audio", json!({ "prompt": "La pluie" }))],
            "trellis" | "trellis2" => vec![("create_object", json!({ "source": image }))],
            // Une famille de vidéo, celles de demain comprises : d'un texte, puis d'une image.
            _ => vec![
                ("create_video", json!({ "prompt": "Le vent" })),
                ("create_video", json!({ "prompt": "Le vent", "start_image": image })),
            ],
        };
        for (verbe, mut arguments) in demandes {
            arguments["workflow"] = json!(workflow_de(famille));
            let vue = proposer(&banc, verbe, &arguments, true).await;
            assert_eq!(vue["choix"][0]["cle"], "modele", "{famille}");
            assert!(vue["cadre"]["media"].is_string(), "{famille}");
            let avant = mots(&vue);
            for ligne in vue["choix"].as_array().unwrap().clone() {
                let cle = ligne["cle"].as_str().unwrap().to_string();
                let liste = ligne["liste"].as_array().unwrap();
                assert!(liste.len() <= 12, "{famille} {cle} : {}", liste.len());
                assert_ne!(liste.len(), 1, "{famille} {cle} : un seul choix n'est pas une liste");
                if !liste.is_empty() {
                    let choisis: Vec<&Value> = liste.iter().filter(|c| c["choisi"] == true).collect();
                    assert_eq!(choisis.len(), 1, "{famille} {ligne}");
                    assert_eq!(choisis[0]["mot"], ligne["mot"], "{famille}");
                }
                for choix in liste {
                    let Some(change) = choix.get("change") else {
                        assert!(
                            choix["choisi"] == true || choix["eteint"].is_string(),
                            "{famille} {choix}"
                        );
                        continue;
                    };
                    let proposee = proposer(&banc, verbe, &arguments, true).await;
                    let revue = reviser(&banc, &proposee, change).await;
                    let apres = mots(&revue);
                    assert_eq!(apres[&cle], choix["mot"], "{famille} {cle} {change}");
                    if cle == "modele" {
                        clics += 1;
                        continue;
                    }
                    for (autre, mot) in &avant {
                        let va_avec = matches!((cle.as_str(), autre.as_str()), ("format", "taille"));
                        assert!(
                            *autre == cle || va_avec || apres.get(autre) == Some(mot),
                            "{famille} : {change} change aussi {autre} ({mot} → {:?})",
                            apres.get(autre)
                        );
                    }
                    clics += 1;
                }
            }
        }
    }
    assert!(clics > 150, "{clics} clics essayés");
}

#[tokio::test]
async fn le_cadre_dit_ce_qui_sera_vraiment_fait() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let (image, video) = sources(&banc).await;
    let agrandie = proposer(
        &banc,
        "upscale",
        &json!({ "source": image, "workflow": workflow_de("seedvr2") }),
        true,
    )
    .await;
    let source = proposer(
        &banc,
        "create_image",
        &json!({ "prompt": "x", "workflow": workflow_de("krea2"), "format": "16:9" }),
        true,
    )
    .await;
    let cote = |vue: &Value, cle: &str| vue["cadre"][cle].as_i64().unwrap();
    assert_eq!(cote(&agrandie, "largeur"), cote(&source, "largeur") * 2);
    assert_eq!(cote(&agrandie, "hauteur"), cote(&source, "hauteur") * 2);
    assert_eq!(ligne(&agrandie, "taille").unwrap()["mot"], "× 2");
    assert!(agrandie["cadre"].get("secondes").is_none());
    let apercu = |media: &str, source: &Value| json!(format!("/apercu/{media}/{}", source["output"].as_str().unwrap()));
    assert_eq!(agrandie["cadre"]["image"], apercu("image", &image));
    assert!(source["cadre"].get("image").is_none());

    // Une suite garde la taille de la vidéo, avec la raison ; sa durée est ce qu'elle ajoute.
    let suite = proposer(
        &banc,
        "extend_video",
        &json!({ "prompt": "Elle part", "source": video, "workflow": workflow_de("ltx25") }),
        true,
    )
    .await;
    assert_eq!(suite["cadre"]["image"], apercu("video", &video));
    let taille = ligne(&suite, "taille").unwrap();
    assert!(taille["eteint"].as_str().is_some_and(|r| !r.is_empty()), "{taille}");
    assert_eq!(taille["liste"], json!([]));
    let parametres = &suite["plan"]["parameters"];
    let lu = |cle: &str| parametres[cle].as_f64().unwrap();
    let ajoute = (lu("frames") - lu("overlap_frames")) / lu("fps");
    assert!((suite["cadre"]["secondes"].as_f64().unwrap() - ajoute).abs() < 0.001);
}

/// Dans le Chat : « × 3 » fait trois fois la même création, d'un seul accord, une graine par prise.
#[tokio::test]
async fn la_meme_creation_se_fait_plusieurs_fois_d_un_seul_accord() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let proposee = proposer(&banc, "create_image", &json!({ "prompt": "Un renard" }), false).await;
    let nombre = ligne(&proposee, "nombre").unwrap();
    assert_eq!(
        (&nombre["mot"], nombre["liste"].as_array().unwrap().len()),
        (&json!("× 1"), 4)
    );
    let trois = reviser(&banc, &proposee, &json!({ "nombre": 3 })).await;
    assert_eq!(trois["series"]["total"], 3);
    assert_eq!(trois["series"]["index"], 1);
    assert_eq!(ligne(&trois, "nombre").unwrap()["mot"], "× 3");
    // Un autre réglage ne défait pas la série ; « × 1 » la défait.
    let large = reviser(&banc, &trois, &json!({ "width": 1344, "height": 768 })).await;
    assert_eq!(large["series"]["total"], 3);
    let une = reviser(&banc, &large, &json!({ "nombre": 1 })).await;
    assert!(une.get("series").is_none(), "{une}");
    assert_eq!(ligne(&une, "taille").unwrap()["mot"], "1344 × 768");
    let mut vue = reviser(&banc, &une, &json!({ "nombre": 3, "seed": 41 })).await;
    let serie = vue["series"]["id"].as_str().unwrap().to_string();
    for rang in 1..=3_u64 {
        assert_eq!(vue["series"]["index"], json!(rang));
        let fini = creer(&banc, &vue).await;
        assert_eq!(fini["state"], "done", "{fini}");
        if rang < 3 {
            vue = banc.createur.suivante(&serie).await.unwrap();
            assert_eq!(vue["autoAllow"], true, "l'accord vaut pour toute la série");
        }
    }
    assert!(banc.createur.suivante(&serie).await.is_err(), "la série est finie");
    let recus = banc.moteur.recus();
    let lus: Vec<_> = recus
        .iter()
        .map(|r| {
            (
                r["parameters"]["seed"].as_u64().unwrap(),
                r["parameters"]["width"].clone(),
            )
        })
        .collect();
    assert_eq!(lus, [(41, json!(1344)), (42, json!(1344)), (43, json!(1344))]);
    let refus = banc
        .createur
        .reviser(&json!({
            "requestId": proposer(&banc, "create_image", &json!({ "prompt": "Un renard" }), false).await["requestId"],
            "edits": { "nombre": 9 },
        }))
        .await;
    assert!(refus.is_err());
}

/// Une vidéo aussi ; sans graine choisie, chaque prise a la sienne.
#[tokio::test]
async fn une_video_se_fait_plusieurs_fois_avec_des_graines_differentes() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let proposee = proposer(&banc, "create_video", &json!({ "prompt": "Le vent" }), false).await;
    let deux = reviser(&banc, &proposee, &json!({ "nombre": 2 })).await;
    creer(&banc, &deux).await;
    let suite = banc
        .createur
        .suivante(deux["series"]["id"].as_str().unwrap())
        .await
        .unwrap();
    creer(&banc, &suite).await;
    let recus = banc.moteur.recus();
    assert_eq!(recus.len(), 2);
    assert_ne!(recus[0]["parameters"]["seed"], recus[1]["parameters"]["seed"]);
    assert_ne!(recus[0]["id"], recus[1]["id"]);
    assert_eq!(recus[0]["parameters"]["frames"], recus[1]["parameters"]["frames"]);
}

/// La mémoire de la carte n'a pas suffi : une taille plus petite du même format, que `tools/revise` prend.
#[tokio::test]
async fn faute_de_memoire_une_taille_plus_petite_est_proposee() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    *banc.moteur.conduite.lock().unwrap() = Conduite::SansMemoire;
    let demande = json!({ "prompt": "Le vent", "workflow": workflow_de("ltx25"), "stage": "final" });
    let proposee = proposer(&banc, "create_video", &demande, true).await;
    let rate = creer(&banc, &proposee).await;
    assert_eq!(rate["state"], "error");
    let refaire = &rate["refaire"];
    let avant = &proposee["plan"]["parameters"];
    let surface = |p: &Value| p["width"].as_i64().unwrap() * p["height"].as_i64().unwrap();
    assert!(surface(&refaire["change"]) < surface(avant), "{refaire}");
    let encore = proposer(&banc, "create_video", &demande, true).await;
    let revue = reviser(&banc, &encore, &refaire["change"]).await;
    assert_eq!(ligne(&revue, "taille").unwrap()["mot"], refaire["mot"]);
    assert_eq!(
        ligne(&revue, "format").unwrap()["mot"],
        ligne(&encore, "format").unwrap()["mot"]
    );
    // Une autre panne n'en propose pas.
    *banc.moteur.conduite.lock().unwrap() = Conduite::Echoue;
    let rate = creer(&banc, &revue).await;
    assert!(rate.get("refaire").is_none(), "{rate}");
}

/// Un autre modèle garde ce que l'utilisateur avait choisi : sa taille, sa graine, son nombre. Une série de prompts
/// différents ne se répète pas ; un prompt changé non plus ne perd rien.
#[tokio::test]
async fn un_autre_modele_garde_la_taille_la_graine_et_le_nombre_choisis() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let mut vue = proposer(&banc, "create_image", &json!({ "prompt": "Un renard" }), false).await;
    for change in [
        json!({ "width": 1344, "height": 768 }),
        json!({ "seed": 7, "nombre": 2 }),
        json!({ "workflow": workflow_de("moss") }),
        json!({ "prompt": "Un renard roux" }),
    ] {
        vue = reviser(&banc, &vue, &change).await;
    }
    let voulu = |vue: &Value| {
        assert_eq!(ligne(vue, "modele").unwrap()["mot"], "MOSS Image");
        assert_eq!(ligne(vue, "taille").unwrap()["mot"], "1344 × 768");
        assert_eq!(ligne(vue, "nombre").unwrap()["mot"], "× 2");
        assert_eq!(vue["plan"]["parameters"]["seed"], 7);
        assert_eq!(vue["plan"]["parameters"]["prompt"], "Un renard roux");
    };
    voulu(&vue);
    // Axolithe relancé : la proposition refaite de son appel reprend tout cela.
    let refaite = proposer(&banc, "create_image", &json!({ "prompt": "Un renard" }), false).await;
    let (reprise, entiere) = banc.createur.reprendre_les_modifs(refaite, &vue).await;
    assert!(entiere);
    voulu(&reprise);

    let serie = proposer(
        &banc,
        "create_image",
        &json!({ "prompt": "Un renard", "series": ["Un loup", "Un ours"] }),
        false,
    )
    .await;
    assert!(ligne(&serie, "nombre").is_none(), "{serie}");
    let refus = banc
        .createur
        .reviser(&json!({
            "requestId": serie["requestId"],
            "approvalToken": serie["approvalToken"],
            "edits": { "nombre": 2 },
        }))
        .await
        .unwrap_err();
    assert_eq!(refus.code, axolithe_core::Code::NombrePasIci);
}

/// Un modèle qui n'est pas sur l'ordinateur reste dans la liste, avec sa raison ; le demander la dit.
#[tokio::test]
async fn un_modele_absent_est_montre_avec_sa_raison() {
    let dossier = axolithe_essais::dossier().unwrap();
    let absent = json!({ "ready": false, "kind": "files", "reason": "Il manque un fichier." });
    let capacites = [("moss".to_string(), absent)].into_iter().collect();
    let banc = commun::banc_dans_le_monde(dossier.path(), Some(capacites), None);
    let vue = proposer(&banc, "create_image", &json!({ "prompt": "Un renard" }), false).await;
    let modeles = ligne(&vue, "modele").unwrap()["liste"].as_array().unwrap().clone();
    let moss = modeles.iter().find(|m| m["mot"] == "MOSS Image").unwrap();
    assert!(moss["eteint"].as_str().unwrap().starts_with("MOSS Image"), "{moss}");
    assert!(moss.get("change").is_none());
    let refus = banc
        .createur
        .reviser(&json!({
            "requestId": vue["requestId"],
            "approvalToken": vue["approvalToken"],
            "edits": { "workflow": workflow_de("moss") },
        }))
        .await
        .unwrap_err();
    assert_eq!(refus.texte(), moss["eteint"].as_str().unwrap());
}

/// Une carte ne change jamais de modèle pour un autre qui n'est pas là (lot 286) : gardé « à télécharger » sous la
/// carte, « Créer » faisait la vidéo avec le modèle d'avant.
#[tokio::test]
async fn un_modele_a_telecharger_ne_se_choisit_pas_sur_la_carte() {
    let dossier = axolithe_essais::dossier().unwrap();
    // Comme une installation neuve : son moteur est à télécharger (les fichiers du banc sont tous là).
    let absent = json!({ "ready": false, "engine": true, "reason": "Le moteur manque." });
    let capacites = [("minimax_h3".to_string(), absent)].into_iter().collect();
    let offre = json!({ "complete": true, "files": ["a"], "bytes": 1, "left": 1, "page": "" });
    let banc = commun::banc_dans_le_monde(dossier.path(), Some(capacites), Some(offre));
    let arguments = json!({ "prompt": "Une rue", "workflow": workflow_de("ltx25") });
    let vue = proposer(&banc, "create_video", &arguments, false).await;
    let refus = banc
        .createur
        .reviser(&json!({
            "requestId": vue["requestId"],
            "approvalToken": vue["approvalToken"],
            "edits": { "workflow": workflow_de("minimax_h3") },
        }))
        .await
        .unwrap_err();
    assert_eq!(refus.texte(), "MiniMax H3 Omni n’est pas sur cet ordinateur.");
    // La carte garde le sien, et « Créer » le fait.
    assert_eq!(creer(&banc, &vue).await["state"], "done");
    assert_eq!(banc.moteur.recus()[0]["pipeline"], "ltx25");
}

/// Un réglage changé sur la première image d'une série vaut pour toutes ; son prompt et sa graine sont à elle seule.
#[tokio::test]
async fn une_serie_garde_les_reglages_changes_sur_sa_premiere_image() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let demande = json!({ "prompt": "Un renard", "series": ["Un loup", "Un ours"] });
    let mut vue = proposer(&banc, "create_image", &demande, false).await;
    for change in [
        json!({ "workflow": workflow_de("moss") }),
        json!({ "width": 1344, "height": 768 }),
        json!({ "seed": 7 }),
        json!({ "prompt": "Un renard roux" }),
    ] {
        vue = reviser(&banc, &vue, &change).await;
    }
    let serie = vue["series"]["id"].as_str().unwrap().to_string();
    assert_eq!(creer(&banc, &vue).await["state"], "done");
    for (rang, prompt) in [(2, "Un loup"), (3, "Un ours")] {
        vue = banc.createur.suivante(&serie).await.unwrap();
        assert_eq!(vue["series"]["index"], json!(rang));
        assert_eq!(vue["autoAllow"], true, "elle suit la première");
        assert_eq!(ligne(&vue, "modele").unwrap()["mot"], "MOSS Image");
        assert_eq!(ligne(&vue, "taille").unwrap()["mot"], "1344 × 768");
        assert_eq!(vue["plan"]["parameters"]["prompt"], prompt);
        assert_ne!(vue["plan"]["parameters"]["seed"], 7);
        let fini = creer(&banc, &vue).await;
        assert_eq!((&fini["state"], &fini["phase"]), (&json!("done"), &json!("fin")));
    }
    assert!(banc.createur.suivante(&serie).await.is_err(), "la série est finie");
}

/// Une suite que personne n'a demandée devient une nouvelle vidéo (lot 286) : elle garde ce que l'appel disait, la
/// graine et le format compris.
#[tokio::test]
async fn une_suite_non_demandee_garde_la_graine_de_l_appel() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let (_, video) = sources(&banc).await;
    let arguments = json!({ "prompt": "Une rue à l’aube", "source": video, "seed": 999_999, "format": "9:16" });
    let contexte = Contexte {
        conversation: CONVERSATION.into(),
        tour: uuid::Uuid::new_v4().to_string(),
        messages: vec![json!({ "role": "user", "content": "Change la lumière, mets l’aube." })],
        ..Contexte::default()
    };
    let vue = banc
        .createur
        .proposer(&[appel("extend_video", &arguments)], contexte)
        .await
        .unwrap();
    assert_eq!(vue["tool"], "create_video", "{vue}");
    let reglages = &vue["plan"]["parameters"];
    assert_eq!(reglages["seed"], 999_999, "{vue}");
    assert!(reglages["width"].as_u64() < reglages["height"].as_u64(), "{vue}");
    assert!(!vue["notes"].to_string().contains("son format"), "{vue}");
}

/// Une proposition déjà montrée se laisse à la file, une fois, avec de quoi la refaire ; pas celle du modèle, dont le
/// tour attend la réponse.
#[tokio::test]
async fn une_proposition_montree_se_laisse_a_la_file() {
    let dossier = axolithe_essais::dossier().unwrap();
    let banc = banc_dans(dossier.path());
    let laisser = |vue: &Value| {
        banc.createur.laisser_a_la_file(
            vue["requestId"].as_str().unwrap(),
            vue["approvalToken"].as_str().unwrap(),
            CONVERSATION,
        )
    };
    let du_modele = proposer(&banc, "create_image", &json!({ "prompt": "Un renard" }), false).await;
    assert_eq!(
        laisser(&du_modele).unwrap_err().code,
        axolithe_core::Code::ActionInvalide
    );

    let montree = proposer(&banc, "create_image", &json!({ "prompt": "Un renard" }), true).await;
    let montree = reviser(&banc, &montree, &json!({ "width": 1344, "height": 768 })).await;
    let gardee = laisser(&montree).unwrap();
    assert_eq!((gardee.media.as_str(), gardee.prompt.as_str()), ("image", "Un renard"));
    assert_eq!(gardee.modele, montree["workflowName"].as_str().unwrap());
    assert_eq!(gardee.demande["proposition"]["callId"], montree["call"]["id"]);
    assert_eq!(gardee.demande["modifs"], json!([{ "width": 1344, "height": 768 }]));
    assert!(laisser(&montree).is_err(), "une seule fois");
    banc.createur
        .reprendre_a_la_file(montree["requestId"].as_str().unwrap());
    laisser(&montree).unwrap();
    let fini = creer(&banc, &montree).await;
    assert_eq!(fini["state"], "done", "{fini}");

    // « Refaire » : la prise qu'elle refait est gardée avec elle.
    let prise = fini["record"]["id"].as_str().unwrap();
    let refaite = banc.createur.refaire(CONVERSATION, prise, 0).await.unwrap();
    assert_eq!(laisser(&refaite).unwrap().demande["refaite"]["output_id"], prise);
    let sous = banc
        .createur
        .refaire_sous(CONVERSATION, prise, 0, "call_garde".into())
        .await
        .unwrap();
    assert_eq!(sous["call"]["id"], "call_garde");
}

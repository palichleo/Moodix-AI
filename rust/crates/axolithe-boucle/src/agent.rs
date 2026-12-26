//! La capacité Agent vue de la boucle : les outils d'`axolithe-outils` donnés au modèle en plus de ceux de la
//! création, et ce qu'un de leurs appels est pour le tour (son étape). Éteinte, rien de ce qui part au modèle ne
//! change : `Modeles::agent` ne donne alors aucune boîte.
//!
//! Une création reste seule dans sa réponse ; des appels d'agent qui se suivent dans une même réponse sont faits
//! dans l'ordre (`conduite::agent`).

use serde_json::{Value, json};

use axolithe_core::Code;
use axolithe_outils::anciennes;
use axolithe_outils::apercu::Aveugle;
use axolithe_outils::{Boite, FinDeCommande, Rendu};
use axolithe_store::apercus::vue::{Etat, Gardee, Vue};
use axolithe_store::etapes::{Genre, Issue};
use axolithe_store::web::{PageLue, Recherche, Trouve};

/// La clé du message, interne au tour, qui montre au modèle l'image lue par un appel : ses pixels ne sont jamais
/// gardés avec la conversation, comme ceux d'une prise lue (`outputId`).
pub const IMAGE_LUE: &str = "imageLue";

/// Les outils d'agent et leurs consignes ajoutés à la demande au modèle (`charge`) ; `definitions` les connaît
/// ensuite. Plusieurs appels par réponse sont permis.
pub fn ajouter(charge: &mut Value, definitions: &mut Vec<Value>, boite: &Boite) {
    let outils = boite.pour_le_modele();
    if let Some(objet) = charge.as_object_mut() {
        if let Some(liste) = objet.entry("tools").or_insert_with(|| json!([])).as_array_mut() {
            liste.extend(outils.iter().cloned());
        }
        objet.insert("tool_choice".into(), json!("auto"));
        // `recall` seul, l'Agent éteint : ce que la création permet ne change pas.
        let plusieurs = !crate::anciennes::lui_seul(boite);
        objet.insert("parallel_tool_calls".into(), json!(plusieurs));
        if !boite.consignes().is_empty()
            && let Some(systeme) = objet
                .get_mut("messages")
                .and_then(Value::as_array_mut)
                .and_then(|messages| messages.first_mut())
            && systeme["role"] == "system"
            && let Some(texte) = systeme["content"].as_str()
        {
            let entre = if texte.is_empty() { "" } else { "\n\n" };
            systeme["content"] = json!(format!("{texte}{entre}{}", boite.consignes()));
        }
    }
    definitions.extend(outils);
}

/// Ce que l'utilisateur a demandé en dernier, son texte seul ; vide quand il n'a rien écrit.
pub fn demande(messages: &[Value]) -> String {
    let Some(message) = messages.iter().rev().find(|message| message["role"] == "user") else {
        return String::new();
    };
    match &message["content"] {
        Value::String(texte) => texte.clone(),
        Value::Array(parties) => parties
            .iter()
            .filter_map(|partie| partie["text"].as_str())
            .collect::<Vec<_>>()
            .join(" "),
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::Object(_) => String::new(),
    }
}

/// Ce que le modèle lit des appels de sa réponse qui n'ont pas été faits (`noms`) : ceux au-delà du plafond, ceux
/// écrits après une création ou un outil qui n'existe pas.
pub fn pas_faits(noms: &[String]) -> String {
    let mut comptes: Vec<(&str, usize)> = Vec::new();
    for nom in noms {
        let nom = if nom.is_empty() { "unnamed" } else { nom.as_str() };
        match comptes.iter_mut().find(|(sien, _)| *sien == nom) {
            Some((_, combien)) => *combien += 1,
            None => comptes.push((nom, 1)),
        }
    }
    let dits: Vec<String> = comptes
        .into_iter()
        .map(|(nom, combien)| match combien {
            1 => nom.to_string(),
            _ => format!("{nom} (x{combien})"),
        })
        .collect();
    format!(
        "Error: {} tool call(s) of your last answer were not run: {}. One answer runs its first agent tool calls, {} at \
         most, and stops at the first other tool. Call them again in your next answer if you still need them.",
        noms.len(),
        dits.join(", "),
        axolithe_store::messages::APPELS_MAX,
    )
}

/// L'outil d'agent que l'appel `nom` vise (son nom exact, sans tenir compte de la casse, ou un nom d'un autre
/// outil) ; rien quand ce n'en est pas un.
pub fn outil_vise(boite: &Boite, nom: &str) -> Option<String> {
    boite.trouver(nom).map(|outil| outil.spec().nom.clone())
}

/// Ce que vise l'appel `nom(ecrit)` (le chemin, le motif, la commande), dit avant qu'il ne parte : la page le montre
/// pendant qu'il se fait (21/12 : le bloc d'une commande la dit dès qu'elle commence). Vide quand l'appel est mal
/// formé : l'outil le dira au modèle.
pub fn vise(boite: &Boite, nom: &str, ecrit: &str) -> String {
    let Some(outil) = boite.trouver(nom) else {
        return String::new();
    };
    axolithe_outils::arguments::lire(ecrit)
        .and_then(|saisis| axolithe_outils::arguments::reparer(saisis, &outil.spec().parametres))
        .map(|saisis| outil.decrire(&saisis))
        .unwrap_or_default()
}

/// L'étape d'un appel d'agent, d'après son outil ; rien pour le plan, qui se montre à part et n'est pas une étape,
/// ni pour un outil que la frise ne connaît pas : elle ne dit jamais « Lit » pour un appel qui ne lit pas.
pub fn genre(outil: &str) -> Option<Genre> {
    match outil {
        "read" | "webfetch" => Some(Genre::Lit),
        "glob" | "grep" | "websearch" | "recall" => Some(Genre::Cherche),
        "write" | "edit" | "move" => Some(Genre::Ecrit),
        "shell" => Some(Genre::Commande),
        "preview" => Some(Genre::Montre),
        "stop_program" => Some(Genre::Arrete),
        _ => None,
    }
}

/// L'étape de l'appel `outil(ecrit)` : `recall` cherche, ou lit la conversation qu'il ouvre.
pub fn genre_de_l_appel(outil: &str, ecrit: &str) -> Option<Genre> {
    let ouvre =
        || axolithe_outils::arguments::lire(ecrit).is_ok_and(|saisis| saisis.get("open").is_some_and(|n| !n.is_null()));
    if outil == anciennes::NOM && ouvre() {
        return Some(Genre::Lit);
    }
    genre(outil)
}

/// Le résumé de l'étape d'un appel fait : ce qu'il visait, ou le nom de la conversation qu'il a ouverte.
pub fn resume(sortie: &axolithe_outils::Sortie) -> &str {
    if let Rendu::Conversations { titre, .. } = &sortie.rendu
        && !titre.is_empty()
    {
        return titre;
    }
    &sortie.detail
}

/// Un appel de `outil` ne fait que lire : ceux qui se suivent dans une réponse se font ensemble.
pub fn ne_fait_que_lire(outil: &str) -> bool {
    matches!(genre(outil), Some(Genre::Lit | Genre::Cherche))
}

/// La page du web qui se lit (`webfetch`) : son adresse et son site.
pub fn page_en_cours(adresse: &str) -> PageLue {
    PageLue {
        adresse: adresse.trim().to_string(),
        site: axolithe_outils::web::site(adresse),
        ..PageLue::default()
    }
    .tenue()
}

/// La page lue, d'après ce que l'outil a rendu au modèle (`URL: …`, `Title: …`, une ligne vide, le texte) : son
/// adresse finale, son titre, le début de son texte ; ou l'erreur exacte qu'il a lue. Une image n'a ni titre ni texte.
pub fn page_lue(adresse: &str, rendu: &Rendu, echoue: bool) -> PageLue {
    let mut page = page_en_cours(adresse);
    match rendu {
        Rendu::Texte(texte) if echoue => {
            page.erreur = Some(texte.strip_prefix("Error: ").unwrap_or(texte).to_string());
        }
        Rendu::Texte(texte) => {
            let (tete, corps) = texte.split_once("\n\n").unwrap_or((texte, ""));
            for ligne in tete.lines() {
                if let Some(finale) = ligne.strip_prefix("URL: ") {
                    page.adresse = finale.to_string();
                    page.site = axolithe_outils::web::site(finale);
                } else if let Some(titre) = ligne.strip_prefix("Title: ") {
                    page.titre = Some(titre.to_string());
                }
            }
            page.extrait = Some(corps.to_string());
        }
        Rendu::Image { .. }
        | Rendu::Commande { .. }
        | Rendu::Ecriture { .. }
        | Rendu::Conversations { .. }
        | Rendu::Apercu { .. } => {}
    }
    page.tenue()
}

/// Comment l'étape d'un appel a fini, d'après ce que l'outil a rendu ; `refuse` : l'accord lui a été refusé. Rien
/// quand il a fait ce qu'il devait.
pub fn issue(rendu: &Rendu, echoue: bool, refuse: bool) -> Option<(Issue, Option<i32>)> {
    match rendu {
        _ if echoue && refuse => Some((Issue::Refuse, None)),
        _ if echoue => Some((Issue::Echec, None)),
        Rendu::Commande { fin, .. } => match fin {
            // Elle continue : sa fin se dira à part.
            FinDeCommande::Code(Some(0)) | FinDeCommande::Continue(_) => None,
            FinDeCommande::Code(code) => Some((Issue::Echec, *code)),
            FinDeCommande::Delai => Some((Issue::Delai, None)),
        },
        Rendu::Texte(_)
        | Rendu::Ecriture { .. }
        | Rendu::Image { .. }
        | Rendu::Conversations { .. }
        | Rendu::Apercu { .. } => None,
    }
}

/// Ce qu'une écriture a changé, tel que son étape le garde.
pub fn lignes(changees: axolithe_outils::Lignes) -> axolithe_store::etapes::Lignes {
    let compte = |nombre: usize| u64::try_from(nombre).unwrap_or(u64::MAX);
    axolithe_store::etapes::Lignes {
        plus: compte(changees.plus),
        moins: compte(changees.moins),
        cree: changees.cree,
    }
}

/// La maquette que l'appel `preview` de `chemin` a montrée, telle que son étape la garde ; ou l'erreur exacte que le modèle
/// a lue.
pub fn apercu(chemin: &str, rendu: &Rendu) -> Vue {
    let Rendu::Apercu { montree, .. } = rendu else {
        let erreur = rendu.texte();
        return Vue {
            etat: Etat::Erreur,
            nom: chemin.rsplit(['/', '\\']).next().unwrap_or(chemin).to_string(),
            version: None,
            defauts: None,
            // Sa première ligne : la suite dit au modèle quoi faire.
            erreur: erreur
                .strip_prefix("Error: ")
                .unwrap_or(erreur)
                .lines()
                .next()
                .map(str::to_string),
        }
        .tenue();
    };
    let (defauts, pourquoi) = match montree.defauts {
        Ok(defauts) => (Some(defauts), None),
        Err(Aveugle::SansPage) => (None, Some(Code::ApercuSansPage)),
        Err(Aveugle::Cachee) => (None, Some(Code::ApercuCachee)),
        Err(Aveugle::SansReponse) => (None, Some(Code::ApercuSansReponse)),
        Err(Aveugle::Arretee) => (None, Some(Code::ApercuArrete)),
        Err(Aveugle::Partie) => (None, Some(Code::ApercuPartie)),
    };
    Vue {
        etat: match montree.defauts {
            Err(Aveugle::Arretee | Aveugle::Partie) => Etat::Arretee,
            _ if montree.regardee => Etat::Regardee,
            _ => Etat::Affichee,
        },
        nom: montree.nom.clone(),
        version: Some(Gardee {
            numero: montree.gardee.numero,
            version: montree.gardee.version,
            largeur: montree.ecran.largeur,
            hauteur: montree.ecran.hauteur,
        }),
        defauts,
        erreur: pourquoi.map(|code| axolithe_core::textes::texte(code, &[])),
    }
    .tenue()
}

/// La recherche sur le web qui se fait (`websearch`) : sa requête.
pub fn recherche_en_cours(requete: &str) -> Recherche {
    Recherche {
        requete: requete.trim().to_string(),
        ..Recherche::default()
    }
    .tenue()
}

/// La recherche faite, d'après ce que l'outil a rendu au modèle (`## [titre](adresse)`, puis les extraits) : ses
/// résultats et le début des extraits du premier ; ou l'erreur exacte qu'il a lue. Rien trouvé : aucun résultat.
pub fn recherche_faite(requete: &str, rendu: &Rendu, echoue: bool) -> Recherche {
    let mut recherche = Recherche {
        finie: true,
        ..recherche_en_cours(requete)
    };
    let Rendu::Texte(texte) = rendu else {
        return recherche;
    };
    if echoue {
        recherche.erreur = Some(texte.strip_prefix("Error: ").unwrap_or(texte).to_string());
        return recherche.tenue();
    }
    let mut extrait: Vec<&str> = Vec::new();
    for ligne in texte.lines() {
        let titre = ligne
            .strip_prefix("## [")
            .and_then(|reste| reste.strip_suffix(')'))
            .and_then(|reste| reste.rsplit_once("]( ").or_else(|| reste.rsplit_once("](")));
        if let Some((titre, adresse)) = titre {
            recherche.resultats.push(Trouve {
                adresse: adresse.to_string(),
                site: axolithe_outils::web::site(adresse),
                titre: Some(titre.to_string()).filter(|titre| titre != adresse),
            });
        } else if recherche.resultats.len() == 1 && !ligne.starts_with("Published: ") {
            extrait.push(ligne);
        }
    }
    recherche.extrait = Some(extrait.join("\n"));
    recherche.tenue()
}

#[cfg(test)]
mod essais {
    use super::*;
    use axolithe_outils::{Limites, Options, Workspace, outils_d_agent};

    fn boite(dossier: &std::path::Path) -> Boite {
        outils_d_agent(Options {
            workspace: Workspace::dossier(dossier).expect("workspace"),
            creation: true,
            limites: Limites {
                octets: 8 * 1024,
                dossier: None,
            },
            images: None,
            interprete: Some(axolithe_outils::commande::Interprete::new(std::path::Path::new("bash"))),
            web: Some(
                axolithe_outils::web::Toile::pour_essais(&[], &[])
                    .expect("toile")
                    .into(),
            ),
            recherche: Some(axolithe_outils::web::Exa::pour_essais(
                axolithe_outils::web::Toile::pour_essais(&[], &[]).expect("toile"),
                "https://exa.test/mcp",
            )),
        })
    }

    #[test]
    fn chaque_outil_d_agent_a_son_etape_et_se_garde_dans_la_conversation() {
        let dossier = tempfile::tempdir().expect("dossier");
        let boite = boite(dossier.path());
        let noms: Vec<String> = boite.outils().iter().map(|o| o.spec().nom.clone()).collect();
        assert_eq!(
            noms,
            [
                "read",
                "glob",
                "grep",
                "edit",
                "write",
                "move",
                "shell",
                "webfetch",
                "websearch",
                "todowrite"
            ]
        );
        // L'historique les accepte tous (axolithe-store, qui ne connaît pas cette crate) ; le plan sous son nom à lui.
        assert_eq!(axolithe_store::messages::PLAN, axolithe_outils::plan::NOM);
        for nom in &noms {
            assert!(
                axolithe_store::messages::OUTILS_D_AGENT.contains(&nom.as_str())
                    || nom == axolithe_store::messages::PLAN,
                "{nom}"
            );
        }
        let genres: Vec<Option<&str>> = noms.iter().map(|n| genre(n).map(Genre::nom)).collect();
        assert_eq!(
            genres,
            [
                Some("lit"),
                Some("cherche"),
                Some("cherche"),
                Some("ecrit"),
                Some("ecrit"),
                Some("ecrit"),
                Some("commande"),
                Some("lit"),
                Some("cherche"),
                None
            ]
        );
        assert_eq!(outil_vise(&boite, "bash").as_deref(), Some("shell"));
        assert_eq!(outil_vise(&boite, "create_image"), None);
        // Un nom que la frise ne connaît pas n'y est jamais dit « Lit ».
        assert_eq!(genre("lire_fichier"), None);
        assert_eq!(genre("create_image"), None);
        // La maquette, ajoutée par le serveur, a son étape et se garde aussi.
        assert_eq!(genre(axolithe_outils::apercu::NOM), Some(Genre::Montre));
        assert!(axolithe_store::messages::OUTILS_D_AGENT.contains(&axolithe_outils::apercu::NOM));
        assert!(!ne_fait_que_lire(axolithe_outils::apercu::NOM));
    }

    #[test]
    fn une_maquette_montree_se_garde_avec_son_etape_ou_l_erreur_exacte() {
        use axolithe_outils::apercu::{Ecran, Gardee, Montree};
        let montree = |defauts, regardee| Rendu::Apercu {
            texte: "vue".into(),
            image: None,
            montree: Box::new(Montree {
                nom: "accueil.html".into(),
                gardee: Gardee { numero: 3, version: 2 },
                ecran: Ecran {
                    largeur: 1280,
                    hauteur: 800,
                },
                defauts,
                regardee,
            }),
        };
        let gardee = |rendu: &Rendu| apercu("site/accueil.html", rendu).json();
        let commun = json!({"nom": "accueil.html", "numero": 3, "version": 2, "largeur": 1280, "hauteur": 800});
        let avec = |plus: Value| {
            let mut tout = commun.clone();
            if let (Some(tout), Value::Object(plus)) = (tout.as_object_mut(), plus) {
                tout.extend(plus);
            }
            tout
        };
        assert_eq!(
            gardee(&montree(Ok(2), false)),
            avec(json!({"etat": "affichee", "defauts": 2}))
        );
        assert_eq!(
            gardee(&montree(Ok(0), true)),
            avec(json!({"etat": "regardee", "defauts": 0}))
        );
        assert_eq!(
            gardee(&montree(Err(Aveugle::SansPage), false)),
            avec(json!({"etat": "affichee", "erreur": "Pas vérifiée : aucune page d’Axolithe n’était ouverte."}))
        );
        assert_eq!(
            gardee(&montree(Err(Aveugle::Arretee), false)),
            avec(json!({"etat": "arretee", "erreur": "Arrêtée : son script tournait sans fin."}))
        );
        assert_eq!(
            gardee(&montree(Err(Aveugle::Partie), false)),
            avec(json!({"etat": "arretee", "erreur": "Arrêtée : elle a voulu ouvrir une autre page."}))
        );
        assert_eq!(
            gardee(&Rendu::Texte(
                "Error: File not found: accueil.html\nCreate it first.".into()
            )),
            json!({"etat": "erreur", "nom": "accueil.html", "erreur": "File not found: accueil.html"})
        );
    }

    #[test]
    fn une_page_lue_dit_son_adresse_finale_son_titre_et_le_debut_de_son_texte_ou_son_erreur() {
        let en_cours = page_en_cours(" https://www.docs.rs/reqwest ");
        assert_eq!(
            (en_cours.adresse.as_str(), en_cours.site.as_str()),
            ("https://www.docs.rs/reqwest", "docs.rs")
        );
        assert_eq!((en_cours.titre, en_cours.extrait, en_cours.erreur), (None, None, None));
        let rendu = Rendu::Texte(
            "URL: https://docs.rs/reqwest/latest/\nTitle: reqwest - Rust\n\n# reqwest\n\nUn client.".into(),
        );
        let lue = page_lue("https://docs.rs/reqwest", &rendu, false);
        assert_eq!(lue.adresse, "https://docs.rs/reqwest/latest/");
        assert_eq!(lue.titre.as_deref(), Some("reqwest - Rust"));
        assert_eq!(lue.extrait.as_deref(), Some("# reqwest\n\nUn client."));
        assert_eq!(lue.erreur, None);
        // Redirigée vers un autre site : le site est celui de la page lue.
        let ailleurs = Rendu::Texte("URL: https://exemple.test/a\n\nTexte".into());
        assert_eq!(page_lue("https://court.test/x", &ailleurs, false).site, "exemple.test");
        let echec = Rendu::Texte("Error: Request timed out after 30 s".into());
        let ratee = page_lue("https://lent.test/", &echec, true);
        assert_eq!(ratee.erreur.as_deref(), Some("Request timed out after 30 s"));
        assert_eq!((ratee.site.as_str(), ratee.extrait), ("lent.test", None));
        let image = Rendu::Image {
            adresse: "data:image/png;base64,AA".into(),
            texte: "Image fetched from https://i.test/a.png".into(),
        };
        let vue = page_lue("https://i.test/a.png", &image, false);
        assert_eq!((vue.titre, vue.extrait, vue.erreur), (None, None, None));
    }

    #[test]
    fn une_recherche_faite_dit_ses_resultats_et_le_debut_du_premier_ou_son_erreur() {
        let en_cours = recherche_en_cours(" webview2 avif ");
        assert_eq!((en_cours.requete.as_str(), en_cours.finie), ("webview2 avif", false));
        let rendu = Rendu::Texte(
            "## [AVIF image format](https://caniuse.com/avif)\nPublished: 2026-03-01T00:00:00.000Z\n\nLe décodage AVIF.\n\nEncore.\n\n## [https://www.web.dev/a](https://www.web.dev/a)\n\nAutre.".into(),
        );
        let faite = recherche_faite("webview2 avif", &rendu, false);
        assert!(faite.finie);
        assert_eq!(
            faite.resultats,
            [
                Trouve {
                    adresse: "https://caniuse.com/avif".into(),
                    site: "caniuse.com".into(),
                    titre: Some("AVIF image format".into())
                },
                Trouve {
                    adresse: "https://www.web.dev/a".into(),
                    site: "web.dev".into(),
                    titre: None
                },
            ]
        );
        assert_eq!(faite.extrait.as_deref(), Some("Le décodage AVIF.\n\nEncore."));
        let rien = recherche_faite(
            "x",
            &Rendu::Texte("No search results found. Please try a different query.".into()),
            false,
        );
        assert!(rien.finie && rien.resultats.is_empty() && rien.erreur.is_none());
        let ratee = recherche_faite(
            "x",
            &Rendu::Texte("Error: Web search rate limited (HTTP 429)".into()),
            true,
        );
        assert_eq!(ratee.erreur.as_deref(), Some("Web search rate limited (HTTP 429)"));
    }

    #[test]
    fn ce_que_vise_un_appel_se_dit_avant_qu_il_parte() {
        let dossier = tempfile::tempdir().expect("dossier");
        let boite = boite(dossier.path());
        assert_eq!(
            vise(&boite, "shell", r#"{"command":"find . -name x"}"#),
            "find . -name x"
        );
        // Réparé comme l'outil le lira : un alias, un nom d'argument d'un autre outil.
        assert_eq!(vise(&boite, "bash", r#"{"cmd":"ls"}"#), "ls");
        assert_eq!(vise(&boite, "read", r#"{"file_path":"a.txt"}"#), "a.txt");
        // Mal formé ou inconnu : rien, l'outil le dira au modèle.
        assert_eq!(vise(&boite, "shell", "{"), "");
        assert_eq!(vise(&boite, "inconnu", "{}"), "");
    }

    #[test]
    fn les_outils_et_les_consignes_rejoignent_la_demande() {
        let dossier = tempfile::tempdir().expect("dossier");
        let boite = boite(dossier.path());
        let creation = json!({"type": "function", "function": {"name": "create_image"}});
        let mut charge = json!({
            "messages": [{"role": "system", "content": "Axolithe."}, {"role": "user", "content": "Bonjour"}],
            "tools": [creation.clone()],
            "tool_choice": "auto",
            "parallel_tool_calls": false,
        });
        let mut definitions = vec![creation.clone()];
        ajouter(&mut charge, &mut definitions, &boite);
        assert_eq!(definitions.len(), 11);
        assert_eq!(charge["tools"][0], creation);
        assert_eq!(charge["tools"][1]["function"]["name"], "read");
        assert_eq!(charge["parallel_tool_calls"], true);
        let systeme = charge["messages"][0]["content"].as_str().expect("texte");
        assert!(systeme.starts_with("Axolithe.\n\nYou have two roles in Axolithe: "));
        assert!(systeme.contains("\n\n# Environment\n"));
        assert_eq!(charge["messages"][1]["content"], "Bonjour");
        // Des appels laissés : le modèle lit lesquels, une fois chacun.
        let laisses = pas_faits(&["read".into(), "create_image".into(), "read".into(), String::new()]);
        assert!(
            laisses.starts_with(
                "Error: 4 tool call(s) of your last answer were not run: read (x2), create_image, unnamed. "
            )
        );
        // Sans outil de création (désactivés, ou plus offerts), les siens seulement.
        let mut seule = json!({"messages": [{"role": "system", "content": "Axolithe."}]});
        let mut aucune = Vec::new();
        ajouter(&mut seule, &mut aucune, &boite);
        assert_eq!(seule["tools"].as_array().map(Vec::len), Some(10));
        assert_eq!(seule["tool_choice"], "auto");
        // Un sous-agent n'a pas d'autres consignes : rien devant les siennes.
        let siennes = boite.consignes_d_un_sous_agent().to_string();
        let boite = boite.avec_consignes(siennes);
        let mut sienne = json!({"messages": [{"role": "system", "content": ""}]});
        ajouter(&mut sienne, &mut Vec::new(), &boite);
        let systeme = sienne["messages"][0]["content"].as_str().expect("texte");
        assert!(systeme.starts_with("Answer in the user's language; "));
        assert!(!systeme.contains("two roles") && !systeme.contains("creation"));
    }
}

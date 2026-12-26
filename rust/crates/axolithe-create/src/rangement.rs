//! Ranger une création de cet ordinateur : sa fiche gardée avant que le moteur ne la fasse, sa prise rangée d'après ce qu'il
//! rend, ce qu'elle laisse effacé quand elle n'aboutit pas (`#saveRecord` de lib/tool-runtime.mjs).

use std::path::{Path, PathBuf};

use axolithe_core::Probleme;
use axolithe_store::en_cours::{self, EnCours};
use axolithe_store::prises;
use serde_json::{Map, Value, json};

use crate::Media;
use crate::createur::Createur;
use crate::proposition::{self, Maquette, Proposition};

/// Les fichiers qu'une création écrit avant de les mettre à leur place (runner/media.py, runner/video/).
const FINS_TEMPORAIRES: [&str; 7] = [
    ".tmp.mp4",
    ".tmp.wav",
    ".tmp.mux.mp4",
    ".mux.mp4",
    ".png.tmp",
    ".wav.tmp",
    ".glb.tmp",
];

/// Ce qui reste d'une création qui n'est pas allée au bout, sous son nom (`leftTemporaries`).
fn effacer_les_temporaires(sorties: &Path, nom: &str) {
    if nom.is_empty() || nom.contains(['/', '\\']) || nom.contains("..") {
        return;
    }
    for fin in FINS_TEMPORAIRES {
        let _ = std::fs::remove_file(sorties.join(format!("{nom}{fin}")));
    }
}

impl Createur {
    /// La création gardée en base avant que le moteur ne la fasse : sa prise se rangera même si le serveur s'arrête.
    pub(crate) async fn garder_en_cours(
        &self,
        proposition: &Proposition,
        travail: &Value,
    ) -> Result<EnCours, Probleme> {
        let id = self.etat().travail.as_ref().map(|t| t.id.clone()).unwrap_or_default();
        let mut fiche = self.fiche_sans_sorties(proposition, travail, &id);
        let ecrite = self.historique_garde().await;
        if ecrite && let Some(Maquette::Guidee(guide)) = &proposition.maquette {
            self.garder_le_guide(guide, travail, &mut fiche).await;
        }
        let en_cours = EnCours {
            id,
            conversation: proposition.conversation.clone(),
            appel: proposition.id_d_appel().map(str::to_string),
            nom_de_sortie: axolithe_agent::valeur::dit(travail.get("outputName")),
            media: proposition.media.nom().to_string(),
            ecrite,
            commencee_le: axolithe_store::instants::maintenant(),
            fiche,
        };
        let garde = en_cours.clone();
        self.options()
            .base
            .faire(move |connexion| en_cours::garder(connexion, &garde))
            .await?;
        Ok(en_cours)
    }

    /// Le guide d'un clip gardé avec sa prise, pour « Refaire », et sa caméra dans sa fiche.
    async fn garder_le_guide(&self, guide: &proposition::Guide, travail: &Value, fiche: &mut Map<String, Value>) {
        let nom = axolithe_agent::valeur::dit(travail.get("outputName"));
        let (de, vers) = (
            PathBuf::from(&guide.chemin),
            proposition::guide_garde(&self.options().donnees, &nom),
        );
        let copie = tokio::task::spawn_blocking(move || {
            std::fs::create_dir_all(vers.parent().unwrap_or(Path::new(".")))?;
            std::fs::copy(de, &vers)
        })
        .await;
        let Some(parametres) = fiche.get_mut("parameters").and_then(Value::as_object_mut) else {
            return;
        };
        if let Some(camera) = &guide.camera {
            parametres.insert("guide_camera".into(), camera.clone());
        }
        match copie {
            Ok(Ok(_)) => {
                parametres.insert("guide".into(), json!(nom));
            }
            Ok(Err(erreur)) => tracing::warn!("guide de la prise non gardé : {erreur}"),
            Err(erreur) => tracing::warn!("guide de la prise non gardé : {erreur}"),
        }
    }

    /// Efface ce qu'une création sans prise a laissé sous son nom : ses fichiers temporaires, son guide.
    pub(crate) async fn effacer_les_restes(&self, nom: String) {
        let sorties = self.options().sorties.clone();
        let guide = proposition::guide_garde(&self.options().donnees, &nom);
        let _ = tokio::task::spawn_blocking(move || {
            effacer_les_temporaires(&sorties, &nom);
            if !nom.is_empty() && !nom.contains(['/', '\\']) {
                let _ = std::fs::remove_file(guide);
            }
        })
        .await;
    }

    /// L'historique est gardé (les préférences de la page) : la prise s'écrit dans la base.
    pub(crate) async fn historique_garde(&self) -> bool {
        axolithe_store::reglages::lire(&self.options().base, axolithe_store::reglages::Cle::Preferences)
            .await
            .ok()
            .flatten()
            .and_then(|p| p.get("saveHistory").cloned())
            != Some(Value::Bool(false))
    }

    /// La fiche de la prise à venir, sans ce que le moteur dira (`#saveRecord`, ce qui se sait avant).
    fn fiche_sans_sorties(&self, proposition: &Proposition, travail: &Value, id: &str) -> Map<String, Value> {
        let mut parametres = proposition.parametres();
        // Filmé de nouveau : les poses données au moteur restent ; la taille de son clip, qu'il comparait au fichier,
        // non (sa taille est celle à laquelle il a été filmé).
        if let Some(refilm) = &proposition.refilm
            && let Value::Object(poses) = axolithe_agent::passages::refilm::parametres(&refilm.camera, None)
        {
            parametres.extend(poses);
        }
        let places = axolithe_models::workflows::travail::places_decrites(&proposition.workflow).len();
        let n = proposition.entrees.len();
        parametres.insert("reference_count".into(), json!(n));
        parametres.insert("reference_capacity".into(), json!(places));
        parametres.insert(
            "reference_mode".into(),
            json!(if n > 0 { "pixels" } else { "not_provided" }),
        );
        parametres.insert("reference_default_count".into(), json!(0));
        parametres.insert("reference_defaults".into(), json!([]));
        parametres.insert("workflow_digest".into(), json!(proposition.empreinte));
        parametres.insert(
            "pipeline".into(),
            travail.get("pipeline").cloned().unwrap_or(Value::Null),
        );
        let loras: Vec<Value> = proposition
            .travail
            .get("loras")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|l| json!({ "id": l.get("id"), "strength": l.get("strength") }))
            .collect();
        parametres.insert("loras".into(), Value::Array(loras));
        parametres.insert(
            "references".into(),
            Value::Array(
                proposition
                    .entrees
                    .iter()
                    .map(|e| {
                        let mut e = e.clone();
                        e.shift_remove("url");
                        Value::Object(e)
                    })
                    .collect(),
            ),
        );
        parametres.insert("replay_args".into(), Value::Object(proposition.arguments.clone()));
        parametres.insert(
            "native_components".into(),
            proposition.travail.get("components").cloned().unwrap_or(Value::Null),
        );
        if let Some(brouillon) = proposition
            .arguments
            .get("reuse_output")
            .filter(|b| axolithe_store::js::vrai(Some(b)))
        {
            parametres.insert("reused_from".into(), brouillon.clone());
        }
        if let Some(de) = &proposition.refaite_de {
            parametres.insert("remade_from".into(), Value::Object(de.clone()));
        }
        if let Some(versions) = &proposition.versions {
            parametres.insert("versions".into(), json!(versions));
        }
        if !proposition.changes.is_empty() {
            parametres.insert("user_overrides".into(), Value::Object(proposition.changes.clone()));
        }
        if !proposition.notes.is_empty() || !proposition.note_tenues.is_empty() {
            let mut notes = proposition.notes.clone();
            if !proposition.note_tenues.is_empty() {
                notes.push(proposition.note_tenues.clone());
            }
            parametres.insert("routing_notes".into(), json!(notes));
        }
        if !proposition.styles.is_empty() {
            parametres.insert("styles".into(), Value::Array(proposition.styles.clone()));
        }
        if proposition.graine_donnee || proposition.changes.contains_key("seed") {
            parametres.insert("seed_given".into(), json!(true));
        }
        if let Some(camera) = &proposition.camera {
            parametres.insert("camera".into(), camera.json());
            parametres.insert("camera_prompt".into(), json!(axolithe_agent::camera::phrase(camera)));
        }
        if !proposition.distribution.is_empty() {
            parametres.insert("cast_prompt".into(), json!(proposition.distribution));
        }
        if let Some(refilm) = &proposition.refilm {
            parametres.insert("refilm".into(), refilm.camera.fiche());
        }
        if matches!(proposition.maquette, Some(Maquette::Guidee(_))) {
            parametres.insert("maquette".into(), json!(true));
        }
        parametres.shift_remove("prompt");
        // Un clip filmé sous un autre angle est la même scène : son prompt est celui de son clip.
        let prompt = if let Some(refilm) = &proposition.refilm {
            Some(refilm.prompt.clone())
        } else if proposition.camera.is_some() || !proposition.distribution.is_empty() {
            proposition
                .parametres()
                .get("prompt")
                .and_then(Value::as_str)
                .map(str::to_string)
        } else {
            travail
                .get("parameters")
                .and_then(|p| p.get("prompt"))
                .and_then(Value::as_str)
                .map(str::to_string)
        }
        .filter(|p| !p.is_empty())
        .unwrap_or_else(|| {
            std::iter::once(axolithe_agent::transcription::nom_fait(proposition.verbe()))
                .chain(
                    proposition
                        .entrees
                        .iter()
                        .map(|e| axolithe_agent::valeur::dit(e.get("label"))),
                )
                .collect::<Vec<_>>()
                .join(" · ")
        });
        let mut fiche = Map::new();
        if proposition.media != Media::Image {
            fiche.insert("mediaType".into(), json!(proposition.media.nom()));
        }
        fiche.insert("provider".into(), json!("native"));
        fiche.insert("id".into(), json!(id));
        fiche.insert("conversationId".into(), json!(proposition.conversation));
        if let Some(appel) = proposition.id_d_appel() {
            fiche.insert("callId".into(), json!(appel));
        }
        if let Some(bobine) = &proposition.bobine {
            fiche.insert("bobine".into(), bobine.clone());
        }
        fiche.insert("workflowId".into(), json!(proposition.workflow.id()));
        fiche.insert("workflowName".into(), json!(proposition.workflow.nom()));
        fiche.insert("prompt".into(), json!(prompt));
        fiche.insert("parameters".into(), Value::Object(parametres));
        fiche
    }

    /// La prise rangée (`#saveRecord`) d'après ce que le moteur rend, sa fiche écrite dans son fichier ; la création
    /// en cours retirée dans la même transaction. `durees` : celles comptées ; d'une prise reprise au lancement, le
    /// temps du moteur seul quand il se lit.
    pub(crate) async fn ranger(
        &self,
        en_cours: &EnCours,
        reponse: &Value,
        durees: Option<&Value>,
    ) -> Result<Map<String, Value>, Probleme> {
        let mut fiche = en_cours.fiche.clone();
        let dites = reponse.get("metadata").cloned().unwrap_or(Value::Null);
        let dessinees = dites.get("parameters").cloned().unwrap_or(Value::Null);
        if let Some(parametres) = fiche.get_mut("parameters").and_then(Value::as_object_mut) {
            let mut faits = Map::new();
            for cle in ["frames", "fps", "width", "height"] {
                let dessine = dessinees
                    .get(cle)
                    .filter(|v| axolithe_agent::valeur::fini(Some(v)).is_some());
                let valeur = if dessine.is_some() || !["frames", "fps"].contains(&cle) {
                    dessinees.get(cle)
                } else {
                    dites.get(cle)
                };
                if let Some(v) = valeur.filter(|v| axolithe_agent::valeur::fini(Some(v)).is_some()) {
                    faits.insert(cle.into(), v.clone());
                }
            }
            let suite = dites
                .get("continuation")
                .filter(|s| axolithe_store::js::vrai(Some(s)))
                .cloned();
            let utilise = dessinees
                .get("prompt")
                .and_then(Value::as_str)
                .filter(|p| !p.trim_matches(axolithe_core::json::espace).is_empty())
                .filter(|_| axolithe_store::js::vrai(parametres.get("expandPrompt")))
                .map(|p| p.chars().take(16000).collect::<String>());
            *parametres = ordonner(parametres, &faits, durees, suite, utilise);
        }
        fiche.insert("createdAt".into(), json!(axolithe_store::instants::maintenant()));
        let sorties: Vec<Value> = reponse
            .get("outputs")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|source| {
                let mut sortie = Map::new();
                sortie.insert("source".into(), source.clone());
                let taille = [source.get("width"), source.get("height")]
                    .iter()
                    .all(|v| axolithe_agent::valeur::entier(*v).is_some_and(|n| n > 0 && n <= 131_072));
                if taille {
                    sortie.insert("width".into(), source.get("width").cloned().unwrap_or(Value::Null));
                    sortie.insert("height".into(), source.get("height").cloned().unwrap_or(Value::Null));
                }
                Value::Object(sortie)
            })
            .collect();
        fiche.insert("outputs".into(), Value::Array(sorties));
        let session = self.options().session.clone();
        let entree = Value::Object(fiche);
        let id = en_cours.id.clone();
        let ecrite = en_cours.ecrite;
        let rangee = {
            let (session, entree) = (session.clone(), entree.clone());
            self.options()
                .base
                .faire(move |connexion| prises::mettre_et_finir(connexion, &session, &entree, ecrite, Some(&id)))
                .await
        };
        let rangee = match rangee {
            Ok(rangee) => rangee,
            Err(probleme) if ecrite => {
                let fait = match en_cours.media.as_str() {
                    "video" => "de la vidéo",
                    "audio" => "du son",
                    "object" => "de l’objet 3D",
                    _ => "de l’image",
                };
                if let Some(t) = self.etat().travail.as_mut() {
                    t.avertissement = Some(format!(
                        "Historique {fait} non enregistré : {} Les liens restent disponibles dans cette session.",
                        probleme.texte()
                    ));
                }
                // Sa ligne en cours reste : le lancement suivant la rangera (`reprendre_au_lancement`).
                let (session, entree) = (session.clone(), entree.clone());
                self.options()
                    .base
                    .faire(move |connexion| prises::mettre(connexion, &session, &entree, false))
                    .await?
            }
            Err(probleme) => return Err(probleme),
        };
        let sorties = self.options().sorties.clone();
        let version = self.options().version.clone();
        let ecrite_fiche = Value::Object(rangee.clone());
        let _ = tokio::task::spawn_blocking(move || {
            axolithe_media::fiche::ecrire_creation(&ecrite_fiche, &version, |rang| {
                let source = ecrite_fiche
                    .get("outputs")
                    .and_then(|s| s.get(rang))
                    .and_then(|s| s.get("source"))
                    .and_then(axolithe_store::medias::Source::depuis)?;
                axolithe_store::medias::fichier_genere(&sorties, &source)
                    .ok()
                    .map(|(chemin, _)| chemin)
            })
        })
        .await;
        Ok(rangee)
    }
}

/// Les paramètres d'une prise dans l'ordre de `#saveRecord` : ceux du travail (ce que le moteur a fait à leur place),
/// ce qu'il a fait de plus, ce que la création ajoute ; ses durées après l'empreinte du workflow, sa suite après ses
/// versions, le prompt réécrit à la fin.
fn ordonner(
    parametres: &Map<String, Value>,
    faits: &Map<String, Value>,
    durees: Option<&Value>,
    suite: Option<Value>,
    utilise: Option<String>,
) -> Map<String, Value> {
    const APRES_LA_SUITE: [&str; 9] = [
        "user_overrides",
        "routing_notes",
        "styles",
        "seed_given",
        "camera",
        "camera_prompt",
        "cast_prompt",
        "refilm",
        "maquette",
    ];
    let mut rangee = Map::new();
    let mut ajoutes = false;
    let mut suite = suite;
    for (cle, valeur) in parametres {
        if cle == "reference_count" && !ajoutes {
            for (fait, v) in faits {
                if !rangee.contains_key(fait) {
                    rangee.insert(fait.clone(), v.clone());
                }
            }
            ajoutes = true;
        }
        if ajoutes
            && APRES_LA_SUITE.contains(&cle.as_str())
            && let Some(s) = suite.take()
        {
            rangee.insert("continuation".into(), s);
        }
        let valeur = if ajoutes {
            valeur
        } else {
            faits.get(cle).unwrap_or(valeur)
        };
        rangee.insert(cle.clone(), valeur.clone());
        if cle == "workflow_digest"
            && let Some(durees) = durees
        {
            let moteur = durees.get("engine_ms").cloned().unwrap_or(Value::Null);
            rangee.insert("generation_duration_ms".into(), moteur.clone());
            rangee.insert("runner_duration_ms".into(), moteur);
            // Le temps entier, seulement quand il a été compté (une prise reprise au lancement n'a que celui du moteur).
            if durees.get("total_ms").is_some() {
                rangee.insert("generation_time".into(), durees.clone());
            }
        }
    }
    if let Some(s) = suite {
        rangee.insert("continuation".into(), s);
    }
    if let Some(utilise) = utilise {
        rangee.insert("expanded_prompt".into(), json!(utilise));
    }
    rangee
}

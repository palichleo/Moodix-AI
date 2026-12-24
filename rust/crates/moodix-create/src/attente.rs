//! Une proposition avant son accord : retenue, laissée à la file ou rendue par elle, amenée à la taille d'un film, son guide
//! de maquette donné, ou seulement prévue puis oubliée (`hold`, `sized`, `foreseen`, `attachGuide` de
//! lib/tool-runtime.mjs).

use std::path::Path;

use moodix_core::{Code, Probleme};
use serde_json::{Map, Value, json};

use crate::createur::Createur;
use crate::proposition::{self, Depart, Maquette, Proposition, Vie};

/// Une proposition déjà montrée, telle que la file la garde.
#[derive(Debug, Clone)]
pub struct PourLaFile {
    /// Son appel, ce que l'utilisateur y a changé, et la proposition elle-même tant qu'elle est là.
    pub demande: Value,
    pub media: String,
    pub modele: String,
    pub prompt: String,
}

impl Createur {
    /// Une proposition gardée pour « Générer » quoi que disent les réglages (`hold`) ; rend `false`, ce que sa page
    /// en lit (`autoAllow`).
    pub fn retenir(&self, id: &str) -> bool {
        if let Some(p) = self.etat().proposition(id) {
            p.depart = Depart::Retenue;
        }
        false
    }

    /// Acceptée, elle attend son tour dans la file : de plus récentes ne l'écartent pas.
    pub fn garder_pour_la_file(&self, id: &str) {
        if let Some(p) = self.etat().proposition(id) {
            p.vie = Vie::DansLaFile;
        }
    }

    /// Une proposition encore là, telle que sa carte la montre, et sa conversation.
    pub fn montree(&self, id: &str) -> Option<(String, Value)> {
        let mut proposition = self.etat().proposition(id).cloned()?;
        let vue = proposition::vue(&mut proposition, self.monde(), &self.monde().familles(), false);
        Some((proposition.conversation, vue))
    }

    /// Une proposition du Chat revenue après un refus ou un arrêt, laissée à la file. Rend sa vue.
    pub fn laisser_du_chat(&self, id: &str, jeton: &str, conversation: &str) -> Result<Value, Probleme> {
        let gardee = {
            let mut etat = self.etat();
            let Some(p) = etat.proposition(id) else {
                return Err(Probleme::new(Code::AppelExpire));
            };
            if p.jeton != jeton || p.conversation != conversation {
                return Err(Probleme::new(Code::ActionInvalide));
            }
            match p.vie {
                Vie::Proposee => p.vie = Vie::DansLaFile,
                Vie::DansLaFile => return Err(Probleme::new(Code::AppelExpire)),
                Vie::AttendUnTelechargement => {
                    return Err(Probleme::new(Code::ModeleAbsentIci).avec("nom", p.workflow.nom()));
                }
            }
            p.clone()
        };
        let mut gardee = gardee;
        Ok(proposition::vue(
            &mut gardee,
            self.monde(),
            &self.monde().familles(),
            false,
        ))
    }

    /// Ce que la file garde d'une création demandée à la main : de quoi la proposer de nouveau telle quelle.
    fn demande_de(p: &Proposition) -> Result<Value, Probleme> {
        let mut demande = json!({
            "name": p.verbe(),
            "arguments": Self::arguments_de(&p.appel)?,
            "styles": p.styles,
            "modifs": p.modifs,
            "proposition": { "requestId": p.id, "approvalToken": p.jeton, "callId": p.id_d_appel() },
        });
        if let Some(versions) = &p.versions {
            demande["versions"] = json!(versions);
        }
        if let Some(refaite) = &p.refaite_de {
            demande["refaite"] = json!(refaite);
        }
        // Le guide que la page a dessiné : son seul nom, dans le dossier des guides, et le mouvement qu'il joue.
        if let Some(Maquette::Guidee(guide)) = &p.maquette
            && let Some(nom) = Path::new(&guide.chemin).file_name()
        {
            demande["guide"] = json!({ "nom": nom.to_string_lossy(), "camera": guide.camera });
        }
        Ok(demande)
    }

    /// Une vidéo guidée proposée de nouveau (la file après un redémarrage, « Modifier ») reprend le guide déjà dessiné, tant
    /// qu'il est encore dans `dossier` et que la vidéo a gardé sa taille et sa longueur. Rend sa vue ; rien sinon : la page
    /// en dessine un autre.
    pub fn rendre_le_guide(&self, id: &str, guide: &Value, dossier: &Path) -> Option<Value> {
        let nom = guide.get("nom")?.as_str()?;
        // Un nom, jamais un chemin : ce qui revient de la conversation ne désigne aucun autre fichier.
        let racine = nom.strip_suffix(".mp4")?;
        uuid::Uuid::parse_str(racine).ok()?;
        let chemin = dossier.join(nom);
        if !chemin.is_file() {
            return None;
        }
        {
            let mut etat = self.etat();
            let p = etat.proposition(id)?;
            if p.maquette != Some(Maquette::Demandee) {
                return None;
            }
            p.maquette = Some(Maquette::Guidee(proposition::Guide {
                chemin: chemin.to_string_lossy().into_owned(),
                camera: guide.get("camera").filter(|c| c.is_object()).cloned(),
            }));
        }
        self.montree(id).map(|(_, vue)| vue)
    }

    /// Celle d'une création à la main déjà partie, par son appel ; rien pour une autre, ou d'avant ce lancement.
    pub fn demande_faite(&self, appel: &str) -> Option<Value> {
        let etat = self.etat();
        let faite = etat.faites.iter().rev().find(|p| p.id_d_appel() == Some(appel))?;
        faite.a_la_main.then(|| Self::demande_de(faite).ok()).flatten()
    }

    /// Une proposition déjà montrée, laissée à la file (`POST /api/file`). Rend de quoi la refaire si Moodix s'arrête avant
    /// son tour.
    pub fn laisser_a_la_file(&self, id: &str, jeton: &str, conversation: &str) -> Result<PourLaFile, Probleme> {
        let mut etat = self.etat();
        let Some(p) = etat.proposition(id) else {
            return Err(Probleme::new(Code::AppelExpire));
        };
        if p.jeton != jeton || p.conversation != conversation || !p.a_la_main {
            return Err(Probleme::new(Code::ActionInvalide));
        }
        match p.vie {
            Vie::Proposee => {}
            Vie::DansLaFile => return Err(Probleme::new(Code::AppelExpire)),
            Vie::AttendUnTelechargement => {
                return Err(Probleme::new(Code::ModeleAbsentIci).avec("nom", p.workflow.nom()));
            }
        }
        let demande = Self::demande_de(p)?;
        p.vie = Vie::DansLaFile;
        Ok(PourLaFile {
            demande,
            media: p.media.nom().into(),
            modele: p.workflow.nom().into(),
            prompt: moodix_agent::valeur::dit(p.parametres().get("prompt")),
        })
    }

    /// La file n'en a pas voulu : la proposition redevient ce qu'elle était.
    pub fn reprendre_a_la_file(&self, id: &str) {
        if let Some(p) = self.etat().proposition(id) {
            p.vie = Vie::Proposee;
        }
    }

    /// Encore là, à lancer telle quelle.
    pub fn connait(&self, id: &str) -> bool {
        self.etat().proposition(id).is_some()
    }

    /// Une proposition amenée à la taille d'un film de la Bobine (`sized`) : une version finale quand c'est une grande
    /// image pour son modèle, puis cette taille même quand le modèle la laisse régler.
    pub async fn a_la_taille(&self, proposee: Value, taille: &Value) -> Value {
        let largeur = moodix_agent::valeur::entier(taille.get("width")).filter(|l| *l > 0);
        let hauteur = moodix_agent::valeur::entier(taille.get("height")).filter(|h| *h > 0);
        let id = proposee
            .get("requestId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let gardee = self.etat().proposition(&id).map(|p| p.taille_source.is_none());
        let (Some(largeur), Some(hauteur), Some(true)) = (largeur, hauteur, gardee) else {
            return proposee;
        };
        let mut maintenant = proposee;
        let reglable = |vue: &Value, cle: &str| {
            vue.get("plan")
                .and_then(|p| p.get("editable"))
                .and_then(|e| e.get("parameters"))
                .and_then(Value::as_array)
                .is_some_and(|l| {
                    l.iter()
                        .any(|item| item.get("key").and_then(Value::as_str) == Some(cle))
                })
        };
        let montre = |vue: &Value, cle: &str| {
            vue.get("plan")
                .and_then(|p| p.get("parameters"))
                .and_then(|p| p.get(cle))
                .and_then(Value::as_f64)
                .unwrap_or(0.0)
        };
        let finale_possible = maintenant
            .get("plan")
            .and_then(|p| p.get("editable"))
            .and_then(|e| e.get("stages"))
            .and_then(Value::as_array)
            .is_some_and(|s| s.iter().any(|x| x.as_str() == Some("final")));
        let etape = maintenant
            .get("plan")
            .and_then(|p| p.get("parameters"))
            .and_then(|p| p.get("stage"))
            .cloned();
        if finale_possible
            && etape.as_ref().and_then(Value::as_str) != Some("final")
            && (largeur * hauteur) as f64 > montre(&maintenant, "width") * montre(&maintenant, "height") * 1.5
        {
            match self.reviser_par(&maintenant, json!({ "stage": "final" })).await {
                Ok(v) => maintenant = v,
                Err(_) => return maintenant,
            }
        }
        if (montre(&maintenant, "width") != largeur as f64 || montre(&maintenant, "height") != hauteur as f64)
            && reglable(&maintenant, "width")
            && reglable(&maintenant, "height")
            && let Ok(v) = self
                .reviser_par(&maintenant, json!({ "width": largeur, "height": hauteur }))
                .await
        {
            maintenant = v;
        }
        maintenant
    }

    async fn reviser_par(&self, vue: &Value, changements: Value) -> Result<Value, Probleme> {
        self.reviser(&json!({
            "requestId": vue.get("requestId"),
            "approvalToken": vue.get("approvalToken"),
            "edits": changements,
        }))
        .await
    }

    /// Ce qu'une proposition juste faite serait, et en combien de temps (`foreseen`) ; la proposition est oubliée, payante
    /// comprise.
    pub async fn prevue(&self, distant: &crate::distant::Distant, proposee: &Value) -> Value {
        let id = proposee.get("requestId").and_then(Value::as_str).unwrap_or_default();
        distant.refuser(id);
        let gardee = self.etat().retirer(id);
        let nom = proposee.get("workflowName").cloned().unwrap_or(json!(""));
        let Some(gardee) = gardee else {
            let mut vue = Map::new();
            vue.insert("workflowName".into(), nom);
            if let Some(manque) = proposee.get("missing").filter(|m| moodix_store::js::vrai(Some(m))) {
                vue.insert(
                    "missing".into(),
                    if manque.is_object() {
                        manque.clone()
                    } else {
                        json!(true)
                    },
                );
            }
            return Value::Object(vue);
        };
        let parametres = gardee.parametres();
        let images = moodix_agent::valeur::fini(parametres.get("frames")).unwrap_or(0.0);
        let fps = moodix_agent::valeur::fini(parametres.get("fps")).unwrap_or(0.0);
        let secondes = (!gardee.suite() && images > 0.0 && fps > 0.0).then(|| (images / fps * 1000.0).round() / 1000.0);
        let attendue = self
            .durees()
            .await
            .attendue(gardee.workflow.id(), &parametres, gardee.entrees.len());
        let mut vue = Map::new();
        vue.insert("workflowName".into(), json!(gardee.workflow.nom()));
        if let Some(s) = secondes {
            vue.insert("seconds".into(), moodix_core::json::nombre(s));
        }
        if let Some(a) = attendue {
            vue.insert(
                "expected".into(),
                json!({ "seconds": moodix_core::json::nombre(a.secondes), "exact": a.exacte }),
            );
        }
        Value::Object(vue)
    }

    /// La proposition pour laquelle un guide de maquette est dessiné (`guideWanted`).
    pub fn guide_voulu(&self, id: &str) -> Result<Map<String, Value>, Probleme> {
        let mut etat = self.etat();
        let proposition = etat.proposition(id).ok_or_else(|| Probleme::new(Code::AppelExpire))?;
        if proposition.maquette.is_none() {
            return Err(Probleme::new(Code::PasDeMaquette));
        }
        Ok(proposition.parametres())
    }

    /// Le guide écrit, donné à sa proposition : de sa taille et de sa longueur (`attachGuide`).
    pub fn donner_le_guide(
        &self,
        id: &str,
        guide: &Path,
        largeur: u32,
        hauteur: u32,
        images: u32,
        camera: Option<Value>,
    ) -> Result<Value, Probleme> {
        let parametres = self.guide_voulu(id)?;
        let lu = |cle: &str| moodix_agent::valeur::entier(parametres.get(cle));
        if lu("width") != Some(i64::from(largeur))
            || lu("height") != Some(i64::from(hauteur))
            || lu("frames") != Some(i64::from(images))
        {
            return Err(Probleme::new(Code::MaquetteNeCorrespondPas));
        }
        if let Some(p) = self.etat().proposition(id) {
            p.maquette = Some(Maquette::Guidee(proposition::Guide {
                chemin: guide.to_string_lossy().into_owned(),
                camera,
            }));
        }
        Ok(json!({ "attached": true, "width": largeur, "height": hauteur, "frames": images }))
    }
}

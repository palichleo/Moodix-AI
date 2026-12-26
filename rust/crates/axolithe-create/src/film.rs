//! Le film vu du Chat (`/api/film`) : tout ce que la page en montre en une seule vue, ses réglages, ses plans et où en
//! est chacun. La page ne connaît ni les modèles ni les tailles : elle renvoie un `change` tel quel (`film/change.rs`).

mod change;

use axolithe_agent::catalogue::Catalogue;
use axolithe_agent::film::plans::{Projet, modeles};
use axolithe_agent::passages::arrangeur::bobine::a_creer;
use axolithe_core::Code;
use axolithe_core::formats::{FORMATS, Taille, taille_convient, taille_la_plus_proche};
use axolithe_core::textes::texte as phrase;
use axolithe_store::bobines::modele;
use axolithe_store::file_creations::EtatDeLigne;
use axolithe_store::js::{self, au_millieme};
use serde_json::{Map, Value, json};

use crate::choix::{Possible, ligne, tailles};

/// Un plan du film dans la file des créations.
#[derive(Debug, Clone)]
pub struct EnFile {
    pub plan: String,
    /// Sa ligne, pour la relancer ou la retirer.
    pub ligne: String,
    pub etat: EtatDeLigne,
    /// La création en cours (`tools/job`).
    pub travail: Option<String>,
    pub erreur: Option<String>,
    /// La mémoire de la carte n'a pas suffi, à cette taille.
    pub sans_memoire: Option<Taille>,
}

/// De quoi lire un film.
pub struct Film<'a> {
    pub bobine: &'a Value,
    pub projet: Projet<'a>,
    pub catalogue: Catalogue<'a>,
    pub file: &'a [EnFile],
}

fn texte<'v>(objet: &'v Value, cle: &str) -> &'v str {
    objet.get(cle).and_then(Value::as_str).unwrap_or_default()
}

fn nombre(objet: &Value, cle: &str) -> f64 {
    objet.get(cle).and_then(Value::as_f64).unwrap_or(0.0)
}

fn points(taille: Taille) -> f64 {
    (taille.largeur * taille.hauteur) as f64
}

impl Film<'_> {
    /// La vue du film. `adresses` : l'aperçu et le fichier d'une prise, d'après sa fiche et le rang de sa sortie.
    pub fn vue(&self, adresses: &dyn Fn(&Value, usize) -> (Value, Value)) -> Map<String, Value> {
        let plans: Vec<Value> = self
            .plans()
            .iter()
            .enumerate()
            .map(|(rang, plan)| self.plan(rang, plan, adresses))
            .collect();
        let (min, max) = modeles::durees(self.modele());
        let mut vue = Map::new();
        for (cle, dela) in [("id", "id"), ("name", "name"), ("revision", "updatedAt")] {
            vue.insert(cle.into(), self.bobine.get(dela).cloned().unwrap_or(Value::Null));
        }
        vue.insert("secondes".into(), js::nombre(modele::secondes_du_film(self.bobine)));
        vue.insert("choix".into(), Value::Array(self.choix()));
        vue.insert(
            "durees".into(),
            json!({ "min": js::nombre(au_millieme(min)), "max": js::nombre(au_millieme(max)) }),
        );
        vue.insert("plans".into(), Value::Array(plans));
        vue
    }

    fn plans(&self) -> Vec<Value> {
        modele::places(
            self.bobine
                .get("plans")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or_default(),
        )
    }

    fn en_file(&self, plan: &Value) -> Option<&EnFile> {
        let id = texte(plan, "id");
        self.file.iter().find(|ligne| ligne.plan == id)
    }

    fn se_cree(&self, plan: &Value) -> bool {
        self.en_file(plan)
            .is_some_and(|ligne| ligne.etat == EtatDeLigne::EnCours)
    }

    /// Les plans qui se changent encore : à créer, pas commencés.
    fn libres(&self) -> Vec<Value> {
        self.plans()
            .into_iter()
            .filter(|plan| a_creer(plan) && !self.se_cree(plan))
            .collect()
    }

    /// Le modèle du film : celui de son premier plan à créer ; tout créé, celui qu'un plan neuf aurait.
    fn modele(&self) -> Option<&Value> {
        let plans = self.plans();
        let premier = plans.iter().find(|plan| a_creer(plan));
        self.projet.modele_du_plan(premier.unwrap_or(&json!({ "todo": {} })))
    }

    fn taille(&self) -> Taille {
        Taille {
            largeur: nombre(self.bobine, "width") as i64,
            hauteur: nombre(self.bobine, "height") as i64,
        }
    }

    // --- Les réglages ---------------------------------------------------------------------------------------------

    /// Le modèle, le format et la taille du film ; le modèle, tant qu'un plan peut encore en changer.
    fn choix(&self) -> Vec<Value> {
        let libres = self.libres();
        let mut choix = Vec::new();
        if !libres.is_empty() {
            choix.push(self.ligne_des_modeles(&libres));
        }
        choix.extend(self.format_et_taille(&libres));
        choix
    }

    fn ligne_des_modeles(&self, libres: &[Value]) -> Value {
        let mut leurs: Vec<&Value> = Vec::new();
        for modele in libres.iter().filter_map(|plan| self.projet.modele_du_plan(plan)) {
            if !leurs.iter().any(|m| m["family"] == modele["family"]) {
                leurs.push(modele);
            }
        }
        // Des plans réglés à la main sur plusieurs modèles : tous dits, et chacun se choisit pour le film entier.
        let mot = leurs.iter().map(|m| texte(m, "name")).collect::<Vec<_>>().join(", ");
        let liste = self
            .projet
            .modeles
            .iter()
            .map(|modele| {
                let choisi = leurs.len() == 1 && leurs[0]["family"] == modele["family"];
                let eteint = (!choisi).then(|| self.refus(modele, libres)).flatten();
                Possible {
                    mot: texte(modele, "name").to_string(),
                    choisi,
                    change: eteint.is_none().then(|| json!({ "model": modele["family"] })),
                    eteint,
                }
            })
            .collect();
        ligne("modele", &mot, None, liste)
    }

    /// Pourquoi ce modèle ne peut pas faire tous ces plans.
    fn refus(&self, modele: &Value, libres: &[Value]) -> Option<String> {
        libres
            .iter()
            .find_map(|plan| modeles::refus_en_mots(plan, modele))
            .or_else(|| {
                let taille = self.taille();
                (!self.prend(modele, taille)).then(|| {
                    phrase(
                        Code::ModelePasCetteTaille,
                        &[
                            ("nom", texte(modele, "name").to_string()),
                            ("taille", tailles::mot(taille)),
                        ],
                    )
                })
            })
    }

    fn workflow(&self, modele: &Value, verbe: &str) -> Option<&Value> {
        let id = modele.get(verbe)?.get("id")?;
        self.catalogue.workflows.iter().find(|w| w.get("id") == Some(id))
    }

    /// Ce modèle fait-il un clip neuf à cette taille ? Un modèle qui ne laisse pas régler la sienne n'empêche rien.
    fn prend(&self, modele: &Value, taille: Taille) -> bool {
        self.workflow(modele, "create_video")
            .and_then(|workflow| self.catalogue.bornes_de_taille(workflow))
            .is_none_or(|(largeur, hauteur)| taille_convient(taille, Some(&largeur), Some(&hauteur)))
    }

    /// Les tailles d'un format que la bobine prend et que tous les modèles de ces plans font.
    fn tailles_de(&self, format: &str, libres: &[Value]) -> Vec<Taille> {
        let leurs: Vec<&Value> = libres
            .iter()
            .filter_map(|plan| self.projet.modele_du_plan(plan))
            .collect();
        modele::tailles(format)
            .into_iter()
            .filter(|taille| leurs.iter().all(|modele| self.prend(modele, *taille)))
            .collect()
    }

    /// Une vidéo déjà faite, ou qui se crée, tient la taille du film.
    fn taille_tenue(&self) -> bool {
        self.plans().iter().any(|plan| {
            self.se_cree(plan) || (!a_creer(plan) && plan.get("kind").and_then(Value::as_str) == Some("video"))
        })
    }

    fn format_et_taille(&self, libres: &[Value]) -> [Value; 2] {
        let actuelle = self.taille();
        let (format, mot) = (texte(self.bobine, "format"), tailles::mot(actuelle));
        if self.taille_tenue() {
            let raison = phrase(Code::FilmTailleTenue, &[]);
            return [
                ligne("format", format, Some(&raison), Vec::new()),
                ligne("taille", &mot, Some(&raison), Vec::new()),
            ];
        }
        let formats = FORMATS
            .iter()
            .filter_map(|autre| {
                let choisi = autre.id == format;
                let taille = taille_la_plus_proche(&self.tailles_de(autre.id, libres), points(actuelle));
                let taille = if choisi { actuelle } else { taille? };
                Some(Possible {
                    mot: autre.id.into(),
                    choisi,
                    change: Some(json!({ "format": autre.id, "width": taille.largeur, "height": taille.hauteur })),
                    eteint: None,
                })
            })
            .collect();
        let mut siennes = self.tailles_de(format, libres);
        if !siennes.contains(&actuelle) {
            siennes.push(actuelle);
            siennes.sort_by(|a, b| points(*a).total_cmp(&points(*b)));
        }
        let siennes = siennes
            .into_iter()
            .map(|taille| Possible {
                mot: tailles::mot(taille),
                choisi: taille == actuelle,
                change: Some(json!({ "width": taille.largeur, "height": taille.hauteur })),
                eteint: None,
            })
            .collect();
        [
            ligne("format", format, None, formats),
            ligne("taille", &mot, None, siennes),
        ]
    }

    // --- Les plans ------------------------------------------------------------------------------------------------

    fn plan(&self, rang: usize, plan: &Value, adresses: &dyn Fn(&Value, usize) -> (Value, Value)) -> Value {
        let ligne = self.en_file(plan).filter(|_| a_creer(plan));
        // La prise faite, ou celle que ce plan à refaire remplace, à montrer en attendant.
        let source = plan.get("source").or_else(|| plan.pointer("/replaces/source"));
        let fiche = source.and_then(|source| self.projet.prise(source));
        let prompt = plan
            .pointer("/todo/prompt")
            .or_else(|| fiche.and_then(|fiche| fiche.get("prompt")))
            .and_then(Value::as_str)
            .unwrap_or_default();
        let etat = match ligne.map(|ligne| ligne.etat) {
            _ if !a_creer(plan) => "fait",
            None => "a-creer",
            Some(EtatDeLigne::Attend) => "attend",
            Some(EtatDeLigne::EnCours) => "encours",
            Some(EtatDeLigne::Echec) => "echec",
        };
        let mut vue = Map::new();
        vue.insert("id".into(), plan["id"].clone());
        vue.insert("rang".into(), json!(rang + 1));
        vue.insert("prompt".into(), json!(axolithe_agent::creation::prompt_dit(prompt)));
        vue.insert(
            "secondes".into(),
            js::nombre(au_millieme(nombre(plan, "to") - nombre(plan, "from"))),
        );
        vue.insert("etat".into(), json!(etat));
        if let Some(ligne) = ligne {
            vue.insert("file".into(), json!(ligne.ligne));
            if let Some(travail) = &ligne.travail {
                vue.insert("travail".into(), json!(travail));
            }
            if ligne.etat == EtatDeLigne::Echec {
                vue.insert("erreur".into(), json!(ligne.erreur.as_deref().unwrap_or_default()));
                if let Some(refaire) = ligne.sans_memoire.and_then(|essayee| self.refaire(plan, essayee)) {
                    vue.insert("refaire".into(), refaire);
                }
            }
        }
        if let Some(source) = source {
            vue.insert("prise".into(), prise(source, fiche, adresses));
        }
        Value::Object(vue)
    }

    /// Une taille plus petite pour le film, quand la carte a manqué de mémoire à celle-ci et qu'elle se change encore.
    fn refaire(&self, plan: &Value, essayee: Taille) -> Option<Value> {
        let actuelle = self.taille();
        if self.taille_tenue() || points(actuelle) < points(essayee) {
            return None;
        }
        let depart = self
            .projet
            .modele_du_plan(plan)
            .and_then(|modele| self.workflow(modele, "create_video"))
            .and_then(tailles::points_de_depart);
        let siennes = self.tailles_de(texte(self.bobine, "format"), &self.libres());
        let taille = tailles::en_dessous(&siennes, actuelle, depart)?;
        Some(json!({
            "mot": tailles::mot(taille),
            "change": { "width": taille.largeur, "height": taille.hauteur },
        }))
    }
}

/// La prise d'un plan : où elle est, son numéro, sa taille, son aperçu et son fichier.
fn prise(source: &Value, fiche: Option<&Value>, adresses: &dyn Fn(&Value, usize) -> (Value, Value)) -> Value {
    let rang = source.get("output").and_then(Value::as_u64).unwrap_or(0) as usize;
    let mut vue = json!({ "conversation": source["conversationId"], "id": source["runId"], "index": rang });
    // Partie, elle n'a plus rien à montrer.
    let Some(fiche) = fiche else { return vue };
    let sortie = fiche.get("outputs").and_then(|sorties| sorties.get(rang));
    let sienne = |cle: &str| {
        sortie
            .and_then(|sortie| sortie.get(cle))
            .filter(|v| js::vrai(Some(v)))
            .or_else(|| fiche.get("parameters")?.get(cle))
            .cloned()
    };
    for (cle, valeur) in [
        ("take", sortie.and_then(|sortie| sortie.get("take")).cloned()),
        ("largeur", sienne("width")),
        ("hauteur", sienne("height")),
    ] {
        if let Some(valeur) = valeur {
            vue[cle] = valeur;
        }
    }
    let (apercu, adresse) = adresses(fiche, rang);
    vue["apercu"] = apercu;
    vue["adresse"] = adresse;
    vue
}

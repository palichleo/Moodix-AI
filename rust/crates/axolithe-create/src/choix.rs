//! Les réglages d'une création, tels que la page les montre : seulement ceux que son modèle a, chacun avec ses valeurs
//! et ce qu'un clic change (`change`, que la page renvoie tel quel dans `edits` de `tools/revise`). Tout se lit dans la
//! famille et le workflow du modèle : un modèle de demain montre les siens sans que rien ne change ici.

mod carte;
pub mod durees;
pub mod tailles;

use axolithe_agent::catalogue::{Catalogue, ModeleOffert};
use axolithe_core::formats::Taille;
use axolithe_core::textes::texte as phrase;
use axolithe_core::{Code, Probleme};
use axolithe_models::familles::Familles;
use axolithe_models::workflows::travail::reglages_modifiables;
use serde_json::{Map, Value, json};

use crate::Media;
use crate::cadre;
use crate::proposition::{Maquette, Proposition};
use tailles::Bornes;

/// Combien de fois la même création peut se faire d'un coup.
pub const NOMBRE_MAX: usize = 4;
/// Les agrandissements proposés, quand le modèle laisse choisir le sien.
const AGRANDISSEMENTS: [f64; 3] = [2.0, 3.0, 4.0];

/// Ce qu'une proposition garde pour montrer son cadre et ses réglages : lu une fois, avant de la montrer.
#[derive(Debug, Clone, Default)]
pub struct Carte {
    /// Les modèles qu'elle peut prendre ; vide : le sien ne se change pas.
    pub modeles: Vec<ModeleOffert>,
    /// La taille de l'image ou de la vidéo qui lui donne sa forme.
    pub source: Option<(f64, f64)>,
}

/// Une valeur d'un réglage.
pub(crate) struct Possible {
    pub mot: String,
    pub choisi: bool,
    pub change: Option<Value>,
    pub eteint: Option<String>,
}

impl Possible {
    fn vue(self) -> Value {
        let mut vue = Map::new();
        vue.insert("mot".into(), json!(self.mot));
        if self.choisi {
            vue.insert("choisi".into(), json!(true));
        } else if let Some(change) = self.change {
            vue.insert("change".into(), change);
        }
        if let Some(raison) = self.eteint {
            vue.insert("eteint".into(), json!(raison));
        }
        Value::Object(vue)
    }
}

/// Un réglage : son mot, et ses valeurs quand il y en a plus d'une.
pub(crate) fn ligne(cle: &str, mot: &str, eteint: Option<&str>, liste: Vec<Possible>) -> Value {
    let mut ligne = Map::new();
    ligne.insert("cle".into(), json!(cle));
    ligne.insert("mot".into(), json!(mot));
    if let Some(raison) = eteint {
        ligne.insert("eteint".into(), json!(raison));
    }
    let seul = eteint.is_some() || liste.iter().all(|possible| possible.choisi);
    let liste: Vec<Value> = if seul {
        Vec::new()
    } else {
        liste.into_iter().map(Possible::vue).collect()
    };
    ligne.insert("liste".into(), Value::Array(liste));
    Value::Object(ligne)
}

/// `(mot, choisi, change)` de chaque valeur, en une ligne ; le mot de la ligne est celui de la valeur choisie.
pub(crate) fn ligne_de(cle: &str, liste: Vec<(String, bool, Value)>) -> Option<Value> {
    let mot = liste.iter().find(|(_, choisi, _)| *choisi)?.0.clone();
    let liste = liste
        .into_iter()
        .map(|(mot, choisi, change)| Possible {
            mot,
            choisi,
            change: Some(change),
            eteint: None,
        })
        .collect();
    Some(ligne(cle, &mot, None, liste))
}

/// Une création lue pour ses réglages.
struct Lecture<'a> {
    proposition: &'a Proposition,
    familles: &'a Familles,
    workflow: Value,
    parametres: Map<String, Value>,
    reglages: Vec<Map<String, Value>>,
    /// Sa taille, telle qu'elle sera faite.
    taille: Option<Taille>,
}

impl<'a> Lecture<'a> {
    fn de(proposition: &'a Proposition, familles: &'a Familles) -> Lecture<'a> {
        let parametres = proposition.parametres();
        let entrees: Vec<Value> = proposition.entrees.iter().cloned().map(Value::Object).collect();
        Lecture {
            workflow: proposition.workflow.clone().en_valeur(),
            reglages: reglages_modifiables(
                &proposition.workflow,
                &parametres,
                proposition.suite(),
                Some(&entrees),
                familles,
            )
            .unwrap_or_default(),
            taille: cadre::taille(proposition, familles).map(|(largeur, hauteur)| Taille {
                largeur: largeur as i64,
                hauteur: hauteur as i64,
            }),
            proposition,
            familles,
            parametres,
        }
    }

    fn catalogue(&self) -> Catalogue<'a> {
        Catalogue {
            workflows: &[],
            familles: self.familles,
        }
    }

    fn reglage(&self, cle: &str) -> Option<&Map<String, Value>> {
        self.reglages
            .iter()
            .find(|reglage| reglage.get("key").and_then(Value::as_str) == Some(cle))
    }

    fn tenu(&self, cle: &str) -> Option<&str> {
        self.reglage(cle)?.get("locked").and_then(Value::as_str)
    }

    fn nombre(&self, cle: &str) -> Option<f64> {
        axolithe_agent::valeur::fini(self.parametres.get(cle))
    }

    fn stage(&self) -> Option<&str> {
        self.parametres.get("stage").and_then(Value::as_str)
    }

    /// Sa taille et sa longueur sont celles d'une vidéo qu'elle suit image par image : rien ne s'en change ici.
    fn calquee(&self) -> bool {
        self.proposition.refilm.is_some()
            || (self.proposition.refaite_de.is_some() && matches!(self.proposition.maquette, Some(Maquette::Guidee(_))))
    }

    /// Les bornes de sa taille, quand elle se règle.
    fn bornes(&self) -> Option<(Value, Value)> {
        if self.calquee() || self.tenu("width").is_some() {
            return None;
        }
        let cote = |cle: &str| self.reglage(cle).cloned().map(Value::Object);
        cote("width").zip(cote("height"))
    }

    /// Les points de son brouillon, quand sa version peut changer.
    fn brouillon(&self) -> Option<f64> {
        (!self.proposition.arguments.contains_key("reuse_output"))
            .then(|| tailles::brouillon(&self.workflow))
            .flatten()
    }

    /// Ce que demande une autre taille : ses côtés, avec sa version quand la sienne n'est plus la bonne ; une version a
    /// sa longueur, celle de maintenant est alors redite.
    fn change_de_taille(&self, actuelle: Taille, taille: Taille) -> Value {
        let mut change = Map::new();
        change.insert("width".into(), json!(taille.largeur));
        change.insert("height".into(), json!(taille.hauteur));
        let brouillon = self.brouillon();
        let version = tailles::version(taille, brouillon);
        if version != tailles::version(actuelle, brouillon)
            && let Some(version) = version.filter(|version| Some(*version) != self.stage())
        {
            change.insert("stage".into(), json!(version));
            if let Some(images) = self.reglage("frames").and_then(|r| r.get("value")) {
                change.insert("frames".into(), images.clone());
            }
        }
        Value::Object(change)
    }

    fn modele(&self) -> Value {
        let actuel = self.proposition.workflow.id();
        let liste = self
            .proposition
            .carte
            .modeles
            .iter()
            .map(|modele| Possible {
                mot: modele.nom.clone(),
                choisi: modele.workflow == actuel,
                change: modele.eteint.is_none().then(|| json!({ "workflow": modele.workflow })),
                eteint: modele.eteint.clone(),
            })
            .collect();
        ligne("modele", self.proposition.workflow.nom(), None, liste)
    }

    fn format_et_taille(&self) -> Vec<Value> {
        let Some(actuelle) = self.taille else {
            return self.agrandissement().into_iter().collect();
        };
        let sans_nom = || phrase(Code::ChoixFormatAutre, &[]);
        let format = tailles::format(actuelle);
        let mot = format.map_or_else(sans_nom, str::to_string);
        let tenu = self.tenu("width");
        let Some((largeur, hauteur)) = self.bornes() else {
            return vec![
                ligne("format", &mot, tenu, Vec::new()),
                self.agrandissement()
                    .unwrap_or_else(|| ligne("taille", &tailles::mot(actuelle), tenu, Vec::new())),
            ];
        };
        let bornes = Bornes {
            largeur: Some(&largeur),
            hauteur: Some(&hauteur),
            famille: self.proposition.workflow.pipeline(),
        };
        let mut formats: Vec<Possible> = tailles::formats(actuelle, bornes)
            .into_iter()
            .map(|(id, taille)| Possible {
                mot: id.to_string(),
                choisi: Some(id) == format,
                change: Some(self.change_de_taille(actuelle, taille)),
                eteint: None,
            })
            .collect();
        if !formats.iter().any(|possible| possible.choisi) {
            formats.insert(
                0,
                Possible {
                    mot: mot.clone(),
                    choisi: true,
                    change: None,
                    eteint: None,
                },
            );
        }
        let tailles = tailles::tailles(actuelle, bornes)
            .into_iter()
            .map(|taille| Possible {
                mot: tailles::mot(taille),
                choisi: taille == actuelle,
                change: Some(self.change_de_taille(actuelle, taille)),
                eteint: None,
            })
            .collect();
        vec![
            ligne("format", &mot, None, formats),
            ligne("taille", &tailles::mot(actuelle), None, tailles),
        ]
    }

    /// De combien un modèle agrandit : la taille d'arrivée est dans le cadre.
    fn agrandissement(&self) -> Option<Value> {
        let mot = |facteur: f64| format!("× {}", axolithe_core::json::nombre(facteur));
        let Some(actuel) = self.nombre("scale").filter(|_| self.reglage("scale").is_some()) else {
            let facteur = self
                .catalogue()
                .fait_la_tache(&self.workflow, "upscale")
                .then(|| self.catalogue().agrandissement(&self.workflow))??;
            return Some(ligne("taille", &mot(facteur as f64), None, Vec::new()));
        };
        let mut facteurs: Vec<f64> = AGRANDISSEMENTS
            .into_iter()
            .filter(|facteur| self.permise("scale", *facteur))
            .collect();
        if !facteurs.contains(&actuel) {
            facteurs.push(actuel);
            facteurs.sort_by(f64::total_cmp);
        }
        ligne_de(
            "taille",
            facteurs
                .into_iter()
                .map(|facteur| {
                    let valeur = axolithe_core::json::nombre(facteur);
                    (mot(facteur), facteur == actuel, json!({ "scale": valeur }))
                })
                .collect(),
        )
    }

    /// Le modèle prend-il cette valeur pour ce réglage ?
    fn permise(&self, cle: &str, valeur: f64) -> bool {
        let Some(reglage) = self.reglage(cle) else {
            return false;
        };
        let borne = |cle: &str| reglage.get(cle).and_then(Value::as_f64);
        borne("min").is_none_or(|min| valeur >= min)
            && borne("max").is_none_or(|max| valeur <= max)
            && reglage
                .get("choices")
                .and_then(Value::as_array)
                .is_none_or(|choix| choix.iter().any(|c| c.as_f64() == Some(valeur)))
    }

    fn duree(&self) -> Option<Value> {
        let actuelle = cadre::secondes(self.proposition, self.familles)?;
        let seule = || Some(ligne("duree", &durees::mot(actuelle), None, Vec::new()));
        if self.calquee() {
            return seule();
        }
        if self.proposition.media == Media::Audio {
            let Some(reglage) = self.reglage("seconds") else {
                return seule();
            };
            let borne = |cle: &str| reglage.get(cle).and_then(Value::as_f64);
            let (plus_courte, plus_longue) = (borne("min").unwrap_or(1.0), borne("max").unwrap_or(600.0));
            return ligne_de(
                "duree",
                durees::entre(plus_courte, plus_longue, actuelle)
                    .into_iter()
                    .map(|secondes| {
                        (
                            durees::mot(secondes),
                            secondes == actuelle,
                            json!({ "seconds": axolithe_core::json::nombre(secondes) }),
                        )
                    })
                    .collect(),
            );
        }
        let (Some(images), Some(_)) = (self.nombre("frames"), self.reglage("frames")) else {
            return seule();
        };
        let possibles: Vec<(f64, f64)> = self
            .catalogue()
            .longueurs_en_images(&self.workflow, self.proposition.suite())
            .into_iter()
            .filter(|(images, _)| self.permise("frames", *images))
            .collect();
        ligne_de(
            "duree",
            durees::parmi(&possibles, (images, actuelle))
                .into_iter()
                .map(|(valeur, secondes)| {
                    (
                        durees::mot(secondes),
                        valeur == images,
                        json!({ "frames": axolithe_core::json::nombre(valeur) }),
                    )
                })
                .collect(),
        )
    }

    fn son(&self) -> Option<Value> {
        if self.proposition.media != Media::Video {
            return None;
        }
        let avec = self.reglage("audio")?.get("value")?.as_bool()?;
        let mot = |avec: bool| {
            phrase(
                if avec {
                    Code::ChoixAvecLeSon
                } else {
                    Code::ChoixSansLeSon
                },
                &[],
            )
        };
        ligne_de(
            "son",
            [true, false]
                .into_iter()
                .map(|valeur| (mot(valeur), valeur == avec, json!({ "audio": valeur })))
                .collect(),
        )
    }

    fn finesse(&self) -> Option<Value> {
        let reglage = self.reglage("detail")?;
        let actuelle = reglage.get("value")?;
        ligne_de(
            "finesse",
            reglage
                .get("choices")?
                .as_array()?
                .iter()
                .filter_map(|valeur| {
                    let nom = valeur.as_str()?;
                    let nom = axolithe_models::noms::nom_du_choix(nom).unwrap_or(nom).to_lowercase();
                    Some((
                        phrase(Code::ChoixFinesse, &[("nom", nom)]),
                        valeur == actuelle,
                        json!({ "detail": valeur }),
                    ))
                })
                .collect(),
        )
    }

    fn nombre_de_fois(&self) -> Option<Value> {
        if !se_repete(self.proposition) {
            return None;
        }
        let actuel = self.proposition.serie.as_ref().map_or(1, |serie| serie.total);
        ligne_de(
            "nombre",
            (1..=NOMBRE_MAX)
                .map(|n| (format!("× {n}"), n == actuel, json!({ "nombre": n })))
                .collect(),
        )
    }
}

/// La même création peut se faire plusieurs fois, une graine par prise : une image ou une vidéo demandée dans le Chat,
/// ni dans une série de prompts différents, ni commencée, ni tenue à la graine d'une autre.
pub(crate) fn se_repete(proposition: &Proposition) -> bool {
    matches!(proposition.media, Media::Image | Media::Video)
        && !proposition.a_la_main
        && proposition.parametres().contains_key("seed")
        && !proposition.arguments.contains_key("reuse_output")
        && proposition.refilm.is_none()
        && proposition.maquette.is_none()
        && proposition
            .serie
            .as_ref()
            .is_none_or(|serie| serie.meme && serie.rang == 1)
}

/// Le modèle de cette proposition peut se changer : pas celui d'une prise refaite, d'un brouillon à finir, d'un clip
/// filmé de nouveau ou d'une maquette.
pub(crate) fn change_de_modele(proposition: &Proposition) -> bool {
    proposition.refaite_de.is_none()
        && proposition.refilm.is_none()
        && proposition.maquette.is_none()
        && !proposition.arguments.contains_key("reuse_output")
}

/// Les réglages à montrer, dans leur ordre.
pub(crate) fn choix(proposition: &Proposition, familles: &Familles) -> Value {
    let lue = Lecture::de(proposition, familles);
    let mut lignes = vec![lue.modele()];
    lignes.extend(lue.format_et_taille());
    lignes.extend(lue.duree());
    lignes.extend(lue.son());
    lignes.extend(lue.finesse());
    lignes.extend(lue.nombre_de_fois());
    Value::Array(lignes)
}

/// Une taille plus petite pour une création que la mémoire de la carte n'a pas tenue (`{mot, change}`) ; rien quand sa
/// taille ne se règle pas, ou qu'elle est déjà la plus petite.
pub(crate) fn plus_petite(proposition: &Proposition, familles: &Familles) -> Option<Value> {
    let lue = Lecture::de(proposition, familles);
    let actuelle = lue.taille?;
    let (largeur, hauteur) = lue.bornes()?;
    let bornes = Bornes {
        largeur: Some(&largeur),
        hauteur: Some(&hauteur),
        famille: proposition.workflow.pipeline(),
    };
    let taille = tailles::plus_petite(actuelle, tailles::points_de_depart(&lue.workflow), bornes)?;
    Some(json!({ "mot": tailles::mot(taille), "change": lue.change_de_taille(actuelle, taille) }))
}

/// Combien de fois la page demande la même création (`edits.nombre`).
pub(crate) fn nombre_demande(valeur: &Value) -> Result<usize, Probleme> {
    axolithe_agent::valeur::entier(Some(valeur))
        .and_then(|n| usize::try_from(n).ok())
        .filter(|n| (1..=NOMBRE_MAX).contains(n))
        .ok_or_else(|| Probleme::new(Code::NombreInvalide).avec("max", NOMBRE_MAX))
}

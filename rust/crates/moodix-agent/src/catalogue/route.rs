//! Le workflow d'un appel de verbe et ses arguments (lib/tool-catalog.mjs : `route`, `sources`, `assign`,
//! `#componentsFor`, `#lorasFor`). Le modèle passe un prompt et range ses images dans des rôles ; ici le workflow
//! prêt qui les prend est choisi, et l'appel devient ses arguments, avec ce qui en a été laissé de côté dit en notes
//! (rendues au modèle de chat avec son résultat, au caractère près).
//!
//! Le média de chaque source et l'origine d'une prise se lisent dans la base : l'appelant les lit entre `sources` et
//! `router`, qui restent des fonctions pures.

use std::collections::HashMap;

use moodix_core::{Code, Probleme};
use moodix_models::noms;
use moodix_models::workflows::regles::{composant_remplacant, lora_fait};
use serde_json::{Map, Value, json};

use super::entrees::{Fournies, Laissee, ou_liste, reference_de, sujets_pris};
use super::{Catalogue, FORMATS, RESERVES};
use crate::json::nombre_js;
use crate::politiques::{effectif, roles_seulement};
use crate::textes::{consignes, taches};
use crate::valeur::{champ, contient, defini, dit, entier_sur, fini, liste, possede, texte, vaut, vrai};

/// Les clés d'une source qu'un appel peut donner.
const CLES_DE_SOURCE: [&str; 6] = ["image", "resource", "frame", "output", "index", "conversation"];
/// Ce que dit de ces rôles la phrase « Aucun modèle vidéo […] ne prend … » (`NOT_TAKEN`).
const PAS_PRIS: [(&str, &str, &str); 4] = [
    ("reference", "de sujet", "les sujets"),
    ("start_image", "d’image de début", "l’image de début"),
    ("end_image", "d’image de fin", "l’image de fin"),
    ("source", "de vidéo à prolonger", "la vidéo"),
];
/// Une vidéo demandée bien plus longue que ce que son modèle fait d'un coup (`FILM_BEYOND`).
const AU_DELA_D_UN_CLIP: f64 = crate::film::AU_DELA;

/// L'origine d'une prise source (`originOf`) : le workflow et la famille qui l'ont faite.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Origine {
    pub workflow: String,
    pub famille: Option<String>,
}

/// Une entrée donnée que le workflow choisi n'envoie pas (`left`) : elle reste sur la carte, grisée.
#[derive(Debug, Clone)]
pub struct EntreeLaissee {
    pub role: String,
    pub rang: usize,
    pub pourquoi: Laissee,
    pub source: Map<String, Value>,
    /// Ce que sa bulle dit (`why`).
    pub dit: String,
}

/// Le workflow d'un appel et ses arguments.
#[derive(Debug, Clone)]
pub struct Route {
    pub workflow: Value,
    pub arguments: Map<String, Value>,
    pub notes: Vec<String>,
    /// La graine que l'utilisateur a nommée, quand le workflow la tire.
    pub graine: Option<Value>,
    /// Le format demandé, quand le workflow le prend.
    pub format: Option<String>,
    pub laissees: Vec<EntreeLaissee>,
}

/// Comment un appel est routé.
#[derive(Debug, Clone, Copy, Default)]
pub struct OptionsRoute<'a> {
    /// Demandé de la main de l'utilisateur (le Studio, les boutons d'une prise) : tous les workflows faisables ici.
    pub a_la_main: bool,
    /// Le modèle choisi sur la carte d'une proposition de Moodix AI (`args.workflow`) : c'est lui.
    pub choisi: bool,
    pub origines: &'a [Origine],
    /// Le fichier de chaque LoRA des workflows, par son identifiant dans le registre (`#loraFiles`).
    pub noms_des_loras: Option<&'a HashMap<String, String>>,
}

/// Un workflow qui ferait l'appel : ses entrées, ses places vides, ce qu'il laisse, combien il en prend, s'il prend tout.
struct Candidat {
    references: Vec<Map<String, Value>>,
    vides: usize,
    laissees: Vec<(String, usize, Laissee, Map<String, Value>)>,
    prises: usize,
    complete: i64,
}

/// Ce qu'un placement donne (`assign`) : les entrées, les places vides ; ou pourquoi pas.
pub(super) enum Assignation {
    Faite {
        references: Vec<Map<String, Value>>,
        vides: usize,
    },
    Refusee {
        erreur: String,
        manque: Option<String>,
    },
}

/// Un nombre dit à la française (« 0,6 ») : `String(x).replace('.', ',')`.
fn dit_fr(valeur: &str) -> String {
    valeur.replacen('.', ",", 1)
}

fn refus(code: Code) -> Probleme {
    Probleme::new(code).statut(400)
}

/// Une source d'un genre que son rôle ne prend pas (une image à rendre plus fluide) : souvent une référence nommée pour
/// une prise, les outils ne disant pas ce que chaque numéro montre.
fn mauvais_genre(nom: &str, fournies: &Fournies) -> Option<Probleme> {
    let mot = |genre: &str| match genre {
        "image" => "une image",
        "video" => "une vidéo",
        _ => "un son",
    };
    let roles = champ(taches().get(nom), "roles");
    fournies.iter().find_map(|(role, sources)| {
        let pris = liste(champ(roles, role), "media");
        let donne = sources
            .iter()
            .filter_map(|source| source.get("media").and_then(Value::as_str))
            .find(|genre| !pris.is_empty() && !pris.iter().any(|p| p == genre))?;
        let attendu: Vec<&str> = pris.iter().filter_map(Value::as_str).map(mot).collect();
        Some(
            refus(Code::SourceDuMauvaisGenre)
                .avec("nom", nom)
                .avec("role", role)
                .avec("attendu", attendu.join(" ou "))
                .avec("donne", mot(donne)),
        )
    })
}

impl Catalogue<'_> {
    /// Les arguments d'un appel sans ceux du verbe, et ses sources par rôle (`sources`), vérifiées ; le média de
    /// chacune est à lire par l'appelant (`media`).
    pub fn sources(
        &self,
        nom: &str,
        arguments: &Map<String, Value>,
        a_la_main: bool,
    ) -> Result<(Map<String, Value>, Fournies), Probleme> {
        let Some(tache) = taches().get(nom) else {
            return Err(refus(Code::OutilGenerationInconnu));
        };
        if vrai(champ(Some(tache), "hand")) && !a_la_main {
            return Err(refus(Code::VerbeALaMain).avec("nom", nom));
        }
        let siens = champ(Some(tache), "arguments").and_then(Value::as_object);
        let roles = champ(Some(tache), "roles").and_then(Value::as_object);
        let mut arguments: Map<String, Value> = arguments
            .iter()
            .filter(|(cle, _)| !siens.is_some_and(|siens| siens.contains_key(*cle)))
            .map(|(cle, valeur)| (cle.clone(), valeur.clone()))
            .collect();
        if !a_la_main {
            for (role, spec) in roles.into_iter().flatten() {
                if vrai(champ(Some(spec), "hand")) {
                    arguments.shift_remove(role);
                }
            }
        }
        let mut fournies = Vec::new();
        for (role, spec) in roles.into_iter().flatten() {
            let Some(donne) = arguments.get(role) else {
                if vrai(champ(Some(spec), "required")) {
                    return Err(refus(Code::RoleRequis)
                        .avec("nom", nom)
                        .avec("role", role)
                        .avec("description", dit(champ(Some(spec), "description"))));
                }
                continue;
            };
            let plusieurs = vrai(champ(Some(spec), "many"));
            let seule = donne.is_object();
            let liste: Vec<&Value> = if plusieurs && !seule {
                match donne.as_array() {
                    Some(liste) if liste.len() <= 64 => liste.iter().collect(),
                    Some(_) | None => {
                        return Err(refus(Code::RoleListeOuSource)
                            .avec("role", role)
                            .avec("quoi", "a list of sources"));
                    }
                }
            } else {
                vec![donne]
            };
            for source in &liste {
                let objet = source.as_object();
                let genres = ["image", "resource", "output"]
                    .iter()
                    .filter(|cle| objet.is_some_and(|o| o.contains_key(**cle)))
                    .count();
                let inconnue = objet.is_some_and(|o| o.keys().any(|cle| !CLES_DE_SOURCE.contains(&cle.as_str())));
                if objet.is_none() || inconnue || genres != 1 {
                    return Err(refus(Code::SourceUneSeule).avec("role", role));
                }
                if let Some(conversation) = objet.and_then(|o| o.get("conversation")) {
                    let avec_sortie = objet.is_some_and(|o| o.contains_key("output"));
                    if !avec_sortie || !moodix_store::js::est_uuid(&dit(Some(conversation)).to_lowercase()) {
                        return Err(refus(Code::SourceConversation).avec("role", role));
                    }
                }
            }
            let entiere = !contient(champ(Some(spec), "media"), "image");
            let sources: Vec<Map<String, Value>> = liste
                .into_iter()
                .filter_map(Value::as_object)
                .map(|source| {
                    let mut source = source.clone();
                    if entiere {
                        source.shift_remove("frame");
                    }
                    source
                })
                .collect();
            if !sources.is_empty() {
                fournies.push((role.clone(), sources));
            }
        }
        Ok((arguments, fournies))
    }

    /// `assign` : chaque source dans une place libre compatible du workflow, ou pourquoi pas.
    pub(super) fn assigner(&self, workflow: &Value, fournies: &Fournies, nom: &str) -> Assignation {
        let mut utilisees: Vec<String> = Vec::new();
        let mut references = Vec::new();
        for (role, sources) in fournies {
            for source in sources {
                let media = source.get("media").and_then(Value::as_str).unwrap_or_default();
                let place = self.places(workflow, role, nom).into_iter().find(|place| {
                    let id = texte(Some(place), "id").unwrap_or_default();
                    !utilisees.iter().any(|u| u == id) && self.media_de_place(workflow, place) == Some(media)
                });
                let Some(place) = place else {
                    return Assignation::Refusee {
                        erreur: format!("no free {media} slot for {role}"),
                        manque: None,
                    };
                };
                utilisees.push(texte(Some(place), "id").unwrap_or_default().to_string());
                references.push(reference_de(place, source));
            }
        }
        let places = liste(Some(workflow), "references");
        if let Some(manque) = places.iter().find(|place| {
            vrai(champ(Some(place), "required"))
                && !utilisees.iter().any(|u| Some(u.as_str()) == texte(Some(place), "id"))
        }) {
            let nom = super::entrees::nom_de_place(manque);
            return Assignation::Refusee {
                erreur: format!("« {nom} » est obligatoire dans ce workflow"),
                manque: Some(nom),
            };
        }
        Assignation::Faite {
            references,
            vides: places.len() - utilisees.len(),
        }
    }

    /// Le workflow d'un appel et ses arguments (`route`). `arguments` et `fournies` : ce que `sources` a rendu,
    /// chaque source avec son `media`.
    pub fn router(
        &self,
        nom: &str,
        arguments: &Map<String, Value>,
        fournies: &Fournies,
        options: OptionsRoute<'_>,
    ) -> Result<Route, Probleme> {
        let Some(tache) = taches().get(nom) else {
            return Err(refus(Code::OutilGenerationInconnu));
        };
        let OptionsRoute {
            a_la_main,
            choisi,
            origines,
            noms_des_loras,
        } = options;
        let roles_du_verbe = champ(Some(tache), "roles").and_then(Value::as_object);
        let siens = champ(Some(tache), "arguments").and_then(Value::as_object);
        let connu = |cle: &str| {
            RESERVES.contains(&cle)
                || roles_du_verbe.is_some_and(|r| r.contains_key(cle))
                || siens.is_some_and(|s| s.contains_key(cle))
        };
        let fournie = |role: &str| fournies.iter().find(|(sien, _)| sien == role).map(|(_, l)| l);
        let affinite = |workflow: &Value| {
            origines
                .iter()
                .map(|origine| {
                    if texte(Some(workflow), "id") == Some(origine.workflow.as_str()) {
                        2
                    } else if origine
                        .famille
                        .as_deref()
                        .is_some_and(|f| !f.is_empty() && Some(f) == texte(Some(workflow), "pipeline"))
                    {
                        1
                    } else {
                        0
                    }
                })
                .max()
                .unwrap_or(0)
                .max(0)
        };
        let workflow_dit = arguments.get("workflow");
        let mut servants: Vec<&Value> = self
            .workflows
            .iter()
            .filter(|w| {
                vrai(champ(Some(w), "ready"))
                    && (a_la_main || champ(Some(w), "enabled") != Some(&Value::Bool(false)))
                    && self.sert(w, nom)
            })
            .collect();
        if servants.is_empty() {
            servants = self.a_telecharger(nom);
        } else if a_la_main
            && let Some(Value::String(id)) = workflow_dit
            && !servants.iter().any(|w| texte(Some(w), "id") == Some(id.as_str()))
        {
            if let Some(a_telecharger) = self
                .a_telecharger(nom)
                .into_iter()
                .find(|w| texte(Some(w), "id") == Some(id.as_str()))
            {
                servants.push(a_telecharger);
            }
        } else if !a_la_main {
            servants = self.offerts(nom, servants);
        }
        let par_nom = |workflow: &Value| {
            let nom_w = texte(Some(workflow), "name");
            servants
                .iter()
                .filter(|autre| texte(Some(autre), "name") == nom_w)
                .count()
                == 1
        };
        let nomme: Option<&Value> = workflow_dit.and_then(|dit_| {
            servants
                .iter()
                .copied()
                .find(|w| champ(Some(w), "id") == Some(dit_))
                .or_else(|| {
                    servants
                        .iter()
                        .copied()
                        .find(|w| champ(Some(w), "name") == Some(dit_) && par_nom(w))
                })
        });
        if let Some(dit_) = workflow_dit
            && nomme.is_none()
        {
            return Err(refus(Code::WorkflowNeFaitPas)
                .avec("workflow", dit(Some(dit_)))
                .avec("nom", nom));
        }
        if choisi && nomme.is_none() {
            return Err(refus(Code::ChoisirModeleProposition));
        }
        let references_fournies = fournie("reference");
        let deplacees: Option<Fournies> = (!a_la_main
            && !choisi
            && nom == "create_image"
            && fournie("source").is_none()
            && references_fournies.is_some_and(|r| !r.is_empty()))
        .then(|| {
            let references = references_fournies.map(Vec::as_slice).unwrap_or_default();
            let mut deplacees = vec![("source".to_string(), references[..1].to_vec())];
            if references.len() > 1 {
                deplacees.push(("reference".to_string(), references[1..].to_vec()));
            }
            deplacees
        });
        let video_du_chat = !a_la_main && !choisi && (nom == "create_video" || nom == "extend_video");
        let partielle = choisi || video_du_chat || (!a_la_main && nom == "create_image");
        let mut raisons: Vec<String> = Vec::new();
        let mut manque_du_nomme: Option<String> = None;
        struct Meilleur<'w> {
            workflow: &'w Value,
            references: Vec<Map<String, Value>>,
            laissees: Vec<(String, usize, Laissee, Map<String, Value>)>,
            rang: Vec<i64>,
            deplacee: bool,
        }
        let mut meilleur: Option<Meilleur> = None;
        let source_donnee = fournie("source");
        for workflow in servants.iter().copied() {
            if choisi && nomme.is_some_and(|n| !std::ptr::eq(n, workflow)) {
                continue;
            }
            if texte(Some(tache), "output") == Some("source")
                && let Some(source) = source_donnee.and_then(|s| s.first())
                && champ(Some(workflow), "mediaType") != source.get("media")
            {
                raisons.push(format!(
                    "{}: {} only",
                    dit(champ(Some(workflow), "id")),
                    dit(champ(Some(workflow), "mediaType"))
                ));
                continue;
            }
            let mene = !a_la_main && self.mene(workflow, nom);
            let est_nomme = nomme.is_some_and(|n| std::ptr::eq(n, workflow));
            let essais: Vec<&Fournies> = std::iter::once(fournies).chain(deplacees.as_ref()).collect();
            for (rang_essai, donnees) in essais.into_iter().enumerate() {
                let assignation = self.assigner(workflow, donnees, nom);
                let compte: usize = donnees.iter().map(|(_, l)| l.len()).sum();
                let a_part: Vec<&Value> = liste(self.famille(workflow), "exclusive")
                    .iter()
                    .filter(|groupe| {
                        groupe.as_array().into_iter().flatten().any(|role| {
                            role.as_str()
                                .is_some_and(|r| donnees.iter().any(|(s, l)| s == r && !l.is_empty()))
                        })
                    })
                    .collect();
                let mut candidat: Option<Candidat> = None;
                if let Assignation::Faite { references, vides } = &assignation
                    && a_part.len() <= 1
                {
                    candidat = Some(Candidat {
                        references: references.clone(),
                        vides: *vides,
                        laissees: Vec::new(),
                        prises: compte,
                        complete: 1,
                    });
                } else if partielle {
                    let placement = self.placer(workflow, donnees, nom);
                    if placement.manque.is_none() && (choisi || !placement.placees.is_empty()) {
                        let references = placement
                            .placees
                            .iter()
                            .map(|p| {
                                let source = donnees
                                    .iter()
                                    .find(|(s, _)| *s == p.role)
                                    .and_then(|(_, l)| l.get(p.rang))
                                    .cloned()
                                    .unwrap_or_default();
                                reference_de(p.place, &source)
                            })
                            .collect();
                        let laissees = placement
                            .laissees
                            .iter()
                            .map(|l| {
                                let source = donnees
                                    .iter()
                                    .find(|(s, _)| *s == l.role)
                                    .and_then(|(_, liste)| liste.get(l.rang))
                                    .cloned()
                                    .unwrap_or_default();
                                (l.role.clone(), l.rang, l.pourquoi, source)
                            })
                            .collect();
                        let vides = liste(Some(workflow), "references").len() - placement.placees.len();
                        candidat = Some(Candidat {
                            references,
                            vides,
                            laissees,
                            prises: placement.placees.len(),
                            complete: 0,
                        });
                    }
                }
                if let Assignation::Refusee {
                    manque: Some(manque), ..
                } = &assignation
                    && est_nomme
                {
                    manque_du_nomme = Some(manque.clone());
                }
                let Some(Candidat {
                    references,
                    vides,
                    laissees,
                    prises,
                    complete,
                }) = candidat
                else {
                    if rang_essai > 0 {
                        continue;
                    }
                    match &assignation {
                        Assignation::Refusee { erreur, .. } => {
                            raisons.push(format!("{}: {erreur}", dit(champ(Some(workflow), "id"))))
                        }
                        Assignation::Faite { .. } => raisons.push(format!(
                            "{}: {} do not combine",
                            dit(champ(Some(workflow), "id")),
                            a_part
                                .iter()
                                .map(|groupe| {
                                    groupe
                                        .as_array()
                                        .map(|g| g.iter().map(|r| dit(Some(r))).collect::<Vec<_>>().join("/"))
                                        .unwrap_or_default()
                                })
                                .collect::<Vec<_>>()
                                .join(" and ")
                        )),
                    }
                    continue;
                };
                let pret = i64::from(champ(Some(workflow), "ready") != Some(&Value::Bool(false)));
                let suite = if nom == "extend_video" { affinite(workflow) } else { 0 };
                let preference = self.preference(workflow);
                let donnee_telle = i64::from(rang_essai == 0);
                let mut rang: Vec<i64> = if video_du_chat {
                    vec![
                        i64::from(est_nomme),
                        suite,
                        i64::from(mene),
                        pret,
                        complete,
                        prises as i64,
                        donnee_telle,
                        affinite(workflow),
                    ]
                } else {
                    vec![
                        i64::from(est_nomme && complete == 1),
                        pret,
                        complete,
                        prises as i64,
                        suite,
                        donnee_telle,
                        i64::from(mene),
                        affinite(workflow),
                    ]
                };
                // La préférence de la famille est un nombre (peut-être pas entier) : comparée à part, au millième.
                rang.push((preference * 1000.0).round() as i64);
                rang.push(-(vides as i64));
                let mieux = match &meilleur {
                    None => true,
                    Some(avant) => rang
                        .iter()
                        .zip(&avant.rang)
                        .find(|(a, b)| a != b)
                        .is_some_and(|(a, b)| a > b),
                };
                if mieux {
                    meilleur = Some(Meilleur {
                        workflow,
                        references,
                        laissees,
                        rang,
                        deplacee: rang_essai > 0,
                    });
                }
            }
        }
        let Some(meilleur) = meilleur else {
            return Err(self.aucun(nom, fournies, &servants, a_la_main, video_du_chat, raisons));
        };
        let workflow = meilleur.workflow;
        let nom_du_workflow = texte(Some(workflow), "name").unwrap_or_default();
        let mut route = Map::new();
        route.insert(
            "workflow_id".into(),
            champ(Some(workflow), "id").cloned().unwrap_or(Value::Null),
        );
        let mut notes = Vec::new();
        if let Some(nomme) = nomme
            && !std::ptr::eq(nomme, workflow)
        {
            let nom_nomme = texte(Some(nomme), "name").unwrap_or_default();
            notes.push(match &manque_du_nomme {
                Some(manque) => {
                    format!("{nom_nomme} ne se fait pas sans « {manque} » : {nom_du_workflow} est utilisé à la place.")
                }
                None => {
                    format!("{nom_nomme} ne prend pas ces entrées ensemble : {nom_du_workflow} est utilisé à la place.")
                }
            });
        }
        if meilleur.deplacee {
            let plusieurs = references_fournies.is_some_and(|r| r.len() > 1);
            notes.push(format!(
                "{} est prise comme image à modifier : {nom_du_workflow} part d’elle.",
                if plusieurs {
                    "La première référence"
                } else {
                    "La référence"
                }
            ));
        }
        let mut laissees = Vec::new();
        if !meilleur.laissees.is_empty() {
            let video = texte(Some(tache), "output") == Some("video") || nom == "extend_video";
            let preneurs: Vec<String> = if video {
                self.modeles_video(true)
                    .iter()
                    .filter(|modele| {
                        let entree = champ(Some(modele), nom);
                        champ(Some(modele), "family") != champ(Some(workflow), "pipeline")
                            && vrai(entree)
                            && !vrai(champ(entree, "unavailable"))
                            && champ(entree, "offered") != Some(&Value::Bool(false))
                            && sujets_pris(champ(entree, "roles")) > 0.0
                    })
                    .map(|modele| dit(champ(champ(Some(modele), nom), "name")))
                    .collect()
            } else {
                Vec::new()
            };
            let autres = ou_liste(&preneurs);
            for (role, rang, pourquoi, source) in meilleur.laissees {
                let dit_ = self.pourquoi_laissee(workflow, nom, &role, pourquoi, nom_du_workflow, &autres);
                laissees.push(EntreeLaissee {
                    role,
                    rang,
                    pourquoi,
                    source,
                    dit: dit_,
                });
            }
        }
        if let Some(prompt) = arguments.get("prompt") {
            route.insert("prompt".into(), prompt.clone());
        }
        let chronometre = Self::chronometre(workflow);
        match arguments.get("duration").filter(|d| !d.is_null()) {
            Some(duree) => {
                let secondes = fini(Some(duree)).filter(|s| *s > 0.0 && *s <= 120.0);
                let Some(secondes) = secondes.filter(|_| duree.is_number()) else {
                    return Err(refus(Code::DureeDeLAppelInvalide));
                };
                if !chronometre {
                    notes.push(format!("Durée ignorée : {nom_du_workflow} fixe la longueur du clip."));
                } else {
                    let suite = nom == "extend_video";
                    let (images, faites) = self.images_pour(workflow, secondes, suite)?;
                    route.insert("frames".into(), crate::json::nombre(images));
                    if (faites - secondes).abs() > 0.05 {
                        notes.push(format!(
                            "Durée {}: {} s → {} s, la plus proche que {nom_du_workflow} permet.",
                            if suite { "ajoutée " } else { "" },
                            dit_fr(&nombre_js(secondes)),
                            dit_fr(&format!("{faites:.2}")),
                        ));
                    }
                    if !suite && secondes - faites > AU_DELA_D_UN_CLIP {
                        notes.push(consignes().film.clone());
                    }
                }
            }
            None if chronometre => {
                let standard = defini(champ(champ(Some(workflow), "parameters"), "frames"), "default")
                    .or_else(|| defini(champ(champ(self.famille(workflow), "parameters"), "frames"), "default"))
                    .and_then(|v| crate::valeur::entier(Some(v)));
                if let Some(standard) = standard {
                    let images = if nom == "extend_video" {
                        self.images_pour(workflow, standard as f64 / Self::images_par_seconde(workflow), true)?
                            .0
                    } else {
                        standard as f64
                    };
                    route.insert("frames".into(), crate::json::nombre(images));
                }
            }
            None => {}
        }
        let mut format = None;
        if let Some(demande) = arguments.get("format").filter(|f| !f.is_null()) {
            let connu = demande.as_str().filter(|f| FORMATS.contains(f));
            let Some(connu) = connu else {
                return Err(refus(Code::FormatDeLAppelInvalide).avec("formats", FORMATS.join(", ")));
            };
            if Self::dimensionne(workflow) {
                format = Some(connu.to_string());
            } else {
                notes.push(format!(
                    "Format : valeur ignorée, {nom_du_workflow} ne règle pas sa taille ainsi."
                ));
            }
        }
        let mut graine = None;
        if let Some(donnee) = arguments.get("seed").filter(|s| !s.is_null()) {
            if entier_sur(Some(donnee)).is_none_or(|g| g < 0) || !donnee.is_number() {
                return Err(refus(Code::GraineInvalide));
            }
            if Self::tire_sa_graine(workflow) {
                graine = Some(donnee.clone());
            } else {
                notes.push(format!(
                    "Seed : valeur ignorée, fixée par le workflow {nom_du_workflow}."
                ));
            }
        }
        if let Some(composants) = arguments.get("components") {
            self.composants_pour(workflow, composants, &mut notes);
        }
        if let Some(loras) = arguments.get("loras")
            && let Some(gardes) = self.loras_pour(workflow, loras, &servants, noms_des_loras, &mut notes)
        {
            route.insert("loras".into(), gardes);
        }
        let video = vaut(Some(workflow), "mediaType", "video");
        if video && let Some(intention) = arguments.get("intention") {
            route.insert("intention".into(), intention.clone());
        }
        if video && !route.contains_key("intention") {
            route.insert(
                "intention".into(),
                champ(Some(tache), "summary").cloned().unwrap_or(Value::Null),
            );
        }
        let non_lus = self.reglages_non_lus(workflow, &meilleur.references);
        let parametres = champ(Some(workflow), "parameters");
        let parametres_famille = champ(self.famille(workflow), "parameters");
        for (cle, valeur) in arguments {
            if connu(cle) {
                continue;
            }
            let politique = champ(parametres, cle);
            let laissee = vaut(politique, "policy", "model");
            if laissee && non_lus.iter().any(|n| n == cle) {
                continue;
            }
            if laissee {
                let spec = effectif(politique, champ(parametres_famille, cle));
                let bas = spec.get("min").and_then(Value::as_f64).unwrap_or(f64::NEG_INFINITY);
                let haut = spec.get("max").and_then(Value::as_f64).unwrap_or(f64::INFINITY);
                let nombre = valeur.as_f64().filter(|_| spec.get("type") == Some(&json!("number")));
                match nombre {
                    Some(x) if x < bas || x > haut => {
                        let ramene = haut.min(bas.max(x));
                        route.insert(cle.clone(), crate::json::nombre(ramene));
                        notes.push(format!(
                            "{} : {} → {}, la limite de {nom_du_workflow}.",
                            noms::nom(cle),
                            dit_fr(&dit(Some(valeur))),
                            dit_fr(&nombre_js(ramene)),
                        ));
                    }
                    Some(_) | None => {
                        route.insert(cle.clone(), valeur.clone());
                    }
                }
            } else if a_la_main && possede(champ(Some(workflow), "optional"), cle) {
                route.insert(cle.clone(), valeur.clone());
            } else if servants
                .iter()
                .any(|autre| vaut(champ(champ(Some(autre), "parameters"), cle), "policy", "model"))
            {
                notes.push(format!(
                    "{} : valeur ignorée, {nom_du_workflow} ne prend pas ce réglage.",
                    noms::nom(cle)
                ));
            } else if possede(parametres_famille, cle) {
                notes.push(format!(
                    "{} : valeur ignorée, fixée par le workflow {nom_du_workflow}.",
                    noms::nom(cle)
                ));
            } else {
                return Err(refus(Code::ArgumentRefuse).avec("nom", nom).avec("cle", cle));
            }
        }
        if !meilleur.references.is_empty() {
            route.insert(
                "references".into(),
                Value::Array(meilleur.references.into_iter().map(Value::Object).collect()),
            );
        }
        Ok(Route {
            workflow: workflow.clone(),
            arguments: route,
            notes,
            graine,
            format,
            laissees,
        })
    }

    /// Pourquoi aucun workflow ne fait cet appel, dans les mots de l'utilisateur quand ils sont connus.
    fn aucun(
        &self,
        nom: &str,
        fournies: &Fournies,
        servants: &[&Value],
        a_la_main: bool,
        video_du_chat: bool,
        raisons: Vec<String>,
    ) -> Probleme {
        let fournie = |role: &str| fournies.iter().find(|(s, _)| s == role).map(|(_, l)| l);
        if !a_la_main && let Some(probleme) = mauvais_genre(nom, fournies) {
            return probleme;
        }
        if !a_la_main
            && nom == "create_image"
            && (fournie("source").is_some() || fournie("reference").is_some())
            && !servants.is_empty()
        {
            return refus(Code::AucuneImagePartDUneImage);
        }
        let seule: Fournies = fournie("reference")
            .and_then(|r| r.first())
            .map(|premiere| vec![("reference".to_string(), vec![premiere.clone()])])
            .unwrap_or_default();
        if nom == "create_image"
            && !seule.is_empty()
            && fournie("source").is_none()
            && !servants.is_empty()
            && servants
                .iter()
                .all(|w| matches!(self.assigner(w, &seule, nom), Assignation::Refusee { .. }))
        {
            return refus(Code::AucuneReferenceSeule);
        }
        if video_du_chat && !servants.is_empty() {
            let aucun: Vec<&str> = fournies
                .iter()
                .filter(|(role, sources)| {
                    PAS_PRIS.iter().any(|(r, _, _)| r == role)
                        && servants.iter().all(|w| {
                            let media = sources.first().and_then(|s| s.get("media")).and_then(Value::as_str);
                            !self
                                .places(w, role, nom)
                                .iter()
                                .any(|place| self.media_de_place(w, place) == media)
                        })
                })
                .map(|(role, _)| role.as_str())
                .collect();
            let manque = servants.iter().find_map(|w| {
                self.placer(w, fournies, nom)
                    .manque
                    .map(|m| (texte(Some(w), "name").unwrap_or_default(), m))
            });
            let dits = |forme: usize, dernier: &str| -> String {
                let mots: Vec<String> = aucun
                    .iter()
                    .filter_map(|role| PAS_PRIS.iter().find(|(r, _, _)| r == role))
                    .map(|(_, de, les)| {
                        if forme == 0 {
                            (*de).to_string()
                        } else {
                            (*les).to_string()
                        }
                    })
                    .collect();
                match mots.as_slice() {
                    [] => String::new(),
                    [seul] => seul.clone(),
                    [avant @ .., fin] => format!("{}{dernier}{fin}", avant.join(", ")),
                }
            };
            return if aucun.contains(&"source") {
                refus(Code::SuitePartDUneVideo)
            } else if !aucun.is_empty() {
                refus(Code::AucunModeleVideoNePrend)
                    .avec("aucun", dits(0, " ni "))
                    .avec("retirez", dits(1, " et "))
            } else if let Some((nom_w, manque)) = manque {
                refus(Code::ModeleVideoSansEntree)
                    .avec("nom", nom_w)
                    .avec("entree", manque)
            } else {
                refus(Code::AucunModeleVideoEnsemble)
            };
        }
        let raisons = if raisons.is_empty() {
            "Aucun workflow actif.".to_string()
        } else {
            raisons.join("; ")
        };
        refus(Code::AucunWorkflowPourCesEntrees)
            .avec("nom", nom)
            .avec("raisons", raisons)
    }

    /// Les réglages que le moteur ne lit pas avec ces entrées (`unreadParameters`).
    pub(crate) fn reglages_non_lus(&self, workflow: &Value, references: &[Map<String, Value>]) -> Vec<String> {
        let places = liste(Some(workflow), "references");
        let donnes: Vec<&str> = references
            .iter()
            .filter_map(|reference| {
                let entree = reference.get("input");
                places.iter().find(|place| champ(Some(place), "id") == entree)
            })
            .filter_map(|place| texte(Some(place), "role"))
            .collect();
        champ(self.famille(workflow), "parameters")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
            .filter(|(_, spec)| {
                vrai(champ(Some(spec), "onlyWith"))
                    && !roles_seulement(Some(spec))
                        .iter()
                        .any(|role| donnes.contains(&role.as_str()))
            })
            .map(|(cle, _)| cle.clone())
            .collect()
    }

    /// Les fichiers qu'un appel nomme (`#componentsFor`) : toujours ceux du workflow ; un autre est dit en note.
    fn composants_pour(&self, workflow: &Value, donnes: &Value, notes: &mut Vec<String>) {
        let nom_du_workflow = texte(Some(workflow), "name").unwrap_or_default();
        let Some(donnes) = donnes.as_object() else {
            notes.push(format!("Fichiers ignorés : {nom_du_workflow} prend les siens."));
            return;
        };
        let specs = champ(self.famille(workflow), "components");
        for (role, fichier) in donnes {
            let politique = champ(champ(Some(workflow), "components"), role).and_then(Value::as_object);
            let etiquette = texte(champ(specs, role), "label")
                .filter(|l| !l.is_empty())
                .unwrap_or(role);
            let nomme = format!("« {etiquette} »");
            match politique {
                None => notes.push(format!(
                    "{nomme} : fichier ignoré, {nom_du_workflow} ne prend pas ce fichier."
                )),
                Some(politique) => {
                    let sien = if politique.get("policy") == Some(&json!("fixed")) {
                        politique.get("asset").and_then(Value::as_str)
                    } else {
                        composant_remplacant(politique)
                    };
                    if fichier.as_str() != sien || sien.is_none() {
                        notes.push(format!(
                            "{nomme} : fichier ignoré, fixé par le workflow {nom_du_workflow}."
                        ));
                    }
                }
            }
        }
    }

    /// Les LoRA qu'un appel nomme, tels que le workflow choisi les prend (`#lorasFor`) ; rien quand il ne reste rien
    /// à passer.
    fn loras_pour(
        &self,
        workflow: &Value,
        donnes: &Value,
        servants: &[&Value],
        noms_des_loras: Option<&HashMap<String, String>>,
        notes: &mut Vec<String>,
    ) -> Option<Value> {
        let Some(donnes) = donnes.as_object() else {
            return Some(donnes.clone());
        };
        let nom_du_workflow = texte(Some(workflow), "name").unwrap_or_default();
        let loras = liste(Some(workflow), "loras");
        let lie = self.lora_lie(workflow);
        let manifeste = self
            .famille(workflow)
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        let mut gardes = Map::new();
        for (id, choix) in donnes {
            let Some((rang, lora)) = loras.iter().enumerate().find(|(_, l)| vaut(Some(l), "id", id)) else {
                let d_un_autre = servants.iter().any(|autre| {
                    !std::ptr::eq(*autre, workflow)
                        && liste(Some(autre), "loras").iter().any(|l| vaut(Some(l), "id", id))
                });
                if d_un_autre {
                    notes.push(format!("LoRA {id} ignoré : {nom_du_workflow} ne le prend pas."));
                } else {
                    gardes.insert(id.clone(), choix.clone());
                }
                continue;
            };
            let Some(entree) = choix.as_object().filter(|_| lie != Some(rang)) else {
                gardes.insert(id.clone(), choix.clone());
                continue;
            };
            let nomme = format!("« {} »", nom_de_lora(lora, noms_des_loras));
            let mut entree = entree.clone();
            let verrouille = !vaut(champ(Some(lora), "enabled"), "policy", "model");
            let toujours = vaut(champ(Some(lora), "enabled"), "policy", "fixed")
                && champ(champ(Some(lora), "enabled"), "value") == Some(&Value::Bool(true));
            if verrouille && !toujours {
                if entree.get("enabled") == Some(&Value::Bool(true)) || entree.contains_key("strength") {
                    notes.push(format!(
                        "LoRA {nomme} ignoré : désactivé dans le workflow {nom_du_workflow}."
                    ));
                }
                continue;
            }
            if verrouille && entree.contains_key("enabled") {
                if entree.get("enabled") != Some(&Value::Bool(true)) {
                    notes.push(format!(
                        "LoRA {nomme} gardé : toujours activé dans le workflow {nom_du_workflow}."
                    ));
                }
                entree.shift_remove("enabled");
            }
            let allume = verrouille
                || match entree.get("enabled") {
                    Some(Value::Bool(oui)) => *oui,
                    Some(_) | None => {
                        let fait = lora_fait(lora.as_object().unwrap_or(&Map::new()), &manifeste);
                        champ(fait.get("enabled"), "default") == Some(&Value::Bool(true))
                    }
                };
            if entree.contains_key("strength") {
                if !allume {
                    if entree.get("enabled") != Some(&Value::Bool(false)) {
                        notes.push(format!("Intensité du LoRA {nomme} ignorée : ce LoRA n’est pas activé."));
                    }
                    entree.shift_remove("strength");
                } else if !vaut(champ(Some(lora), "strength"), "policy", "model") {
                    let fixee = champ(champ(Some(lora), "strength"), "value");
                    if entree.get("strength") != fixee {
                        notes.push(format!(
                            "Intensité du LoRA {nomme} ignorée : {}, fixée par le workflow {nom_du_workflow}.",
                            dit_fr(&dit(fixee))
                        ));
                    }
                    entree.shift_remove("strength");
                }
            }
            if !entree.is_empty() {
                gardes.insert(id.clone(), Value::Object(entree));
            }
        }
        (!gardes.is_empty()).then_some(Value::Object(gardes))
    }
}

/// Un LoRA d'un workflow par ce que l'utilisateur en connaît (`loraName`) : son fichier, sinon ce qu'il apporte.
pub(crate) fn nom_de_lora(lora: &Value, noms: Option<&HashMap<String, String>>) -> String {
    let fichier = texte(Some(lora), "asset")
        .and_then(|asset| noms.and_then(|n| n.get(asset)))
        .map(String::as_str)
        .unwrap_or_default();
    let sans = if fichier.to_lowercase().ends_with(".safetensors") {
        &fichier[..fichier.len() - ".safetensors".len()]
    } else {
        fichier
    };
    if !sans.is_empty() {
        return sans.to_string();
    }
    texte(Some(lora), "description")
        .filter(|d| !d.is_empty())
        .or_else(|| texte(Some(lora), "id"))
        .unwrap_or_default()
        .to_string()
}

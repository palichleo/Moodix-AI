//! Ce que le journal dit d'une réponse : ses actes, où en est chacun (fait, remis, rétabli…), ce que ses commandes en ont
//! laissé, et les fichiers changés (`fichiers`).

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use super::fichiers::{Connu, Evenement, Fichier, relier};
use super::{Cle, Raison, actes_de, issues_de, perte, regler};
use axolithe_core::Probleme;
use axolithe_outils::changements::{Acte, Arrivee, Etat, Issue};
use axolithe_outils::remettre::ADefaire;
use axolithe_store::changements::{Carnet, Fiche};

/// Un acte de l'agent, tel qu'il en est aujourd'hui.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Suivi {
    pub appel: String,
    /// L'acte de l'agent, d'où tout part.
    pub origine: Acte,
    /// Le dernier fait de sa suite (le sien, sa remise, son rétablissement…) : c'est lui qui se défait. Où il est dans le
    /// journal, et son ordre.
    pub acte: Acte,
    pub arrivee: Option<Arrivee>,
    /// Ce que l'acte de l'agent avait laissé, quand on le sait.
    pub avait_laisse: Option<Etat>,
    /// Ce que la dernière commande d'après lui en a laissé (`None` : plus rien), et sa place dans le journal. Oublié dès qu'il est
    /// remis : ce qui se défait ensuite sait ce qu'il a laissé.
    pub laisse: Option<(usize, Option<Etat>)>,
    pub courant: Cle,
    pub place: usize,
    /// Le disque est comme avant lui.
    pub remis: bool,
    /// Coupé au milieu : personne ne sait où il en est.
    pub inconnu: bool,
}

/// L'un des deux chemins contient l'autre, ou est le même.
fn se_touchent(un: &Path, autre: &Path) -> bool {
    un.starts_with(autre) || autre.starts_with(un)
}

impl Suivi {
    pub fn a_defaire(&self, retrouve: bool) -> ADefaire<'_> {
        ADefaire {
            acte: &self.acte,
            arrivee: self.arrivee.as_ref(),
            commande: self.laisse.as_ref().map(|(_, etat)| etat),
            retrouve,
        }
    }

    /// Pourquoi il ne peut pas se défaire tant que `bloques` ne l'est pas.
    pub fn empeche(&self, bloques: &[(PathBuf, Raison)]) -> Option<Raison> {
        if self.inconnu {
            return Some(Raison::Interrompu);
        }
        bloques
            .iter()
            .find(|(chemin, _)| se_touchent(chemin, self.acte.place()))
            .map(|(_, raison)| raison.clone())
    }

    /// Il ne s'est pas défait : ce qui l'a précédé au même endroit ne se défait pas non plus.
    pub fn bloquer(&self, raison: &Raison, bloques: &mut Vec<(PathBuf, Raison)>) {
        bloques.push((self.acte.place().to_owned(), raison.clone()));
        if let Acte::Deplace { de, .. } = &self.acte {
            bloques.push((de.clone(), raison.clone()));
        }
    }
}

/// Ce qu'une réponse a changé.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Reponse {
    pub id: String,
    quand: Value,
    appels: Vec<String>,
    pub actes: Vec<Suivi>,
    /// Une commande a tourné, qui ne faisait pas que lire.
    pub commande: bool,
    /// Les dossiers créés pour ses changements, et ceux que ses remises ont recréés.
    dossiers: Vec<PathBuf>,
    suite: Vec<Evenement>,
    fichiers: Vec<Fichier>,
}

fn texte(annonce: &Value, cle: &str) -> String {
    annonce[cle].as_str().unwrap_or_default().to_string()
}

impl Reponse {
    /// Toutes celles du journal, dans l'ordre où elles ont commencé à changer quelque chose.
    pub fn toutes(fiches: &[Fiche]) -> Vec<Reponse> {
        let mut toutes: Vec<Reponse> = Vec::new();
        // Où est chaque acte encore à suivre : sa réponse, son rang.
        let mut suivis: HashMap<Cle, (usize, usize)> = HashMap::new();
        let mut place = 0;
        for fiche in fiches {
            let id = texte(&fiche.annonce, "reponse");
            let actes = actes_de(&fiche.annonce);
            // Sans issue lisible, l'annonce est en train de se faire : rien n'est encore sûr.
            let issues = issues_de(fiche).unwrap_or_else(|| vec![Issue::Inconnu; actes.len()]);
            let defait: Option<Vec<Cle>> = serde_json::from_value(fiche.annonce["defait"].clone()).ok();
            let laquelle = match toutes.iter().position(|reponse| reponse.id == id) {
                Some(laquelle) => laquelle,
                // La remise d'une réponse que le journal a oubliée : il n'y a plus rien à en dire.
                None if defait.is_some() => continue,
                None => {
                    toutes.push(Reponse {
                        id,
                        quand: fiche.annonce["quand"].clone(),
                        appels: Vec::new(),
                        actes: Vec::new(),
                        commande: false,
                        dossiers: Vec::new(),
                        suite: Vec::new(),
                        fichiers: Vec::new(),
                    });
                    toutes.len() - 1
                }
            };
            let reponse = &mut toutes[laquelle];
            let appel = texte(&fiche.annonce, "appel");
            if !appel.is_empty() && !reponse.appels.contains(&appel) {
                reponse.appels.push(appel.clone());
            }
            reponse.commande |= fiche.annonce["commande"] == true;
            if let Ok(laisses) = serde_json::from_value(fiche.annonce["laisse"].clone()) {
                place += 1;
                reponse.suite.push(Evenement::Commande(place, laisses));
            }
            for (rang, (acte, issue)) in actes.into_iter().zip(issues).enumerate() {
                place += 1;
                let (arrivee, inconnu) = match issue {
                    Issue::PasFait => continue,
                    Issue::Fait(arrivee) => (arrivee, false),
                    Issue::Inconnu => (None, true),
                };
                let dossiers = acte.dossiers(arrivee.as_ref());
                toutes[laquelle].dossiers.extend_from_slice(dossiers);
                let cle = (fiche.id.clone(), rang);
                match &defait {
                    None => {
                        let reponse = &mut toutes[laquelle];
                        suivis.insert(cle.clone(), (laquelle, reponse.actes.len()));
                        reponse.suite.push(Evenement::Acte(reponse.actes.len()));
                        reponse.actes.push(Suivi {
                            appel: appel.clone(),
                            avait_laisse: acte.a_laisse(arrivee.as_ref()).filter(|_| !inconnu),
                            laisse: None,
                            origine: acte.clone(),
                            acte,
                            arrivee,
                            courant: cle,
                            place,
                            remis: false,
                            inconnu,
                        });
                    }
                    Some(defait) => {
                        let Some((laquelle, sien)) = defait.get(rang).and_then(|vise| suivis.remove(vise)) else {
                            continue;
                        };
                        suivis.insert(cle.clone(), (laquelle, sien));
                        let suivi = &mut toutes[laquelle].actes[sien];
                        suivi.acte = acte;
                        suivi.arrivee = arrivee;
                        suivi.courant = cle;
                        suivi.place = place;
                        suivi.remis = !suivi.remis;
                        suivi.inconnu = inconnu;
                    }
                }
            }
        }
        for reponse in &mut toutes {
            reponse.fichiers = relier(&mut reponse.actes, &reponse.suite);
        }
        toutes
    }

    /// Les fichiers qu'elle a changés ; pas ceux qui sont comme avant elle.
    pub fn fichiers(&self) -> impl Iterator<Item = &Fichier> {
        self.fichiers.iter().filter(|fichier| !fichier.est_comme_avant())
    }

    /// Ce qu'on sait de tout ce qu'elle a changé, comme avant ou non.
    pub fn connus(&self) -> Vec<Connu> {
        self.fichiers.iter().filter_map(Fichier::connu).collect()
    }

    /// Les dossiers à retirer s'ils sont redevenus vides : ceux créés pour elle. Un dossier qu'elle a seulement déplacé là
    /// n'en est pas un.
    pub fn dossiers_a_retirer(&self) -> Vec<PathBuf> {
        let deplaces: HashSet<&PathBuf> = self
            .actes
            .iter()
            .filter_map(|suivi| match &suivi.origine {
                Acte::Deplace { de, vers, .. } => Some([de, vers]),
                Acte::Ecrit { .. } | Acte::Retire { .. } | Acte::Rien { .. } => None,
            })
            .flatten()
            .collect();
        self.dossiers
            .iter()
            .filter(|dossier| !deplaces.contains(dossier))
            .cloned()
            .collect()
    }

    /// La réponse d'après qui a changé la même chose que `suivi`, si elle est toujours en place : c'est elle qu'il faut
    /// remettre d'abord.
    pub fn changee_ensuite(&self, suivi: &Suivi, toutes: &[Reponse]) -> Option<String> {
        let mut ici = vec![suivi.acte.place()];
        if let Acte::Deplace { de, .. } = &suivi.acte {
            ici.push(de);
        }
        let touche = |chemin: &Path| ici.iter().any(|sien| se_touchent(chemin, sien));
        toutes
            .iter()
            .rev()
            .filter(|autre| autre.id != self.id)
            .find(|autre| {
                autre.actes.iter().any(|sien| {
                    let y_touche = match &sien.origine {
                        Acte::Deplace { de, vers, .. } => touche(de) || touche(vers),
                        Acte::Ecrit { chemin, .. } | Acte::Retire { chemin, .. } | Acte::Rien { chemin, .. } => {
                            touche(chemin)
                        }
                    };
                    !sien.remis && sien.place > suivi.place && y_touche
                })
            })
            .map(|autre| autre.id.clone())
    }

    fn json(&self, gardes: &HashMap<String, u64>) -> Value {
        let (mut a_remettre, mut a_retablir) = (0, 0);
        let fichiers: Vec<Value> = self
            .fichiers()
            .map(|fichier| {
                let siens: Vec<&Suivi> = fichier.actes.iter().map(|rang| &self.actes[*rang]).collect();
                let remis = siens.iter().filter(|suivi| suivi.remis).count();
                let raison = siens.iter().find_map(|suivi| {
                    if suivi.inconnu {
                        Some(Raison::Interrompu)
                    } else {
                        let laisse = suivi.laisse.as_ref().map(|(_, etat)| etat);
                        perte(&suivi.acte, suivi.arrivee.as_ref(), laisse, gardes)
                    }
                });
                if raison.is_none() {
                    a_remettre += usize::from(remis < siens.len());
                    a_retablir += usize::from(remis > 0);
                }
                let mut appels: Vec<&str> = Vec::new();
                for suivi in &siens {
                    if !suivi.appel.is_empty() && !appels.contains(&suivi.appel.as_str()) {
                        appels.push(&suivi.appel);
                    }
                }
                json!({
                    "quoi": fichier.quoi(),
                    "modifie": fichier.modifie,
                    "dossier": fichier.dossier,
                    "chemin": fichier.actuel,
                    "nom": fichier.nom(),
                    "de": fichier.origine.as_ref().filter(|_| fichier.deplace()),
                    "appels": appels,
                    "etat": match remis {
                        0 => "fait",
                        tous if tous == siens.len() => "remis",
                        _ => "en-partie",
                    },
                    "raison": raison.as_ref().map(Raison::mot),
                })
            })
            .collect();
        json!({
            "id": self.id,
            "quand": self.quand,
            "appels": self.appels,
            "fichiers": fichiers,
            "commande": self.commande,
            "aRemettre": a_remettre,
            "aRetablir": a_retablir,
        })
    }
}

/// Ce que chaque réponse d'une conversation a changé, tel que la page le lit.
/// `en_cours` : une réponse travaille encore ; ce qu'elle est en train d'écrire se dira une fois écrit. Sinon, ce qu'un arrêt a
/// laissé sans suite est lu sur le disque.
pub fn vue(carnet: &Carnet, en_cours: bool) -> Result<Value, Probleme> {
    if !en_cours {
        regler(carnet)?;
    }
    let mut journal = carnet.lire()?;
    journal
        .fiches
        .retain(|fiche| !en_cours || fiche.issue.is_some() || fiche.annonce.get("actes").is_none());
    let gardes = carnet.gardes();
    let reponses: Vec<Value> = Reponse::toutes(&journal.fiches)
        .iter()
        .map(|reponse| reponse.json(&gardes))
        // (Un appel qui n'a rien pu faire ne laisse qu'une annonce.)
        .filter(|reponse| reponse["commande"] == true || reponse["fichiers"] != json!([]))
        .collect();
    Ok(json!({ "reponses": reponses, "oublie": journal.oublie, "enCours": en_cours }))
}

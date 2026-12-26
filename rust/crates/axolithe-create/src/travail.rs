//! Une création acceptée (`job` de lib/tool-runtime.mjs) : ses états fermés, ce que la page en lit (`status`).
//! Il tient sa place dans la file de l'accord à la carte rendue (ARCHITECTURE.md § 11).

use std::time::Instant;

use axolithe_core::Annulation;
use axolithe_core::file::Place;
use serde_json::{Map, Value, json};

use crate::Media;
use crate::durees::{Horloge, Moment};
use crate::etapes::Phase;

/// Le temps qu'un onglet qui a lancé une création peut se taire avant d'être tenu pour parti (`OWNER_AWAY_MS`).
const ONGLET_PARTI: std::time::Duration = std::time::Duration::from_secs(75);

/// Où en est une création.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EtatTravail {
    Verification,
    Liberation,
    Generation,
    Rendu,
    Relance,
    Faite,
    Echouee,
    Arretee,
}

impl EtatTravail {
    /// Le mot que la page lit (`state`).
    pub fn nom(self) -> &'static str {
        match self {
            EtatTravail::Verification => "checking",
            EtatTravail::Liberation => "unloading",
            EtatTravail::Generation => "generating",
            EtatTravail::Rendu => "releasing",
            EtatTravail::Relance => "restarting",
            EtatTravail::Faite => "done",
            EtatTravail::Echouee => "error",
            EtatTravail::Arretee => "cancelled",
        }
    }

    pub fn fini(self) -> bool {
        matches!(self, EtatTravail::Faite | EtatTravail::Echouee | EtatTravail::Arretee)
    }

    fn moment(self) -> Moment {
        match self {
            EtatTravail::Verification => Moment::Verification,
            EtatTravail::Liberation => Moment::Dechargement,
            EtatTravail::Generation => Moment::Creation,
            EtatTravail::Rendu => Moment::Liberation,
            EtatTravail::Relance => Moment::Relance,
            EtatTravail::Faite | EtatTravail::Echouee | EtatTravail::Arretee => Moment::Fini,
        }
    }
}

/// La part à retenir d'une création qu'on arrête, lue de `status` : celle qu'elle dit depuis son arrêt (`part`), sinon
/// celle de la création elle-même. Le chargement, la carte rendue, le modèle de chat relancé et la fin ne comptent pas.
pub fn part_faite(vue: &Value) -> Option<f64> {
    let apres = [
        EtatTravail::Rendu,
        EtatTravail::Relance,
        EtatTravail::Faite,
        EtatTravail::Echouee,
        EtatTravail::Arretee,
    ]
    .iter()
    .any(|etat| vue["state"] == etat.nom());
    let en_creation = !apres && vue["phase"] != Phase::Chargement.nom();
    vue["part"]
        .as_f64()
        .or_else(|| vue["fraction"].as_f64().filter(|_| en_creation))
}

/// L'image que le moteur a jusqu'ici, et son numéro.
#[derive(Debug, Clone)]
pub struct Apercu {
    pub octets: Vec<u8>,
    pub mime: String,
    pub numero: u64,
}

/// Une création acceptée.
pub struct Travail {
    pub id: String,
    pub proposition: String,
    pub etat: EtatTravail,
    pub progression: String,
    /// Où en est le moteur, d'après ce qu'il dit.
    pub phase: Phase,
    pub erreur: Option<String>,
    /// La mémoire de la carte n'a pas suffi : une taille plus petite que ce modèle fait bien (`{mot, change}`).
    pub refaire: Option<Value>,
    /// L'erreur de la création elle-même, avant celle de la carte rendue (`executionError`).
    pub erreur_de_creation: String,
    pub fiche: Option<Map<String, Value>>,
    pub avertissement: Option<String>,
    pub horloge: Option<Horloge>,
    pub cle_des_durees: Option<String>,
    pub apercu: Option<Apercu>,
    pub conversation: String,
    pub media: Media,
    pub nom_du_workflow: String,
    pub id_d_appel: Option<String>,
    pub studio: bool,
    pub serie: Option<String>,
    pub onglet: Option<String>,
    pub onglet_vu: Option<Instant>,
    pub debut: Instant,
    pub fin: Option<Instant>,
    pub vue: Option<Value>,
    pub annulation: Annulation,
    /// Où elle en était quand on l'a arrêtée : qui la suit ne la regarde que de temps en temps.
    pub part_a_l_arret: Option<f64>,
    /// La place dans la file : rendue avec la carte ; gardée tant que la carte ne l'est pas (`gpuBlocked`).
    pub place: Option<Place>,
    /// Celle de la plus grande carte, quand la première n'a pas suffi.
    pub place_de_la_plus_grande: Option<Place>,
    pub bloque: bool,
    /// Le modèle de chat reste où il est pendant cette création (sur d'autres cartes).
    pub chat_reste: bool,
}

impl Travail {
    /// La carte rendue, avec la plus grande si elle a dû y passer.
    pub fn rendre_la_place(&mut self) {
        self.place = None;
        self.place_de_la_plus_grande = None;
    }

    /// Elle se fait encore.
    pub fn en_cours(&self) -> bool {
        !self.etat.fini()
    }

    /// Elle tient la carte (`active`) : elle se fait, ou sa carte n'a pas été rendue.
    pub fn active(&self) -> bool {
        self.bloque || self.en_cours()
    }

    /// « Arrêter » : où elle en est à cet instant se retient, pour le dire (`part`).
    pub fn arreter(&mut self) {
        if self.en_cours() && !self.annulation.est_annulee() {
            self.part_a_l_arret = part_faite(&self.etat_dit(false));
        }
        self.annulation.annuler();
    }

    /// Une étape atteinte, dite à l'horloge.
    pub fn marquer(&mut self, nom: &str) {
        if let Some(horloge) = self.horloge.as_mut() {
            horloge.marquer(nom, None, None);
        }
    }

    /// Où en est la création, vue de la page (`phase`) : la carte cédée n'est pas encore un début, la carte rendue finit.
    fn phase(&self) -> Phase {
        match self.etat {
            EtatTravail::Verification | EtatTravail::Liberation => Phase::Chargement,
            EtatTravail::Generation => self.phase,
            EtatTravail::Rendu
            | EtatTravail::Relance
            | EtatTravail::Faite
            | EtatTravail::Echouee
            | EtatTravail::Arretee => Phase::Fin,
        }
    }

    /// Ce que la page lit (`status`) ; `vue` : avec de quoi dessiner sa carte (`proposal`).
    pub fn etat_dit(&mut self, avec_la_vue: bool) -> Value {
        let mut dit = Map::new();
        dit.insert("id".into(), json!(self.id));
        dit.insert("state".into(), json!(self.etat.nom()));
        dit.insert("progress".into(), json!(self.progression));
        dit.insert("phase".into(), json!(self.phase().nom()));
        let part = self.horloge.as_mut().map(|h| h.part(self.etat.moment()));
        dit.insert("fraction".into(), part.map_or(Value::Null, axolithe_core::json::nombre));
        if let Some(part) = self.part_a_l_arret {
            dit.insert("part".into(), axolithe_core::json::nombre(part));
        }
        if let Some(erreur) = &self.erreur {
            dit.insert("error".into(), json!(erreur));
        }
        if let Some(refaire) = &self.refaire {
            dit.insert("refaire".into(), refaire.clone());
        }
        if let Some(fiche) = &self.fiche {
            dit.insert("record".into(), Value::Object(fiche.clone()));
        }
        if let Some(avertissement) = &self.avertissement {
            dit.insert("warning".into(), json!(avertissement));
        }
        dit.insert("blocked".into(), json!(self.bloque));
        let fin = self.fin.unwrap_or_else(Instant::now);
        dit.insert(
            "elapsed".into(),
            json!({
                "ms": fin.saturating_duration_since(self.debut).as_millis() as u64,
                "running": self.fin.is_none() && self.active(),
            }),
        );
        if let Some(apercu) = &self.apercu {
            dit.insert("preview".into(), json!(apercu.numero));
        }
        if !self.conversation.is_empty() {
            dit.insert("conversationId".into(), json!(self.conversation));
        }
        dit.insert("media".into(), json!(self.media.nom()));
        if !self.nom_du_workflow.is_empty() {
            dit.insert("workflowName".into(), json!(self.nom_du_workflow));
        }
        if let Some(appel) = &self.id_d_appel {
            dit.insert("callId".into(), json!(appel));
        }
        if self.studio {
            dit.insert("studio".into(), json!(true));
        }
        if let Some(onglet) = &self.onglet {
            dit.insert("owner".into(), json!(onglet));
            dit.insert(
                "ownerAway".into(),
                json!(self.onglet_vu.is_none_or(|vu| vu.elapsed() > ONGLET_PARTI)),
            );
            dit.insert("ownerLeft".into(), json!(self.onglet_vu.is_none()));
        }
        if avec_la_vue && let Some(vue) = &self.vue {
            dit.insert("proposal".into(), vue.clone());
        }
        Value::Object(dit)
    }
}

#[cfg(test)]
mod essais_de_la_part {
    use super::*;

    #[test]
    fn la_part_retenue_est_celle_de_la_creation_pas_de_l_arret_ni_de_la_relance() {
        let vue = |state: &str, phase: &str| json!({ "state": state, "phase": phase, "fraction": 0.97 });
        assert_eq!(part_faite(&vue("generating", "creation")), Some(0.97));
        for (state, phase) in [
            ("unloading", "chargement"),
            ("generating", "chargement"),
            ("releasing", "fin"),
            ("restarting", "fin"),
        ] {
            assert_eq!(part_faite(&vue(state, phase)), None, "{state} {phase}");
        }
        // Finie, seule compte celle de l'instant où on l'a arrêtée.
        let mut finie = vue("cancelled", "fin");
        assert_eq!(part_faite(&finie), None);
        finie["part"] = json!(0.42);
        assert_eq!(part_faite(&finie), Some(0.42));
    }
}

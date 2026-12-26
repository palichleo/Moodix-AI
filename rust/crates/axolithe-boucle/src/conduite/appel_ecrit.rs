//! L'appel d'outil que le modèle est en train d'écrire : son outil dès le premier morceau, ce qu'il vise (un fichier, une
//! commande) dès que c'est écrit. La page le montre pendant qu'il s'écrit ; rien n'en est gardé : l'étape de l'appel est celle
//! qui s'ouvre quand il se fait.

use std::sync::Arc;

use axolithe_outils::{Boite, arguments};
use axolithe_store::etapes::Genre;
use axolithe_store::messages::APPELS_MAX;
use serde_json::{Map, Value, json};

/// Un champ plus long (en octets, tel qu'écrit) n'est pas ce que vise l'appel : le contenu d'un fichier n'est pas retenu.
const CHAMP_MAX: usize = 4096;

/// Ce qui se montre d'un appel qui s'écrit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Ecrit {
    /// Son rang dans la réponse.
    pub rang: usize,
    /// L'identifiant que le modèle lui donne, s'il l'a dit.
    pub appel: String,
    /// Le nom de l'outil visé et son étape ; rien pour un outil qui n'en a pas ici (une création, le plan).
    pub outil: Option<(String, Genre)>,
    pub vise: String,
}

/// Les appels d'une réponse, à mesure.
pub(super) struct Ecriture {
    boite: Option<Arc<Boite>>,
    appels: Vec<Appel>,
    dit: Option<Ecrit>,
}

#[derive(Default)]
struct Appel {
    id: String,
    nom: String,
    champs: Champs,
}

impl Ecriture {
    pub fn new(boite: Option<Arc<Boite>>) -> Self {
        Ecriture {
            boite,
            appels: Vec::new(),
            dit: None,
        }
    }

    /// Le rang de l'appel qui se montre.
    pub fn rang(&self) -> Option<usize> {
        self.dit.as_ref().map(|dit| dit.rang)
    }

    /// Ce que ce `delta` change à ce qui se montre ; rien quand il n'y change rien.
    pub fn lire(&mut self, delta: &Value) -> Option<Ecrit> {
        let mut touche = None;
        for partie in delta.get("tool_calls")?.as_array()? {
            let rang = partie
                .get("index")
                .and_then(Value::as_u64)
                .and_then(|rang| usize::try_from(rang).ok())
                .filter(|rang| *rang < APPELS_MAX)?;
            if self.appels.len() <= rang {
                self.appels.resize_with(rang + 1, Appel::default);
            }
            let appel = &mut self.appels[rang];
            let texte = |lieu: &str| partie.pointer(lieu).and_then(Value::as_str).unwrap_or_default();
            if !texte("/id").is_empty() {
                appel.id = texte("/id").to_string();
            }
            appel.nom.push_str(texte("/function/name"));
            let champ_fini = appel.champs.lire(texte("/function/arguments"));
            if champ_fini || !texte("/function/name").is_empty() || self.dit.as_ref().is_none_or(|dit| dit.rang != rang)
            {
                touche = Some(rang);
            }
        }
        let ecrit = self.ecrit(touche?);
        if self.dit.as_ref() == Some(&ecrit) {
            return None;
        }
        self.dit = Some(ecrit.clone());
        Some(ecrit)
    }

    fn ecrit(&self, rang: usize) -> Ecrit {
        let appel = &self.appels[rang];
        let outil = self.boite.as_ref().and_then(|boite| boite.trouver(&appel.nom));
        let vise = outil.map(|outil| {
            // Ce qui manque encore n'est pas une faute.
            let mut parametres = outil.spec().parametres.clone();
            parametres["required"] = json!([]);
            arguments::reparer(appel.champs.lus.clone(), &parametres)
                .map(|saisis| outil.decrire(&saisis))
                .unwrap_or_default()
        });
        Ecrit {
            rang,
            appel: appel.id.clone(),
            outil: outil.and_then(|outil| {
                let nom = outil.spec().nom.clone();
                crate::agent::genre(&nom).map(|genre| (nom, genre))
            }),
            vise: vise.unwrap_or_default(),
        }
    }
}

/// Les champs de texte d'un objet JSON qui arrive par morceaux, chacun dès qu'il est fini. Chaque caractère n'est lu qu'une fois.
#[derive(Default)]
struct Champs {
    lus: Map<String, Value>,
    profondeur: usize,
    /// Dans un texte : ce qui en est écrit, tel quel ; `trop` : il est trop long, il n'est plus retenu.
    texte: Option<String>,
    trop: bool,
    echappe: bool,
    cle: Option<String>,
    /// Après les deux-points : le prochain texte est la valeur de `cle`.
    valeur: bool,
}

impl Champs {
    /// Vrai quand un champ vient de finir.
    fn lire(&mut self, morceau: &str) -> bool {
        let mut fini = false;
        for c in morceau.chars() {
            if self.texte.is_some() {
                if !self.echappe && c == '"' {
                    fini |= self.texte_fini();
                } else {
                    self.echappe = !self.echappe && c == '\\';
                    self.retenir(c);
                }
                continue;
            }
            match c {
                '"' => {
                    self.texte = Some(String::new());
                    self.trop = false;
                }
                '{' | '[' => self.profondeur += 1,
                '}' | ']' => self.profondeur = self.profondeur.saturating_sub(1),
                ':' if self.profondeur == 1 => self.valeur = true,
                ',' if self.profondeur == 1 => self.valeur = false,
                _ => {}
            }
        }
        fini
    }

    fn retenir(&mut self, c: char) {
        let Some(texte) = self.texte.as_mut().filter(|_| self.profondeur == 1 && !self.trop) else {
            return;
        };
        texte.push(c);
        if texte.len() > CHAMP_MAX {
            texte.clear();
            self.trop = true;
        }
    }

    fn texte_fini(&mut self) -> bool {
        let ecrit = self.texte.take().filter(|_| self.profondeur == 1 && !self.trop);
        let lu = ecrit.and_then(|ecrit| axolithe_core::json::lire(format!("\"{ecrit}\"").as_bytes()).ok());
        if self.profondeur != 1 {
            return false;
        }
        if !self.valeur {
            self.cle = lu.and_then(|cle| cle.as_str().map(str::to_string));
            return false;
        }
        match (self.cle.take(), lu) {
            (Some(cle), Some(lu)) => {
                self.lus.insert(cle, lu);
                true
            }
            _ => false,
        }
    }
}

#[cfg(test)]
mod essais {
    use axolithe_outils::{Limites, Options, Workspace, outils_d_agent};

    use super::*;

    fn boite() -> Arc<Boite> {
        let dossier = tempfile::tempdir().expect("dossier");
        Arc::new(outils_d_agent(Options {
            workspace: Workspace::dossier(dossier.path()).expect("workspace"),
            creation: true,
            limites: Limites {
                octets: 8 * 1024,
                dossier: None,
            },
            images: None,
            interprete: None,
            web: None,
            recherche: None,
        }))
    }

    fn partie(rang: usize, id: &str, nom: &str, arguments: &str) -> Value {
        json!({"tool_calls": [{"index": rang, "id": id, "function": {"name": nom, "arguments": arguments}}]})
    }

    /// Ce qui se montre, à chaque changement : l'étape et ce qu'elle vise.
    fn dits(ecriture: &mut Ecriture, deltas: &[Value]) -> Vec<(usize, Option<Genre>, String)> {
        deltas
            .iter()
            .filter_map(|delta| ecriture.lire(delta))
            .map(|ecrit| (ecrit.rang, ecrit.outil.map(|(_, genre)| genre), ecrit.vise))
            .collect()
    }

    #[test]
    fn l_outil_se_dit_au_premier_morceau_et_le_fichier_des_qu_il_est_ecrit() {
        let arguments =
            r#"{"path": "a \"b\"\\é.html", "content": "<p title=\"path\">{,:}</p>", "autre": {"path": "non"}}"#;
        let mut deltas = vec![partie(0, "c1", "write", "")];
        deltas.extend(arguments.chars().map(|c| partie(0, "", "", &c.to_string())));
        assert_eq!(
            dits(&mut Ecriture::new(Some(boite())), &deltas),
            [
                (0, Some(Genre::Ecrit), String::new()),
                (0, Some(Genre::Ecrit), "a \"b\"\\é.html".into())
            ]
        );
        // Tout d'un coup, comme certains services ; un nom d'un autre outil ; le contenu d'abord.
        let long = "x".repeat(CHAMP_MAX * 2);
        let entier = [partie(
            0,
            "c1",
            "Write",
            &format!(r#"{{"content": "{long}", "file_path": "b.html"}}"#),
        )];
        assert_eq!(
            dits(&mut Ecriture::new(Some(boite())), &entier),
            [(0, Some(Genre::Ecrit), "b.html".into())]
        );
    }

    #[test]
    fn plusieurs_appels_se_disent_l_un_apres_l_autre_et_un_outil_sans_etape_aussi() {
        let mut ecriture = Ecriture::new(Some(boite()));
        let deltas = [
            partie(0, "c1", "read", r#"{"path": "a.txt"}"#),
            partie(1, "c2", "todowrite", r#"{"todos": ["#),
            partie(1, "", "", r#"{"content": "un"}]}"#),
            partie(2, "c3", "create_image", r#"{"prompt": "un phare"}"#),
        ];
        assert_eq!(
            dits(&mut ecriture, &deltas),
            [
                (0, Some(Genre::Lit), "a.txt".to_string()),
                (1, None, String::new()),
                (2, None, String::new())
            ]
        );
        // Sans la capacité Agent, un appel qui commence se dit quand même ; des mots, non.
        let mut sans = Ecriture::new(None);
        assert_eq!(sans.lire(&json!({"content": "Voici."})), None);
        assert_eq!(dits(&mut sans, &deltas[..1]), [(0, None, String::new())]);
    }
}

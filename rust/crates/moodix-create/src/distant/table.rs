//! Les modèles cloud dans la table des modèles (lib/model-table.mjs, sa part cloud) et le garde-fou des entrées
//! (lib/model-guard.mjs) : un modèle par nom, réuni quand deux comptes le donnent ; ce qu'il prend, les usages de la
//! page Modèles qu'il sert, et la phrase qui dit pourquoi une demande ne lui va pas.

use serde_json::{Map, Value, json};
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use moodix_store::js::nombre;
use moodix_store::medias::modele_en_nom;

use super::modele::{
    Compte, Durees, Estimation, Media, ModeleDistant, Prix, Resolutions, Role, Usage, Verbe, usages_json,
};

/// `/(\d)\.(\d)/g` → `$1-$2` : « 2.0 » devient « 2-0 ».
fn points_en_tirets(texte: &str) -> String {
    let caracteres: Vec<char> = texte.chars().collect();
    let mut sortie = String::new();
    let mut rang = 0;
    while rang < caracteres.len() {
        let chiffre = |rang: usize| caracteres.get(rang).is_some_and(char::is_ascii_digit);
        if chiffre(rang) && caracteres.get(rang + 1) == Some(&'.') && chiffre(rang + 2) {
            sortie.push(caracteres[rang]);
            sortie.push('-');
            sortie.push(caracteres[rang + 2]);
            rang += 3;
        } else {
            sortie.push(caracteres[rang]);
            rang += 1;
        }
    }
    sortie
}

/// Le nom sans son fabricant (`/^[^:]{1,40}:\s*/`).
fn sans_fabricant(nom: &str) -> &str {
    match nom.split_once(':') {
        Some((avant, apres)) if !avant.is_empty() && avant.chars().count() <= 40 => apres.trim_start(),
        Some(_) | None => nom,
    }
}

/// L'identifiant d'un modèle cloud, le même par tous les comptes : son nom sans son fabricant, entier (deux modèles
/// qui ne diffèrent qu'à la fin restent deux).
pub fn cloud_id(nom: &str) -> String {
    let simple = sans_fabricant(nom);
    let bas: String = points_en_tirets(simple)
        .to_lowercase()
        .nfkd()
        .filter(|c| !is_combining_mark(*c))
        .collect();
    let mut tirets = String::new();
    for c in bas.chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            tirets.push(c);
        } else if !tirets.ends_with('-') {
            tirets.push('-');
        }
    }
    let coupe: String = tirets.trim_matches('-').chars().take(80).collect();
    let slug = coupe.trim_end_matches('-');
    if slug.is_empty() {
        format!("cloud:{}", modele_en_nom(simple))
    } else {
        format!("cloud:{slug}")
    }
}

/// Le nom d'un modèle cloud tel que Moodix le montre : sans « ByteDance: ».
pub fn cloud_name(nom: &str) -> String {
    let net = sans_fabricant(nom).trim();
    if net.is_empty() { nom.to_owned() } else { net.to_owned() }
}

/// L'identifiant de workflow d'une prise cloud : « cloud-seedance-2-0-mini ».
pub fn cloud_workflow_id(nom: &str) -> String {
    format!("cloud-{}", modele_en_nom(&points_en_tirets(&cloud_name(nom))))
}

/// Les usages de la page Modèles (lib/model-table.mjs `USAGES`), ceux qu'un modèle cloud peut servir.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UsagePage {
    Image,
    Retouche,
    Video,
    Animer,
    Musique,
    Bruitages,
}

impl UsagePage {
    /// Dans l'ordre de la page.
    pub const TOUS: [UsagePage; 6] = [
        UsagePage::Image,
        UsagePage::Retouche,
        UsagePage::Video,
        UsagePage::Animer,
        UsagePage::Musique,
        UsagePage::Bruitages,
    ];

    pub fn id(self) -> &'static str {
        match self {
            UsagePage::Image => "image",
            UsagePage::Retouche => "image_edit",
            UsagePage::Video => "video",
            UsagePage::Animer => "animate",
            UsagePage::Musique => "music",
            UsagePage::Bruitages => "sound",
        }
    }

    pub fn verbe(self) -> Verbe {
        match self {
            UsagePage::Image | UsagePage::Retouche => Verbe::CreerImage,
            UsagePage::Video | UsagePage::Animer => Verbe::CreerVideo,
            UsagePage::Musique | UsagePage::Bruitages => Verbe::CreerSon,
        }
    }

    /// Les mots qui disent la sorte d'un son (`kind`).
    fn sorte(self, dit: &str) -> bool {
        let bas = dit.to_lowercase();
        let un = |mots: &[&str]| mots.iter().any(|mot| bas.contains(mot));
        match self {
            UsagePage::Musique => un(&["music", "musique", "song", "chanson"]),
            UsagePage::Bruitages => un(&["sound", "bruit", "effect", "ambien"]),
            UsagePage::Image | UsagePage::Retouche | UsagePage::Video | UsagePage::Animer => false,
        }
    }

    /// Les usages qui créent depuis un texte seul, sans entrée exigée (le défaut d'un verbe).
    pub fn depuis_un_texte(self) -> bool {
        matches!(self, UsagePage::Image | UsagePage::Video)
    }
}

/// Une route : un compte qui donne ce modèle.
#[derive(Debug, Clone, PartialEq)]
pub struct Route {
    pub compte: Compte,
    pub modele: String,
    pub prix: Option<Prix>,
    pub non_lu: bool,
    /// Après le compte des prix : son estimation (rien sans prix publié) et son libellé.
    pub estimation: Option<Option<Estimation>>,
    pub libelle: Option<String>,
}

/// Un modèle cloud de la table.
#[derive(Debug, Clone, PartialEq)]
pub struct Entree {
    pub id: String,
    pub nom: String,
    pub fabricant: String,
    pub media: Media,
    pub description: String,
    pub pret: bool,
    pub raison: String,
    pub propose: bool,
    pub usages: Vec<(Verbe, Usage)>,
    pub vraies_personnes: Option<bool>,
    pub son: Option<bool>,
    pub limites: Vec<String>,
    pub routes: Vec<Route>,
    pub usages_page: Vec<UsagePage>,
    /// Après le compte des prix.
    pub prix_de: Option<Option<f64>>,
    pub non_lu: Option<bool>,
    pub libelle_prix: Option<String>,
}

impl Entree {
    pub fn usage(&self, verbe: Verbe) -> Option<&Usage> {
        self.usages
            .iter()
            .find(|(sien, _)| *sien == verbe)
            .map(|(_, usage)| usage)
    }

    /// L'entrée comme la page la reçoit (sans `kindText`).
    pub fn json(&self) -> Value {
        let mut entree = Map::new();
        entree.insert("id".into(), json!(self.id));
        entree.insert("name".into(), json!(self.nom));
        entree.insert("where".into(), json!("cloud"));
        entree.insert("maker".into(), json!(self.fabricant));
        entree.insert("media".into(), json!(self.media.nom()));
        entree.insert("description".into(), json!(self.description));
        entree.insert("original".into(), json!(self.description));
        entree.insert("ready".into(), json!(self.pret));
        entree.insert("reason".into(), json!(self.raison));
        entree.insert("offered".into(), json!(self.propose));
        entree.insert("uses".into(), usages_json(&self.usages));
        entree.insert("realPeople".into(), json!(self.vraies_personnes));
        entree.insert("sound".into(), json!(self.son));
        entree.insert("limits".into(), json!(self.limites));
        entree.insert(
            "routes".into(),
            Value::Array(self.routes.iter().map(Route::json).collect()),
        );
        entree.insert(
            "usages".into(),
            Value::Array(self.usages_page.iter().map(|usage| json!(usage.id())).collect()),
        );
        if let Some(prix_de) = self.prix_de {
            entree.insert("priceFrom".into(), prix_de.map_or(Value::Null, nombre));
        }
        if let Some(non_lu) = self.non_lu {
            entree.insert("unread".into(), json!(non_lu));
        }
        if let Some(libelle) = &self.libelle_prix {
            entree.insert("priceLabel".into(), json!(libelle));
        }
        Value::Object(entree)
    }
}

impl Route {
    pub fn json(&self) -> Value {
        let mut route = Map::new();
        route.insert("account".into(), json!(self.compte.id()));
        route.insert("providerModel".into(), json!(self.modele));
        route.insert("price".into(), self.prix.as_ref().map_or(Value::Null, Prix::json));
        if self.non_lu {
            route.insert("unread".into(), json!(true));
        }
        if let Some(estimation) = &self.estimation {
            route.insert(
                "estimate".into(),
                estimation.as_ref().map_or(Value::Null, Estimation::json),
            );
        }
        if let Some(libelle) = &self.libelle {
            route.insert("label".into(), json!(libelle));
        }
        Value::Object(route)
    }
}

/// Les usages qu'une entrée sert, d'après ce qu'elle prend par verbe.
fn usages_page(usages: &[(Verbe, Usage)], sorte: &str) -> Vec<UsagePage> {
    // (Ce qu'il dit être d'abord : « sound effects, … without music » est un bruitage.)
    let dit = sorte.split([':', ',', '.']).next().unwrap_or_default();
    let sortes: Vec<UsagePage> = [UsagePage::Musique, UsagePage::Bruitages]
        .into_iter()
        .filter(|usage| usage.sorte(dit))
        .collect();
    UsagePage::TOUS
        .into_iter()
        .filter(|usage| {
            let Some((_, prend)) = usages.iter().find(|(verbe, _)| *verbe == usage.verbe()) else {
                return false;
            };
            match usage {
                UsagePage::Retouche => prend.prend(Role::Source) > 0,
                UsagePage::Animer => prend.prend(Role::StartImage) > 0,
                UsagePage::Image | UsagePage::Video => prend.besoins.is_empty(),
                // Musique ou bruitages : ce que dit sa description, et les deux quand elle ne dit rien.
                UsagePage::Musique | UsagePage::Bruitages => sortes.is_empty() || sortes.contains(usage),
            }
        })
        .collect()
}

/// Les entrées cloud : les modèles lus dans le catalogue de chaque compte, un même modèle par deux comptes réuni en
/// une entrée (une route par compte). `ajoutes` : ceux que l'utilisateur a ajoutés à sa liste, seuls à entrer ;
/// `proposes` : proposés à Moodix AI ou non.
pub fn entrees(modeles: &[ModeleDistant], ajoutes: Option<&[String]>, proposes: &Map<String, Value>) -> Vec<Entree> {
    let mut liste: Vec<Entree> = Vec::new();
    for modele in modeles {
        let id = cloud_id(&modele.nom);
        if ajoutes.is_some_and(|ajoutes| !ajoutes.contains(&id)) {
            continue;
        }
        let route = Route {
            compte: modele.compte,
            modele: modele.modele.clone(),
            prix: modele.prix.clone(),
            non_lu: modele.non_lu,
            estimation: None,
            libelle: None,
        };
        if let Some(trouvee) = liste.iter_mut().find(|entree| entree.id == id) {
            trouvee.routes.push(route);
            // Ce que le modèle prend : ce que tous ses comptes prennent (le plus prudent, avant de payer).
            trouvee.usages = trouvee
                .usages
                .iter()
                .filter_map(|(verbe, usage)| modele.usage(*verbe).map(|sien| (*verbe, plus_etroit(usage, sien))))
                .collect();
            for limite in &modele.limites {
                if !trouvee.limites.contains(limite) {
                    trouvee.limites.push(limite.clone());
                }
            }
            if modele.vraies_personnes == Some(false) {
                trouvee.vraies_personnes = Some(false);
            }
            continue;
        }
        liste.push(Entree {
            nom: cloud_name(&modele.nom),
            fabricant: modele.fabricant.clone(),
            media: modele.media,
            description: modele.description.clone(),
            pret: true,
            raison: String::new(),
            propose: proposes.get(&id) != Some(&Value::Bool(false)),
            usages: modele.usages.clone(),
            vraies_personnes: modele.vraies_personnes,
            son: modele.son,
            limites: modele.limites.clone(),
            routes: vec![route],
            usages_page: Vec::new(),
            prix_de: None,
            non_lu: None,
            libelle_prix: None,
            id,
        });
    }
    for entree in &mut liste {
        entree.usages_page = usages_page(&entree.usages, &entree.description);
    }
    liste.retain(|entree| !entree.usages_page.is_empty());
    liste
}

/// Ce que deux comptes d'un même modèle prennent tous les deux.
fn plus_etroit(a: &Usage, b: &Usage) -> Usage {
    let roles: Vec<(Role, u32)> = a
        .roles
        .iter()
        .filter(|(role, _)| b.prend(*role) > 0)
        .map(|(role, nombre)| (*role, (*nombre).min(b.prend(*role))))
        .collect();
    let les_deux = |x: Option<&[String]>, y: Option<&[String]>| match (x, y) {
        (Some(x), Some(y)) => Some(
            x.iter()
                .filter(|element| y.contains(element))
                .cloned()
                .collect::<Vec<_>>(),
        ),
        (Some(x), None) => Some(x.to_vec()),
        (None, y) => y.map(<[String]>::to_vec),
    };
    let mut apart: Vec<Vec<Role>> = Vec::new();
    for groupe in a.apart.iter().chain(&b.apart) {
        if !apart.contains(groupe) {
            apart.push(groupe.clone());
        }
    }
    let mut besoins = a.besoins.clone();
    for besoin in &b.besoins {
        if !besoins.contains(besoin) {
            besoins.push(*besoin);
        }
    }
    let durees = match (&a.durees, &b.durees) {
        (Some(x), Some(y)) => Some(Durees {
            min: x.min.max(y.min),
            max: x.max.min(y.max),
            liste: match (&x.liste, &y.liste) {
                (Some(lx), Some(ly)) => Some(lx.iter().filter(|duree| ly.contains(duree)).copied().collect()),
                (Some(_), None) | (None, Some(_)) | (None, None) => None,
            },
        }),
        (x, y) => x.clone().or_else(|| y.clone()),
    };
    Usage {
        medias: roles
            .iter()
            .map(|(role, _)| {
                (
                    *role,
                    les_deux(a.medias_de(*role), b.medias_de(*role)).unwrap_or_default(),
                )
            })
            .collect(),
        roles,
        apart,
        besoins,
        video_de_l_ordinateur: a.video_de_l_ordinateur && b.video_de_l_ordinateur,
        son_de_l_ordinateur: a.son_de_l_ordinateur && b.son_de_l_ordinateur,
        durees,
        formats: les_deux(a.formats.as_deref(), b.formats.as_deref()),
        resolutions: Resolutions::Absentes,
    }
}

/// Ce qu'une demande donne, par place : le genre de chaque entrée (« image », « video », « audio »).
pub type Donne = Vec<(Role, Vec<&'static str>)>;

/// Ce qu'un modèle fait de ce qui est donné pour un verbe : `None` s'il le prend, sinon la phrase en français.
pub fn refus(nom: &str, cloud: bool, usage: Option<&Usage>, donne: &Donne) -> Option<String> {
    let Some(usage) = usage else {
        return Some(format!("{nom} ne fait pas cela"));
    };
    let mut raisons: Vec<String> = Vec::new();
    let donnees = |role: Role| {
        donne
            .iter()
            .find(|(sien, _)| *sien == role)
            .map_or(0, |(_, liste)| liste.len())
    };
    for (role, elements) in donne {
        if elements.is_empty() {
            continue;
        }
        let plafond = usage.prend(*role);
        let mots = role.mots();
        if plafond == 0 {
            raisons.push(format!("ne prend pas {mots}"));
            continue;
        }
        if elements.len() > plafond as usize {
            let compte = if plafond > 1 {
                format!("{plafond} {mots}")
            } else {
                mots.to_owned()
            };
            raisons.push(format!("prend {compte} au plus, pas {}", elements.len()));
        }
        if let Some(genres) = usage.medias_de(*role).filter(|genres| !genres.is_empty())
            && let Some(autre) = elements.iter().find(|genre| !genres.iter().any(|sien| sien == *genre))
        {
            let quoi = if *autre == "video" { "vidéo" } else { "son" };
            raisons.push(format!("ne prend pas de {quoi} à cette place"));
        }
        // Un modèle cloud qui ne reçoit pas un fichier de cet ordinateur (une vidéo à une adresse publique seulement).
        if cloud {
            for (genre, permis, quoi) in [
                ("video", usage.video_de_l_ordinateur, "une vidéo"),
                ("audio", usage.son_de_l_ordinateur, "un son"),
            ] {
                if elements.contains(&genre) && !permis {
                    raisons.push(format!("ne peut pas recevoir {quoi} de cet ordinateur"));
                }
            }
        }
    }
    let remplis: Vec<&Vec<Role>> = usage
        .apart
        .iter()
        .filter(|groupe| groupe.iter().any(|role| donnees(*role) > 0))
        .collect();
    if remplis.len() > 1 {
        let groupes: Vec<String> = remplis
            .iter()
            .map(|groupe| {
                groupe
                    .iter()
                    .filter(|role| donnees(**role) > 0)
                    .map(|role| role.mots())
                    .collect::<Vec<_>>()
                    .join(" et ")
            })
            .collect();
        raisons.push(format!("ne prend pas {}", groupes.join(" avec ")));
    }
    for besoin in &usage.besoins {
        if donnees(*besoin) == 0 {
            raisons.push(format!("il lui faut {}", besoin.mots()));
        }
    }
    (!raisons.is_empty()).then(|| format!("{nom} {}", raisons.join(", ")))
}

/// Ce qu'une demande donne pour un verbe, chaque entrée comptée comme une image (`givenOf` avec `async () =>
/// 'image'`) : les objets donnés à chaque place.
pub fn donne_en_images(verbe: Verbe, arguments: &Map<String, Value>) -> Donne {
    let mut donne = Vec::new();
    for role in verbe.roles() {
        let Some(valeur) = arguments.get(role.nom()).filter(|valeur| !valeur.is_null()) else {
            continue;
        };
        let elements: Vec<&'static str> = match valeur {
            Value::Array(liste) => liste
                .iter()
                .filter(|element| element.is_object())
                .map(|_| "image")
                .collect(),
            Value::Object(_) => vec!["image"],
            Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => Vec::new(),
        };
        donne.push((*role, elements));
    }
    donne
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_identifiants_des_modeles_cloud() {
        assert_eq!(cloud_id("ByteDance: Seedance 2.0 Mini"), "cloud:seedance-2-0-mini");
        assert_eq!(cloud_id("Seedance 2.0 Mini"), "cloud:seedance-2-0-mini");
        assert_eq!(cloud_id("ByteDance Seed: Seedream 5.5"), "cloud:seedream-5-5");
        assert_eq!(cloud_id("Mirelo SFX 1.5"), "cloud:mirelo-sfx-1-5");
        assert_eq!(cloud_id("Krea: K3 Edit"), "cloud:k3-edit");
        assert_eq!(cloud_id("Café crème 1.2.3"), "cloud:cafe-creme-1-2-3");
        assert_ne!(
            cloud_id("A very long model name for testing purposes version one"),
            cloud_id("A very long model name for testing purposes version two"),
        );
        assert_eq!(cloud_name("ByteDance: Seedance 2.0 Mini"), "Seedance 2.0 Mini");
        assert_eq!(cloud_name("Sans fabricant"), "Sans fabricant");
        assert_eq!(cloud_workflow_id("Seedance 2.0 Mini"), "cloud-seedance-2-0-mini");
        assert_eq!(points_en_tirets("1.2.3"), "1-2.3");
    }
}

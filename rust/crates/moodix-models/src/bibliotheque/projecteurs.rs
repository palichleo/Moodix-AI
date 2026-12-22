//! Le projecteur (la vision, l'écoute) qui va avec un modèle, choisi parmi des fichiers voisins : son nom d'abord,
//! puis la largeur de ses mots, égale à celle du modèle. Une largeur différente n'écarte rien à elle seule : de vieux
//! projecteurs y écrivent autre chose. Quand rien ne départage, aucun n'est donné.

use std::fs;
use std::path::{Path, PathBuf};

use crate::gguf::nature::{Nature, fiche};

/// Un projecteur ? Par son en-tête, ou par son nom (« mmproj ») quand il ne se lit pas ou n'est pas un GGUF.
pub fn est_un_projecteur(chemin: &Path) -> bool {
    let nom = nom_en_bas(chemin);
    let nature = if nom.ends_with(".gguf") {
        fiche(chemin).nature
    } else {
        Nature::Inconnue
    };
    match nature {
        Nature::Projecteur => true,
        // Un téléchargement en cours n'est pas un projecteur ; un fichier entier d'un autre genre l'est (et se dit).
        Nature::Inconnue => nom.contains("mmproj") && !nom.ends_with(".part"),
        Nature::Discussion | Nature::Classement | Nature::Piece => false,
    }
}

fn nom_en_bas(chemin: &Path) -> String {
    chemin.file_name().unwrap_or_default().to_string_lossy().to_lowercase()
}

/// Le nom de modèle que porte un projecteur : « qwen » pour « Qwen.mmproj-f16.gguf » ou « mmproj-Qwen-F16.gguf »,
/// vide pour « mmproj-F16.gguf » ou « mmproj-model-f16.gguf ». Rien quand il ne se dit pas projecteur.
fn nom_porte(chemin: &Path) -> Option<String> {
    let separe = |lettre: char| matches!(lettre, '-' | '_' | '.' | ' ');
    let bas = nom_en_bas(chemin);
    let (avant, apres) = bas.strip_suffix(".gguf")?.split_once("mmproj")?;
    let avant = avant.trim_matches(separe);
    let nom = if avant.is_empty() {
        // Après « mmproj », le format suit le nom : « -Qwen-9B-F16 ».
        let apres = apres.trim_matches(separe);
        apres.rsplit_once(separe).map_or("", |(nom, _)| nom)
    } else {
        avant
    };
    Some(if nom == "model" { String::new() } else { nom.to_string() })
}

/// Un projecteur dont le nom ne dit pas de quel modèle il est.
pub fn sans_nom(chemin: &Path) -> bool {
    nom_porte(chemin).as_deref() == Some("")
}

/// Un seul projecteur dans plusieurs formats (F16, BF16, Q8) : le plus léger. Des projecteurs différents : aucun.
fn le_seul(candidats: &[&PathBuf]) -> Option<PathBuf> {
    if let [seul] = candidats {
        return Some((*seul).clone());
    }
    let famille = fiche(candidats.first()?).famille.clone();
    if famille.is_empty() || candidats.iter().any(|chemin| fiche(chemin).famille != famille) {
        return None;
    }
    candidats
        .iter()
        .min_by_key(|chemin| (fs::metadata(chemin).map_or(u64::MAX, |infos| infos.len()), **chemin))
        .map(|chemin| (*chemin).clone())
}

/// Le projecteur qui porte le nom de ce modèle : « Qwen.mmproj-f16.gguf » pour « Qwen.Q6_K.gguf ».
fn par_nom(nom: &str, candidats: &[&PathBuf]) -> Option<PathBuf> {
    let nom = nom.to_lowercase();
    let siens: Vec<&PathBuf> = candidats
        .iter()
        .filter(|chemin| {
            nom_porte(chemin).is_some_and(|porte| {
                !porte.is_empty()
                    && nom
                        .strip_prefix(&porte)
                        .is_some_and(|reste| reste.starts_with(['-', '_', '.', ' ']))
            })
        })
        .copied()
        .collect();
    le_seul(&siens)
}

/// De la largeur de ce modèle.
fn a_sa_largeur<'a>(modele: &Path, candidats: &[&'a PathBuf]) -> Vec<&'a PathBuf> {
    let Some(largeur) = fiche(modele).largeur else {
        return Vec::new();
    };
    candidats
        .iter()
        .filter(|chemin| fiche(chemin).largeur == Some(largeur))
        .copied()
        .collect()
}

/// Le projecteur d'un modèle seul dans son dossier : le seul qui y est, sinon celui de sa largeur ou de son nom.
pub fn d_un_modele_seul(nom: &str, modele: &Path, candidats: &[PathBuf]) -> Option<PathBuf> {
    let tous: Vec<&PathBuf> = candidats.iter().collect();
    if tous.len() == 1 {
        return le_seul(&tous);
    }
    let siens = a_sa_largeur(modele, &tous);
    let siens = if siens.is_empty() { tous } else { siens };
    par_nom(nom, &siens).or_else(|| le_seul(&siens))
}

/// Le projecteur d'un modèle posé à côté d'autres (`voisins`, lui compris) : celui qui porte son nom, sinon celui qui
/// n'en porte aucun, s'il est de sa largeur et que ses voisins de cette largeur sont des versions du même modèle.
pub fn d_un_modele_parmi(nom: &str, modele: &Path, voisins: &[PathBuf], candidats: &[PathBuf]) -> Option<PathBuf> {
    let tous: Vec<&PathBuf> = candidats.iter().collect();
    if let Some(sien) = par_nom(nom, &tous) {
        return Some(sien);
    }
    let sans_nom: Vec<&PathBuf> = tous.into_iter().filter(|chemin| sans_nom(chemin)).collect();
    let siens = a_sa_largeur(modele, &sans_nom);
    let lui = fiche(modele);
    let partage = voisins.iter().map(|voisin| fiche(voisin)).any(|voisin| {
        voisin.nature == Nature::Discussion && voisin.largeur == lui.largeur && voisin.famille != lui.famille
    });
    if partage { None } else { le_seul(&siens) }
}

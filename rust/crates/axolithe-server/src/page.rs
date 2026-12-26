//! La page : ses fichiers lus une fois au lancement et gardés en mémoire, pour qu'elle reste celle de ce serveur
//! jusqu'à son arrêt (comme l'ancien serveur). L'ancien serveur nommait ses fichiers un par un ; ici une règle :
//! tout fichier de `public/` d'un type connu, sauf `index.html`, servi à `/` seulement. Les licences (`.txt`,
//! `.LICENSE`) ne sont pas servies.

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use axolithe_core::{Code, Probleme};
use bytes::Bytes;
use sha2::{Digest, Sha256};

/// Le type de chaque extension servie, tel que l'ancien serveur le disait.
fn type_de(nom: &str) -> Option<&'static str> {
    let extension = nom.rsplit_once('.').map(|(_, extension)| extension)?;
    Some(match extension {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "png" => "image/png",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        _ => return None,
    })
}

#[derive(Debug, Clone)]
pub struct Fichier {
    pub contenu: Bytes,
    pub type_mime: &'static str,
}

#[derive(Debug, Default)]
pub struct Page {
    fichiers: HashMap<String, Fichier>,
    /// L'empreinte de tous les fichiers servis, pour `sourceRevision`.
    pub empreinte: String,
}

impl Page {
    /// Lit la page du dossier `dossier`.
    pub fn lire(dossier: &Path) -> Result<Page, Probleme> {
        if !dossier.join("index.html").is_file() {
            return Err(Probleme::new(Code::DossierPageIntrouvable).avec("dossier", dossier.display()));
        }
        let mut trouves = Vec::new();
        parcourir(dossier, "", &mut trouves).map_err(Probleme::interne)?;
        trouves.sort_by(|un, autre| un.0.cmp(&autre.0));
        let mut empreinte = Sha256::new();
        let mut fichiers = HashMap::new();
        for (chemin, fichier) in trouves {
            empreinte.update(chemin.as_bytes());
            empreinte.update([0]);
            empreinte.update(&fichier.contenu);
            let adresse = if chemin == "/index.html" {
                "/".to_string()
            } else {
                chemin
            };
            fichiers.insert(adresse, fichier);
        }
        Ok(Page {
            fichiers,
            empreinte: hex::encode(empreinte.finalize()),
        })
    }

    /// Le fichier servi à `adresse`, s'il y en a un.
    pub fn fichier(&self, adresse: &str) -> Option<&Fichier> {
        self.fichiers.get(adresse)
    }

    #[cfg(test)]
    pub fn adresses(&self) -> Vec<&str> {
        let mut adresses: Vec<&str> = self.fichiers.keys().map(String::as_str).collect();
        adresses.sort_unstable();
        adresses
    }
}

fn parcourir(dossier: &Path, prefixe: &str, trouves: &mut Vec<(String, Fichier)>) -> std::io::Result<()> {
    for entree in fs::read_dir(dossier)? {
        let entree = entree?;
        let nom = entree.file_name().to_string_lossy().into_owned();
        let genre = entree.file_type()?;
        let chemin = format!("{prefixe}/{nom}");
        if genre.is_dir() {
            parcourir(&entree.path(), &chemin, trouves)?;
        } else if genre.is_file()
            && let Some(type_mime) = type_de(&nom)
        {
            trouves.push((
                chemin,
                Fichier {
                    contenu: Bytes::from(fs::read(entree.path())?),
                    type_mime,
                },
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn la_page_sert_ses_fichiers_connus_et_pas_les_licences() {
        let dossier = tempfile::tempdir().unwrap();
        let racine = dossier.path();
        fs::create_dir_all(racine.join("fonts")).unwrap();
        fs::create_dir_all(racine.join("vendor")).unwrap();
        fs::write(racine.join("index.html"), "<!doctype html>").unwrap();
        fs::write(racine.join("app.js"), "1").unwrap();
        fs::write(racine.join("fonts").join("Jost-latin.woff2"), "f").unwrap();
        fs::write(racine.join("fonts").join("nappe.webp"), "i").unwrap();
        fs::write(racine.join("fonts").join("OFL-Jost.txt"), "licence").unwrap();
        fs::write(racine.join("vendor").join("three.LICENSE"), "licence").unwrap();
        let page = Page::lire(racine).unwrap();
        assert_eq!(
            page.adresses(),
            vec!["/", "/app.js", "/fonts/Jost-latin.woff2", "/fonts/nappe.webp"]
        );
        assert_eq!(
            page.fichier("/app.js").unwrap().type_mime,
            "text/javascript; charset=utf-8"
        );
        assert_eq!(page.fichier("/fonts/nappe.webp").unwrap().type_mime, "image/webp");
        assert!(page.fichier("/index.html").is_none());
        assert_eq!(page.empreinte.len(), 64);
    }

    #[test]
    fn sans_index_la_page_est_introuvable() {
        let dossier = tempfile::tempdir().unwrap();
        assert_eq!(
            Page::lire(dossier.path()).unwrap_err().code,
            Code::DossierPageIntrouvable
        );
    }
}

//! Les fichiers qu'une maquette nomme à côté d'elle, lus sur le disque pour être gardés avec sa version (`integrer` les met dans la
//! page). La même règle que `read` (`workspace`) : rien hors du dossier de la maquette, ses liens suivis ; hors du Workspace,
//! seulement ce que la conversation connaît déjà ou que l'utilisateur a permis.

use std::collections::{BTreeMap, VecDeque};
use std::fs;
use std::path::Path;

use crate::accord::lecture_demandee;
use crate::octets;
use crate::workspace::{Workspace, plus_proche_reel};

use super::integrer::{est_une_page, integrer, pages};

/// Combien de fichiers, au plus, et leur poids ensemble.
const NOMBRE_MAX: usize = 200;
const POIDS_MAX: u64 = 20 * 1024 * 1024;

/// Un fichier voisin : son chemin depuis le dossier de la maquette, avec des `/`, et son contenu.
pub type Voisin = (String, Vec<u8>);

/// Ce qui a été trouvé autour d'une maquette.
#[derive(Debug, Default)]
pub struct Autour {
    pub voisins: Vec<Voisin>,
    /// D'autres sont là, qui ne se lisent qu'avec un accord.
    pub a_demander: bool,
}

/// Les voisins de la maquette `fichier`, dont voici le texte `html`, et ceux des pages où elle mène. `permis` : ce nom se lit sans
/// autre accord.
pub fn autour(workspace: &Workspace, fichier: &Path, html: &str, permis: &dyn Fn(&str) -> bool) -> Autour {
    let (Some(dossier), Some(nom)) = (fichier.parent(), fichier.file_name()) else {
        return Autour::default();
    };
    let mut recolte = Recolte {
        workspace,
        dossier,
        reel: None,
        permis,
        vus: BTreeMap::new(),
        poids: 0,
        a_demander: false,
    };
    let elle_meme = nom.to_string_lossy().into_owned();
    recolte.vus.insert(elle_meme.clone(), None);
    let mut a_lire = VecDeque::from([(elle_meme, html.to_owned())]);
    while let Some((page, html)) = a_lire.pop_front() {
        integrer(&html, &page, &mut |nom| {
            // (Seule une feuille de style en nomme d'autres : le reste n'a pas à être recopié.)
            let contenu = recolte.lire(nom)?;
            Some(if nom.to_ascii_lowercase().ends_with(".css") {
                contenu.clone()
            } else {
                Vec::new()
            })
        });
        for autre in pages(&html, &page) {
            if est_une_page(&autre)
                && !recolte.vus.contains_key(&autre)
                && let Some(contenu) = recolte.lire(&autre)
            {
                let texte = octets::texte(contenu);
                a_lire.push_back((autre, texte));
            }
        }
    }
    Autour {
        voisins: recolte
            .vus
            .into_iter()
            .filter_map(|(nom, contenu)| Some((nom, contenu?)))
            .collect(),
        a_demander: recolte.a_demander,
    }
}

struct Recolte<'a> {
    workspace: &'a Workspace,
    dossier: &'a Path,
    /// Le dossier, ses liens suivis : regardé au premier voisin.
    reel: Option<std::path::PathBuf>,
    permis: &'a dyn Fn(&str) -> bool,
    /// Ceux qu'on a cherchés ; rien : pas là, ou pas pour elle.
    vus: BTreeMap<String, Option<Vec<u8>>>,
    poids: u64,
    a_demander: bool,
}

impl Recolte<'_> {
    fn lire(&mut self, nom: &str) -> Option<&Vec<u8>> {
        if !self.vus.contains_key(nom) {
            let contenu = (self.vus.len() <= NOMBRE_MAX).then(|| self.lu(nom)).flatten();
            self.vus.insert(nom.to_owned(), contenu);
        }
        self.vus.get(nom)?.as_ref()
    }

    fn lu(&mut self, nom: &str) -> Option<Vec<u8>> {
        let absolu = self.dossier.join(nom.split('/').collect::<std::path::PathBuf>());
        let chemin = self.workspace.a_lire(absolu);
        let permis = !lecture_demandee(chemin.lieu)
            || (self.permis)(nom)
            || (chemin.proche && self.workspace.empreintes.connait(&chemin.absolu));
        if !chemin.proche && !permis {
            self.a_demander = true;
            return None;
        }
        let dossier = self.dossier;
        let reel = self.reel.get_or_insert_with(|| plus_proche_reel(dossier));
        if !plus_proche_reel(&chemin.absolu).starts_with(&*reel) || self.workspace.est_secret(&chemin.absolu) {
            return None;
        }
        let infos = fs::metadata(&chemin.absolu).ok().filter(fs::Metadata::is_file)?;
        if !permis {
            self.a_demander = true;
            return None;
        }
        if self.poids + infos.len() > POIDS_MAX {
            return None;
        }
        let contenu = fs::read(&chemin.absolu).ok()?;
        self.poids += contenu.len() as u64;
        Some(contenu)
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    const PAGE: &str = "<link rel=stylesheet href=style.css><script src=js/app.js></script><img src=photo.png><img src=lien/secret.png><img src=.cache/x.png><a href=contact.html>c</a>";

    fn poser(dossier: &Path, nom: &str, contenu: &str) {
        let chemin = dossier.join(nom);
        fs::create_dir_all(chemin.parent().unwrap()).unwrap();
        fs::write(chemin, contenu).unwrap();
    }

    fn noms(autour: &Autour) -> Vec<&str> {
        autour.voisins.iter().map(|(nom, _)| nom.as_str()).collect()
    }

    fn monde() -> tempfile::TempDir {
        let temp = tempfile::tempdir().unwrap();
        let site = temp.path().join("site");
        poser(&site, "style.css", "@import 'base.css';");
        poser(&site, "base.css", "body{background:url(fond.webp)}");
        poser(&site, "fond.webp", "F");
        poser(&site, "js/app.js", "1");
        poser(&site, "photo.png", "P");
        poser(&site, ".cache/x.png", "X");
        poser(&site, "contact.html", "<img src=plan.png><a href=accueil.html>r</a>");
        poser(&site, "plan.png", "L");
        poser(&site, "jamais-nomme.png", "N");
        poser(temp.path(), "ailleurs/secret.png", "S");
        temp
    }

    #[test]
    fn dans_le_workspace_ses_voisins_se_lisent_ceux_d_une_autre_page_aussi() {
        let temp = monde();
        let workspace = Workspace::dossier(temp.path()).unwrap();
        let trouve = autour(&workspace, &workspace.depart().join("site/accueil.html"), PAGE, &|_| {
            false
        });
        assert_eq!(
            noms(&trouve),
            [
                "base.css",
                "contact.html",
                "fond.webp",
                "js/app.js",
                "photo.png",
                "plan.png",
                "style.css"
            ]
        );
        assert!(!trouve.a_demander);
    }

    #[test]
    fn un_lien_qui_sort_du_dossier_n_est_pas_suivi() {
        let temp = monde();
        let (ailleurs, lien) = (temp.path().join("ailleurs"), temp.path().join("site").join("lien"));
        #[cfg(windows)]
        std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .args([&lien, &ailleurs])
            .output()
            .unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&ailleurs, &lien).unwrap();
        assert!(lien.join("secret.png").is_file());
        let workspace = Workspace::dossier(temp.path()).unwrap();
        let trouve = autour(&workspace, &workspace.depart().join("site/accueil.html"), PAGE, &|_| {
            true
        });
        assert!(!noms(&trouve).iter().any(|nom| nom.contains("secret")));
    }

    #[test]
    fn hors_du_workspace_seul_ce_que_la_conversation_connait_se_lit_sans_demander() {
        let temp = monde();
        let ailleurs = tempfile::tempdir().unwrap();
        let workspace = Workspace::dossier(ailleurs.path()).unwrap();
        let page = temp.path().join("site/accueil.html");
        let trouve = autour(&workspace, &page, PAGE, &|_| false);
        assert!(trouve.voisins.is_empty() && trouve.a_demander);
        workspace.empreintes.noter(&temp.path().join("site/style.css"), "x");
        assert_eq!(noms(&autour(&workspace, &page, PAGE, &|_| false)), ["style.css"]);
        assert_eq!(autour(&workspace, &page, PAGE, &|_| true).voisins.len(), 7);
        // Rien à lire de plus : rien à demander.
        assert!(!autour(&workspace, &page, "<img src=absente.png>", &|_| false).a_demander);
        // Un secret d'Axolithe ne se lit jamais.
        let gardien = Workspace::dossier(temp.path())
            .unwrap()
            .avec_secrets(&[temp.path().join("site/photo.png")]);
        assert!(!noms(&autour(&gardien, &page, PAGE, &|_| true)).contains(&"photo.png"));
    }

    #[test]
    fn trop_lourd_ou_trop_nombreux_ils_restent_dehors() {
        let temp = monde();
        let site = temp.path().join("site");
        fs::write(site.join("photo.png"), vec![0; POIDS_MAX as usize + 1]).unwrap();
        let workspace = Workspace::dossier(temp.path()).unwrap();
        let page = site.join("accueil.html");
        assert!(!noms(&autour(&workspace, &page, PAGE, &|_| false)).contains(&"photo.png"));
        let beaucoup: String = (0..NOMBRE_MAX + 50)
            .map(|rang| {
                poser(&site, &format!("i/{rang}.png"), "i");
                format!("<img src=i/{rang}.png>")
            })
            .collect();
        assert_eq!(
            autour(&workspace, &page, &beaucoup, &|_| false).voisins.len(),
            NOMBRE_MAX
        );
    }
}

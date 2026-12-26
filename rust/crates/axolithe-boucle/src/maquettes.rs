//! Les maquettes d'une conversation suivent leurs fichiers : l'agent a écrit ou lancé une commande, et ce qu'une maquette déjà
//! montrée est devenue est gardé comme une version de plus, qu'il pense ou non à la montrer.

use std::path::Path;
use std::sync::Arc;

use axolithe_core::Probleme;
use axolithe_core::evenements::Genre;
use axolithe_outils::apercu::voisins::autour;
use axolithe_outils::empreintes::seul_a_ecrire;
use axolithe_outils::workspace::Workspace;
use axolithe_store::apercus::{self, Origine};
use serde_json::json;

use crate::conduite::Services;

/// Après un outil qui a pu changer des fichiers, ou une remise : les versions gardées, et les pages prévenues. Une version qui ne
/// se garde pas n'arrête pas le travail.
pub(crate) async fn suivre_et_dire(services: &Services, conversation: &str, workspace: Option<Arc<Workspace>>) {
    let (historique, id) = (services.historique_dossier.clone(), conversation.to_owned());
    let suivi = tokio::task::spawn_blocking(move || suivre(&historique, &id, workspace.as_deref())).await;
    match suivi.map_err(Probleme::interne).and_then(|suivi| suivi) {
        Ok(true) => {
            services
                .fil
                .publier(Genre::Maquettes, json!({ "conversationId": conversation }));
        }
        Ok(false) => {}
        Err(probleme) => tracing::warn!("Maquettes non suivies : {probleme}"),
    }
}

/// Garde ce que les fichiers des maquettes de `conversation` contiennent, quand aucune version ne l'a déjà. Faux : elle n'a aucune
/// maquette, rien n'est à redire à la page. `workspace` : celui de l'agent ; sans lui, seuls les voisins déjà gardés sont relus.
pub fn suivre(historique: &Path, conversation: &str, workspace: Option<&Workspace>) -> Result<bool, Probleme> {
    let versions = apercus::liste(historique, conversation)?;
    if versions.is_empty() {
        return Ok(false);
    }
    // Pas pendant qu'un autre agent écrit : une page et sa feuille de style se lisent ensemble.
    let _seul = seul_a_ecrire();
    for derniere in apercus::dernieres(&versions) {
        let Some(contenu) = apercus::fichier(&derniere.chemin) else {
            continue;
        };
        if contenu.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let chemin = Path::new(&derniere.chemin);
        let sans_workspace;
        let workspace = match (workspace, chemin.parent()) {
            (Some(workspace), _) => workspace,
            (None, Some(dossier)) => {
                sans_workspace = Workspace::aucun(dossier)?;
                &sans_workspace
            }
            (None, None) => continue,
        };
        // Un voisin gardé avec la version d'avant a déjà été permis.
        let voisins = autour(workspace, chemin, &String::from_utf8_lossy(&contenu), &|nom| {
            derniere.voisins.contains_key(nom)
        })
        .voisins;
        if !versions
            .iter()
            .any(|version| version.est_de(&derniere.chemin) && version.contient(&contenu, &voisins))
        {
            let ecran = derniere.ecran;
            apercus::garder(
                historique,
                conversation,
                chemin,
                &contenu,
                &voisins,
                ecran,
                Origine::Ecrite,
            )?;
        }
    }
    Ok(true)
}

#[cfg(test)]
mod essais {
    use std::fs;

    use axolithe_store::apercus::{Ecran, Version, liste};

    use super::*;

    const ICI: &str = "11111111-1111-4111-8111-111111111111";

    #[test]
    fn ce_que_l_agent_change_sans_le_montrer_devient_une_version() {
        let temp = axolithe_essais::dossier().unwrap();
        let (historique, site) = (temp.path().join("history"), temp.path().join("site"));
        fs::create_dir_all(&site).unwrap();
        let page = site.join("accueil.html");
        let workspace = Workspace::dossier(&site).unwrap();
        let suivre = || suivre(&historique, ICI, Some(&workspace)).unwrap();
        let toutes = || -> Vec<(u32, &'static str, Vec<String>)> {
            let dite = |v: Version| (v.version, v.origine.nom(), v.voisins.into_keys().collect());
            liste(&historique, ICI).unwrap().into_iter().map(dite).collect()
        };
        // Un fichier jamais montré n'est pas une maquette.
        fs::write(&page, "<link rel=stylesheet href=style.css>").unwrap();
        assert!(!suivre());
        assert!(toutes().is_empty() && !historique.exists());

        let ecran = Ecran {
            largeur: 390,
            hauteur: 844,
        };
        apercus::garder(
            &historique,
            ICI,
            &page,
            &fs::read(&page).unwrap(),
            &[],
            ecran,
            Origine::Montree,
        )
        .unwrap();
        assert!(suivre());
        assert_eq!(toutes().len(), 1, "rien n'a changé");
        // Sa feuille de style arrive, puis change seule ; puis la page.
        fs::write(site.join("style.css"), "a{}").unwrap();
        suivre();
        fs::write(site.join("style.css"), "b{}").unwrap();
        suivre();
        suivre();
        let style = || vec!["style.css".to_string()];
        assert_eq!(
            toutes(),
            [(1, "montree", vec![]), (2, "ecrite", style()), (3, "ecrite", style())]
        );
        assert_eq!(liste(&historique, ICI).unwrap()[2].ecran, ecran);
        // Redevenue celle d'avant, vidée ou effacée : rien de plus à garder.
        fs::write(site.join("style.css"), "a{}").unwrap();
        suivre();
        fs::write(&page, " \n").unwrap();
        suivre();
        fs::remove_file(&page).unwrap();
        assert!(suivre());
        assert_eq!(toutes().len(), 3);
    }
}

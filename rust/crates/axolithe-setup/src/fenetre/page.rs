//! Ce que la fenêtre sert à sa page, et rien d'autre : la page de l'installeur (`interface/`), et les pièces de la page
//! d'Axolithe qu'elle reprend telles quelles (`public/` : valeurs, polices, composants, ce qui vit). Tout est dans le
//! programme : l'installeur s'ouvre sans réseau et sans un fichier à côté de lui.

use std::borrow::Cow;

use wry::http::{Request, Response};

macro_rules! de_l_installeur {
    ($nom:literal) => {
        (
            concat!("/", $nom),
            include_bytes!(concat!("../../interface/", $nom)).as_slice(),
        )
    };
}
macro_rules! d_axolithe {
    ($nom:literal) => {
        (
            concat!("/", $nom),
            include_bytes!(concat!("../../../../../public/", $nom)).as_slice(),
        )
    };
}

/// Chaque fichier que la page demande.
const FICHIERS: &[(&str, &[u8])] = &[
    de_l_installeur!("installeur.html"),
    de_l_installeur!("installeur.css"),
    de_l_installeur!("pieces.css"),
    de_l_installeur!("installeur.mjs"),
    de_l_installeur!("scene.mjs"),
    de_l_installeur!("couronne.mjs"),
    de_l_installeur!("accorder.mjs"),
    de_l_installeur!("bulles.mjs"),
    de_l_installeur!("deplacer.mjs"),
    de_l_installeur!("ecrans.mjs"),
    de_l_installeur!("entretien.mjs"),
    de_l_installeur!("journal.mjs"),
    de_l_installeur!("modele.mjs"),
    de_l_installeur!("pieces.mjs"),
    de_l_installeur!("textes.mjs"),
    d_axolithe!("style/polices.css"),
    d_axolithe!("style/valeurs.css"),
    d_axolithe!("style/base.css"),
    d_axolithe!("composants/noeud.mjs"),
    d_axolithe!("composants/bouton.css"),
    d_axolithe!("composants/bouton.mjs"),
    d_axolithe!("composants/champ.css"),
    d_axolithe!("composants/champ.mjs"),
    d_axolithe!("composants/interrupteur.css"),
    d_axolithe!("composants/interrupteur.mjs"),
    d_axolithe!("fenetre/decoupe-onglets.mjs"),
    d_axolithe!("fenetre/decoupe-dessin.mjs"),
    d_axolithe!("fenetre/decoupe-forme.mjs"),
    d_axolithe!("vivant/gl.mjs"),
    d_axolithe!("vivant/eclipse.mjs"),
    d_axolithe!("assets/matiere/metal.webp"),
    d_axolithe!("assets/matiere/metal-noir.webp"),
    d_axolithe!("assets/matiere/couronne.webp"),
    d_axolithe!("fonts/Jost-latin.woff2"),
    d_axolithe!("fonts/Jost-latin-ext.woff2"),
    d_axolithe!("fonts/Gloock-latin.woff2"),
    d_axolithe!("fonts/Gloock-latin-ext.woff2"),
    d_axolithe!("fonts/JetBrainsMono-Variable.ttf"),
];

fn genre(chemin: &str) -> &'static str {
    match chemin.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "mjs" => "text/javascript; charset=utf-8",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

/// La réponse à une demande de la page.
pub(super) fn servir(requete: &Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let chemin = match requete.uri().path() {
        "/" => "/installeur.html",
        autre => autre,
    };
    let trouve = FICHIERS.iter().find(|(nom, _)| *nom == chemin);
    let (statut, octets) = trouve.map_or((404, [].as_slice()), |(_, octets)| (200, *octets));
    Response::builder()
        .status(statut)
        .header("Content-Type", genre(chemin))
        .body(Cow::Borrowed(octets))
        .unwrap_or_else(|_| Response::new(Cow::Borrowed(octets)))
}

#[cfg(test)]
mod essais {
    use super::*;

    /// Les adresses qu'un fichier cite : `from '…'`, `import('…')`, `url('…')`, `href="…"`, `src="…"`, `'/assets/…'`.
    fn citees(texte: &str) -> Vec<String> {
        let mut trouvees = Vec::new();
        for debut in ["from '", "url('", "href=\"", "src=\"", "import('", "= '/assets/"] {
            for morceau in texte.split(debut).skip(1) {
                let fin = if debut.ends_with('"') { '"' } else { '\'' };
                let mot = morceau.split(fin).next().unwrap_or_default();
                let mot = if debut.ends_with("/assets/") {
                    format!("/assets/{mot}")
                } else {
                    mot.to_string()
                };
                if !mot.starts_with('#') && !mot.contains("://") && !mot.starts_with("data:") {
                    trouvees.push(mot);
                }
            }
        }
        trouvees
    }

    fn resolue(depuis: &str, vers: &str) -> String {
        let mut parties: Vec<&str> = if vers.starts_with('/') {
            Vec::new()
        } else {
            depuis.split('/').collect::<Vec<_>>().split_last().unwrap().1.to_vec()
        };
        for partie in vers.split('/') {
            match partie {
                "." | "" => {}
                ".." => {
                    parties.pop();
                }
                nom => parties.push(nom),
            }
        }
        format!(
            "/{}",
            parties
                .iter()
                .filter(|p| !p.is_empty())
                .copied()
                .collect::<Vec<_>>()
                .join("/")
        )
    }

    /// La page d'Axolithe change souvent : une pièce reprise qui en appelle une autre doit l'amener avec elle, sinon
    /// l'installeur s'ouvre sur une page morte.
    #[test]
    fn la_page_a_tout_ce_qu_elle_demande() {
        for (nom, octets) in FICHIERS {
            if !matches!(
                genre(nom).split(';').next(),
                Some("text/html" | "text/css" | "text/javascript")
            ) {
                continue;
            }
            let texte = std::str::from_utf8(octets).unwrap();
            // Les exemples des commentaires ne se chargent pas.
            let utile: String = texte
                .lines()
                .filter(|ligne| !ligne.trim_start().starts_with(['*', '/']))
                .collect::<Vec<_>>()
                .join("\n");
            for citee in citees(&utile) {
                let voulue = resolue(nom, &citee);
                assert!(
                    FICHIERS.iter().any(|(present, _)| *present == voulue),
                    "{nom} demande {voulue}, que l'installeur n'a pas"
                );
            }
        }
    }
}

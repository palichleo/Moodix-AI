//! La maquette telle qu'elle s'ouvre : la version gardée, avec trois ajouts que son fichier n'a pas. Chaque balise porte sa
//! ligne (`data-axolithe-ligne`), pour dire au modèle où est un défaut ; ses fichiers voisins sont dans la page même
//! (`axolithe_outils::apercu::integrer`) ; et le script d'Axolithe (`sonde.js`) passe avant tout le reste, pour répondre à la page et
//! relever ce qui ne va pas.

use axolithe_outils::apercu::balises::balises;
use axolithe_outils::apercu::integrer::{Retouche, integrer};

/// Le script ajouté à la maquette. Il tourne enfermé avec elle.
const SONDE: &str = include_str!("sonde.js");
/// Sa place pour les lignes que les voisins ajoutent : `[la première, combien de plus, le fichier]`.
const AJOUTS: &str = "[/* ajouts */]";

/// La page `nom` de la maquette, prête à s'ouvrir. `voisin` : le contenu d'un fichier gardé avec elle.
pub(super) fn a_ouvrir(html: &str, nom: &str, voisin: &mut dyn FnMut(&str) -> Option<Vec<u8>>) -> String {
    let html = html.strip_prefix('\u{feff}').unwrap_or(html);
    let entree = apres_le_doctype(html);
    let mut retouches = marques(html);
    retouches.extend(integrer(html, nom, voisin));
    // (À la même place, la marque d'abord : c'est l'ordre où elles sont là.)
    retouches.sort_by_key(|retouche| retouche.place.start);
    let mut ajouts = Vec::new();
    let mut prete = String::with_capacity(html.len() * 5 / 4 + SONDE.len());
    let (mut ici, mut compte, mut ligne) = (entree, 0, 1 + html[..entree].matches('\n').count());
    for Retouche { place, texte, nom } in retouches {
        // Dans un morceau déjà remplacé, ou avant le début.
        if place.start < ici {
            continue;
        }
        prete.push_str(&html[ici..place.start]);
        ligne += prete[compte..].matches('\n').count();
        compte = prete.len();
        let plus = texte.matches('\n').count();
        let moins = html[place.clone()].matches('\n').count();
        if nom.is_some() || plus != moins {
            ajouts.push(serde_json::json!([
                ligne,
                plus as i64 - moins as i64,
                nom.unwrap_or_default()
            ]));
        }
        prete.push_str(&texte);
        ici = place.end;
    }
    prete.push_str(&html[ici..]);
    // (Un nom de fichier ne ferme pas la balise du script.)
    let ajouts = serde_json::Value::Array(ajouts).to_string().replace('<', "\\u003c");
    format!(
        "{}<script>{}</script>{prete}",
        &html[..entree],
        SONDE.replace(AJOUTS, &ajouts)
    )
}

/// La place juste après `<!doctype …>` (la page garde ainsi son mode d'affichage), ou le début quand il n'y en a pas.
fn apres_le_doctype(html: &str) -> usize {
    let mut ici = 0;
    loop {
        let reste = &html[ici..];
        let vide = reste.len() - reste.trim_start().len();
        let reste = &reste[vide..];
        if reste.starts_with("<!--") {
            let Some(fin) = reste[2..].find("-->") else {
                return 0;
            };
            ici += vide + 2 + fin + 3;
        } else if reste
            .get(..9)
            .is_some_and(|debut| debut.eq_ignore_ascii_case("<!doctype"))
        {
            return reste.find('>').map_or(0, |fin| ici + vide + fin + 1);
        } else {
            return 0;
        }
    }
}

/// La ligne de chaque balise ouvrante, à mettre après son nom.
fn marques(html: &str) -> Vec<Retouche> {
    let (mut ligne, mut compte) = (1, 0);
    balises(html)
        .map(|balise| {
            ligne += html[compte..balise.debut].matches('\n').count();
            compte = balise.debut;
            Retouche {
                place: balise.apres_le_nom..balise.apres_le_nom,
                texte: format!(" data-axolithe-ligne=\"{ligne}\""),
                nom: None,
            }
        })
        .collect()
}

#[cfg(test)]
mod essais {
    use super::*;

    /// La copie prête, sans le script d'Axolithe.
    fn copie(html: &str, voisins: &[(&str, &str)]) -> String {
        let prete = a_ouvrir(html, "accueil.html", &mut |nom| {
            let voisin = voisins.iter().find(|(sien, _)| *sien == nom);
            voisin.map(|(_, contenu)| contenu.as_bytes().to_vec())
        });
        let (avant, reste) = prete.split_once("<script>").unwrap();
        format!("{avant}{}", reste.split_once("</script>").unwrap().1)
    }

    fn marquee(html: &str) -> String {
        copie(html, &[])
    }

    /// Chaque balise marquée, avec sa ligne.
    fn lignes(html: &str) -> Vec<String> {
        marquee(html)
            .split('<')
            .filter_map(|morceau| morceau.split_once(" data-axolithe-ligne=\""))
            .map(|(nom, reste)| format!("{nom}:{}", reste.split('"').next().unwrap_or_default()))
            .collect()
    }

    #[test]
    fn chaque_balise_porte_sa_ligne_et_le_reste_ne_bouge_pas() {
        let html = "<html lang=fr>\r\n<body class='a>b'>\n<!-- <p>non</p> --><!--> <i>oui</i>\n<p title=it's>1 < 2 && a<b c</p><br/>\n<img alt = \"x > y\nz\" src=a><em>e</em></body>";
        assert_eq!(
            lignes(html),
            ["html:1", "body:2", "i:3", "p:4", "b:4", "br:4", "img:5", "em:6"]
        );
        let sans: String = {
            const MARQUE: &str = " data-axolithe-ligne=\"";
            let mut texte = marquee(html);
            while let Some(debut) = texte.find(MARQUE) {
                let fin = debut + MARQUE.len() + texte[debut + MARQUE.len()..].find('"').unwrap() + 1;
                texte.replace_range(debut..fin, "");
            }
            texte
        };
        assert_eq!(sans, html);
    }

    #[test]
    fn rien_n_est_marque_dans_un_script_un_style_ou_un_titre() {
        let html = "<title>a <b></title>\n<style>/* <p> */</style>\n<script>const x = '<div>' + a<b;</SCRIPT>\n<textarea><p></textarea>\n<p>x</p>";
        assert_eq!(lignes(html), ["title:1", "style:2", "script:3", "textarea:4", "p:5"]);
        // Une balise jamais fermée, un accent, une fin de fichier au milieu : rien ne casse.
        for casse in ["<script>x", "<p title=\"é", "é<", "<a", "<!--", "<p =", "<é>"] {
            marquee(casse);
            copie(casse, &[("x", "")]);
        }
    }

    #[test]
    fn le_script_d_axolithe_passe_avant_tout_mais_apres_le_doctype() {
        let a_ouvrir = |html: &str| a_ouvrir(html, "a.html", &mut |_| None);
        let prete = a_ouvrir("\u{feff}<!-- a\n -->\n<!DOCTYPE html>\n<p>x</p>");
        assert!(prete.starts_with("<!-- a\n -->\n<!DOCTYPE html><script>"));
        assert!(prete.ends_with("</script>\n<p data-axolithe-ligne=\"4\">x</p>"));
        assert!(a_ouvrir("<p>x</p>").starts_with("<script>"));
        assert!(a_ouvrir("<!-- x --><p>x</p>").starts_with("<script>"));
        // Il ne se ferme pas lui-même.
        assert!(!SONDE.to_ascii_lowercase().contains("</script") && !SONDE.contains("<!--"));
    }

    #[test]
    fn ses_voisins_sont_dans_la_page_et_chaque_ligne_garde_la_sienne() {
        let html = "<!doctype html>\n<link rel=stylesheet href=a.css>\n<script src=app.js></script>\n<script src=fin.js defer></script>\n<p>x</p>";
        let voisins = [
            ("a.css", "a{}\nb{}\n"),
            ("app.js", "un\ndeux\ntrois"),
            ("fin.js", "quatre"),
        ];
        assert_eq!(
            copie(html, &voisins),
            "<!doctype html>\n<style data-axolithe-ligne=\"2\"  >a{}\nb{}\n</style>\n<script data-axolithe-ligne=\"3\" >un\ndeux\ntrois</script>\n\n<p data-axolithe-ligne=\"5\">x</p><script>quatre</script>"
        );
        // Le script d'Axolithe sait où chacun commence dans la copie, et combien de lignes il y ajoute.
        let prete = a_ouvrir(html, "accueil.html", &mut |nom| {
            voisins
                .iter()
                .find(|(sien, _)| *sien == nom)
                .map(|(_, contenu)| contenu.as_bytes().to_vec())
        });
        assert!(
            prete.contains(r#"[[2,2,"a.css"],[5,2,"app.js"],[9,0,"fin.js"]]"#),
            "{prete}"
        );
        assert_eq!(SONDE.matches(AJOUTS).count(), 1);
    }
}

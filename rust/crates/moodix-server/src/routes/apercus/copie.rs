//! La maquette telle qu'elle s'ouvre : la version gardée, avec deux ajouts que son fichier n'a pas. Chaque balise porte sa
//! ligne (`data-moodix-ligne`), pour dire au modèle où est un défaut ; et le script de Moodix (`sonde.js`) passe avant tout le
//! reste, pour répondre à la page et relever ce qui ne va pas.

/// Le script ajouté à la maquette. Il tourne enfermé avec elle.
const SONDE: &str = include_str!("sonde.js");

/// Les balises dont le contenu n'est pas du HTML : rien n'y est marqué.
const TEXTE_BRUT: [&str; 9] = [
    "script", "style", "textarea", "title", "noscript", "iframe", "xmp", "noembed", "noframes",
];

/// La maquette prête à s'ouvrir.
pub(super) fn a_ouvrir(html: &str) -> String {
    let html = html.strip_prefix('\u{feff}').unwrap_or(html);
    let entree = apres_le_doctype(html);
    let (avant, apres) = html.split_at(entree);
    let lignes_avant = avant.matches('\n').count();
    let mut prete = String::with_capacity(html.len() * 5 / 4 + SONDE.len());
    prete.push_str(avant);
    prete.push_str("<script>");
    prete.push_str(SONDE);
    prete.push_str("</script>");
    marquer(apres, lignes_avant + 1, &mut prete);
    prete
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

/// `html`, dont la première ligne est la `ligne`-ième du fichier, chaque balise ouvrante avec la sienne.
fn marquer(html: &str, mut ligne: usize, sortie: &mut String) {
    let octets = html.as_bytes();
    // Ce qui est déjà recopié, et ce qui est déjà compté.
    let (mut recopie, mut compte, mut ici) = (0, 0, 0);
    while let Some(trouve) = html[ici..].find('<') {
        let debut = ici + trouve;
        let reste = &html[debut..];
        if reste.starts_with("<!--") {
            ici = reste[2..].find("-->").map_or(html.len(), |fin| debut + 2 + fin + 3);
            continue;
        }
        if !octets.get(debut + 1).is_some_and(u8::is_ascii_alphabetic) {
            ici = debut + 1;
            continue;
        }
        let nom = &reste[1..];
        let nom = &nom[..nom
            .find(|c: char| c.is_ascii_whitespace() || c == '/' || c == '>')
            .unwrap_or(nom.len())];
        let apres_le_nom = debut + 1 + nom.len();
        ligne += html[compte..debut].matches('\n').count();
        compte = debut;
        sortie.push_str(&html[recopie..apres_le_nom]);
        sortie.push_str(&format!(" data-moodix-ligne=\"{ligne}\""));
        recopie = apres_le_nom;
        ici = fin_de_la_balise(octets, apres_le_nom);
        let nom = nom.to_ascii_lowercase();
        if TEXTE_BRUT.contains(&nom.as_str()) {
            ici = fermeture(octets, ici, nom.as_bytes());
        }
    }
    sortie.push_str(&html[recopie..]);
}

/// La place après le `>` qui ferme la balise ouverte, hors des valeurs entre guillemets.
fn fin_de_la_balise(octets: &[u8], mut ici: usize) -> usize {
    while let Some(octet) = octets.get(ici) {
        ici += 1;
        match octet {
            b'>' => return ici,
            b'=' => {
                while octets.get(ici).is_some_and(u8::is_ascii_whitespace) {
                    ici += 1;
                }
                if let Some(guillemet @ (b'"' | b'\'')) = octets.get(ici) {
                    ici += 1;
                    while octets.get(ici).is_some_and(|octet| octet != guillemet) {
                        ici += 1;
                    }
                    ici += 1;
                }
            }
            _ => {}
        }
    }
    octets.len()
}

/// La place de `</nom`, à partir de `ici` ; la fin sans elle.
fn fermeture(octets: &[u8], ici: usize, nom: &[u8]) -> usize {
    (ici..octets.len())
        .find(|debut| {
            octets[*debut] == b'<'
                && octets.get(debut + 1) == Some(&b'/')
                && octets
                    .get(debut + 2..debut + 2 + nom.len())
                    .is_some_and(|sien| sien.eq_ignore_ascii_case(nom))
        })
        .unwrap_or(octets.len())
}

#[cfg(test)]
mod essais {
    use super::*;

    fn marquee(html: &str) -> String {
        let mut sortie = String::new();
        marquer(html, 1, &mut sortie);
        sortie
    }

    /// Chaque balise marquée, avec sa ligne.
    fn lignes(html: &str) -> Vec<String> {
        marquee(html)
            .split('<')
            .filter_map(|morceau| morceau.split_once(" data-moodix-ligne=\""))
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
            let mut texte = marquee(html);
            while let Some(debut) = texte.find(" data-moodix-ligne=\"") {
                let fin = texte[debut + 20..].find('"').unwrap() + debut + 21;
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
            a_ouvrir(casse);
        }
    }

    #[test]
    fn le_script_de_moodix_passe_avant_tout_mais_apres_le_doctype() {
        let prete = a_ouvrir("\u{feff}<!-- a\n -->\n<!DOCTYPE html>\n<p>x</p>");
        assert!(prete.starts_with("<!-- a\n -->\n<!DOCTYPE html><script>"));
        assert!(prete.ends_with("</script>\n<p data-moodix-ligne=\"4\">x</p>"));
        assert!(a_ouvrir("<p>x</p>").starts_with("<script>"));
        assert!(a_ouvrir("<!-- x --><p>x</p>").starts_with("<script>"));
        // Il ne se ferme pas lui-même.
        assert!(!SONDE.to_ascii_lowercase().contains("</script") && !SONDE.contains("<!--"));
    }
}

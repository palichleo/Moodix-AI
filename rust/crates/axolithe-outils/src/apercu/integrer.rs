//! Les fichiers qu'une maquette nomme à côté d'elle (sa feuille de style, ses scripts, ses images), mis dans la page même : son
//! cadre enfermé ne charge rien, et sa politique ne change pas. Rien n'est lu ici : `lire` donne un fichier par son nom, ou rien,
//! et la page le demande alors en vain, comme avant.

use std::ops::Range;

use axolithe_core::fichiers::reste_dedans;
use base64::Engine as _;

use super::balises::{Attribut, Balise, balises};

/// Ce que les voisins ajoutent à une page, au plus : une image nommée cent fois y est cent fois.
const AJOUT_MAX: usize = 64 * 1024 * 1024;
/// Les feuilles de style qui s'appellent l'une l'autre, au plus.
const PROFONDEUR: u8 = 5;

/// Un morceau de la page remplacé. `nom` : le fichier voisin d'où vient ce qui le remplace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Retouche {
    pub place: Range<usize>,
    pub texte: String,
    pub nom: Option<String>,
}

/// Donne un fichier voisin par son nom.
pub type Lire<'a> = &'a mut dyn FnMut(&str) -> Option<Vec<u8>>;

/// Le genre d'une image, d'une police, d'un son ou d'une vidéo, d'après son nom ; rien pour tout autre fichier.
fn genre(nom: &str) -> Option<&'static str> {
    let (_, extension) = nom.rsplit_once('.')?;
    Some(match extension.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "bmp" => "image/bmp",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => return None,
    })
}

/// Une autre page HTML, d'après son nom.
pub fn est_une_page(nom: &str) -> bool {
    nom.rsplit_once('.')
        .is_some_and(|(_, extension)| ["html", "htm"].iter().any(|la| la.eq_ignore_ascii_case(extension)))
}

fn sans_pourcents(texte: &str) -> Option<String> {
    let mut octets = Vec::with_capacity(texte.len());
    let mut reste = texte.as_bytes();
    while let [premier, suite @ ..] = reste {
        reste = suite;
        if *premier == b'%'
            && let Some((code, apres)) = suite.split_at_checked(2)
            && let Ok(octet) = u8::from_str_radix(std::str::from_utf8(code).ok()?, 16)
        {
            octets.push(octet);
            reste = apres;
        } else {
            octets.push(*premier);
        }
    }
    String::from_utf8(octets).ok()
}

/// Le dossier d'un voisin, depuis celui de la maquette ; vide pour le même.
fn dossier_de(nom: &str) -> &str {
    nom.rsplit_once('/').map_or("", |(dossier, _)| dossier)
}

/// Le voisin que `adresse` nomme, écrite dans un fichier du dossier `depuis` : son chemin depuis le dossier de la maquette, avec
/// des `/`. Rien pour une adresse du web, une adresse entière, ou ce qui sort de ce dossier.
pub fn voisin_nomme(depuis: &str, adresse: &str) -> Option<String> {
    let adresse = adresse.trim();
    let chemin = &adresse[..adresse.find(['?', '#']).unwrap_or(adresse.len())];
    if chemin.is_empty() || chemin.starts_with('/') || chemin.contains(':') {
        return None;
    }
    let mut parties: Vec<&str> = depuis.split('/').filter(|partie| !partie.is_empty()).collect();
    let chemin = sans_pourcents(chemin)?;
    for partie in chemin.split('/') {
        match partie {
            "" | "." => {}
            ".." => drop(parties.pop()?),
            _ => parties.push(partie),
        }
    }
    Some(parties.join("/")).filter(|nom| reste_dedans(nom))
}

/// Les autres pages où mènent les liens de `html`, écrite dans le dossier de la page `page`.
pub fn pages(html: &str, page: &str) -> Vec<String> {
    balises(html)
        .filter(|balise| ["a", "area"].iter().any(|nom| balise.nom().eq_ignore_ascii_case(nom)))
        .flat_map(|balise| balise.attributs())
        .filter(|attribut| attribut.est("href"))
        .filter_map(|attribut| voisin_nomme(dossier_de(page), &attribut.lue()))
        .filter(|nom| est_une_page(nom))
        .collect()
}

/// Ce qu'il faut changer dans `html` pour que ses voisins y soient. `page` : son nom depuis le dossier de la maquette.
pub fn integrer(html: &str, page: &str, lire: Lire<'_>) -> Vec<Retouche> {
    let mut travail = Travail {
        lire,
        reste: AJOUT_MAX,
        retouches: Vec::new(),
    };
    for balise in balises(html) {
        travail.une(html, &balise, dossier_de(page));
    }
    travail.retouches
}

struct Travail<'a> {
    lire: Lire<'a>,
    /// Ce qui peut encore s'ajouter, en octets.
    reste: usize,
    retouches: Vec<Retouche>,
}

impl Travail<'_> {
    fn changer(&mut self, place: Range<usize>, texte: impl Into<String>, nom: Option<&str>) {
        self.retouches.push(Retouche {
            place,
            texte: texte.into(),
            nom: nom.map(str::to_owned),
        });
    }

    fn donne(&mut self, nom: &str) -> Option<Vec<u8>> {
        let octets = (self.lire)(nom)?;
        self.reste = self.reste.checked_sub(octets.len())?;
        Some(octets)
    }

    fn texte(&mut self, nom: &str) -> Option<String> {
        let octets = self.donne(nom)?;
        let texte = String::from_utf8_lossy(&octets);
        Some(texte.strip_prefix('\u{feff}').unwrap_or(&texte).to_owned())
    }

    /// L'adresse `data:` d'une image, d'une police, d'un son ou d'une vidéo.
    fn donnees(&mut self, depuis: &str, adresse: &str) -> Option<String> {
        let nom = voisin_nomme(depuis, adresse)?;
        let genre = genre(&nom)?;
        let octets = self.donne(&nom)?;
        let ancre = adresse.find('#').map_or("", |ici| adresse[ici..].trim_end());
        let contenu = base64::engine::general_purpose::STANDARD.encode(octets);
        Some(format!(
            "data:{genre};base64,{contenu}{}",
            ancre.replace(['"', '\'', ')'], "")
        ))
    }

    fn une(&mut self, html: &str, balise: &Balise<'_>, depuis: &str) {
        let attributs = balise.attributs();
        let lu = |nom: &str| attributs.iter().find(|attribut| attribut.est(nom)).map(Attribut::lue);
        match balise.nom().to_ascii_lowercase().as_str() {
            "link" => {
                let rel = lu("rel").unwrap_or_default().to_ascii_lowercase();
                let est = |mot: &str| rel.split_ascii_whitespace().any(|un| un == mot);
                if est("stylesheet") && !est("alternate") {
                    self.feuille_liee(balise, &attributs, depuis);
                } else if est("icon") {
                    self.adresses(&attributs, &["href"], depuis);
                }
            }
            "script" => self.script(html, balise, &attributs, depuis),
            "style" => {
                let contenu = &html[balise.contenu.clone()];
                let pret = self.css(contenu, depuis, 0);
                if pret != contenu {
                    self.changer(balise.contenu.clone(), pret, None);
                }
            }
            "img" | "source" | "video" | "audio" | "input" => {
                self.adresses(&attributs, &["src", "poster"], depuis);
                for attribut in attributs.iter().filter(|attribut| attribut.est("srcset")) {
                    self.plusieurs(attribut, depuis);
                }
            }
            "image" => self.adresses(&attributs, &["href", "xlink:href"], depuis),
            _ => {}
        }
        for attribut in attributs.iter().filter(|attribut| attribut.est("style")) {
            let ecrit = attribut.lue();
            let pret = self.css(&ecrit, depuis, 0);
            if pret != ecrit {
                self.valeur(attribut, &pret);
            }
        }
    }

    fn valeur(&mut self, attribut: &Attribut<'_>, valeur: &str) {
        let ecrite = valeur.replace('&', "&amp;").replace('"', "&quot;");
        self.changer(attribut.place_de_la_valeur.clone(), format!("\"{ecrite}\""), None);
    }

    fn adresses(&mut self, attributs: &[Attribut<'_>], noms: &[&str], depuis: &str) {
        for attribut in attributs.iter().filter(|un| noms.iter().any(|nom| un.est(nom))) {
            if let Some(adresse) = self.donnees(depuis, &attribut.lue()) {
                self.valeur(attribut, &adresse);
            }
        }
    }

    /// `srcset` : `petite.png 1x, grande.png 2x`.
    fn plusieurs(&mut self, attribut: &Attribut<'_>, depuis: &str) {
        let ecrit = attribut.lue();
        if ecrit.contains("data:") {
            return;
        }
        let mut change = false;
        let candidates: Vec<String> = ecrit
            .split(',')
            .map(|une| {
                let une = une.trim();
                let (adresse, taille) = une.split_once(char::is_whitespace).unwrap_or((une, ""));
                match self.donnees(depuis, adresse) {
                    Some(prete) => {
                        change = true;
                        format!("{prete} {taille}")
                    }
                    None => une.to_owned(),
                }
            })
            .collect();
        if change {
            self.valeur(attribut, &candidates.join(", "));
        }
    }

    /// `<link rel="stylesheet" href="style.css">` devient `<style>`, à la même place.
    fn feuille_liee(&mut self, balise: &Balise<'_>, attributs: &[Attribut<'_>], depuis: &str) {
        let Some(nom) = attributs
            .iter()
            .find(|attribut| attribut.est("href"))
            .and_then(|href| voisin_nomme(depuis, &href.lue()))
        else {
            return;
        };
        let Some(contenu) = self.feuille(&nom, 0) else { return };
        self.changer(balise.debut + 1..balise.apres_le_nom, "style", None);
        for attribut in attributs {
            if ["rel", "href", "type", "as", "integrity", "crossorigin"]
                .iter()
                .any(|nom| attribut.est(nom))
            {
                self.changer(attribut.place.clone(), "", None);
            }
        }
        self.changer(balise.fin..balise.fin, format!("{contenu}</style>"), Some(&nom));
    }

    /// `<script src="app.js">` : le même, son texte dedans. Celui qui attend la fin de la page (`defer`, `async`) y est mis.
    fn script(&mut self, html: &str, balise: &Balise<'_>, attributs: &[Attribut<'_>], depuis: &str) {
        let Some(nom) = attributs
            .iter()
            .find(|attribut| attribut.est("src"))
            .and_then(|src| voisin_nomme(depuis, &src.lue()))
            .filter(|nom| {
                nom.rsplit_once('.')
                    .is_some_and(|(_, extension)| ["js", "mjs"].contains(&extension.to_ascii_lowercase().as_str()))
            })
        else {
            return;
        };
        let Some(contenu) = self.texte(&nom) else { return };
        // Rien de ce qu'il écrit ne ferme sa balise.
        let contenu = echapper(&echapper(&contenu, "</script", "<\\/script"), "<!--", "<\\!--");
        let ote = |attribut: &Attribut<'_>| {
            ["src", "defer", "async", "integrity", "crossorigin"]
                .iter()
                .any(|nom| attribut.est(nom))
        };
        let module = attributs
            .iter()
            .any(|attribut| attribut.est("type") && attribut.valeur.trim().eq_ignore_ascii_case("module"));
        let attend = !module && attributs.iter().any(|un| un.est("defer") || un.est("async"));
        if attend {
            let fin = html[balise.contenu.end..]
                .find('>')
                .map_or(html.len(), |ferme| balise.contenu.end + ferme + 1);
            let siens: String = attributs
                .iter()
                .filter(|attribut| !ote(attribut))
                .map(|attribut| format!(" {}", &html[attribut.place.clone()]))
                .collect();
            self.changer(balise.debut..fin, "", None);
            let ouvre = format!("<script{siens}>");
            self.changer(html.len()..html.len(), format!("{ouvre}{contenu}</script>"), Some(&nom));
            return;
        }
        for attribut in attributs.iter().filter(|attribut| ote(attribut)) {
            self.changer(attribut.place.clone(), "", None);
        }
        self.changer(balise.contenu.clone(), contenu, Some(&nom));
    }

    fn feuille(&mut self, nom: &str, profondeur: u8) -> Option<String> {
        if !nom.to_ascii_lowercase().ends_with(".css") {
            return None;
        }
        let texte = self.texte(nom)?;
        let prete = self.css(&texte, dossier_de(nom), profondeur);
        Some(echapper(&prete, "</style", "<\\/style"))
    }

    /// Un texte CSS écrit dans le dossier `depuis`, ses images, ses polices et ses `@import` dedans.
    fn css(&mut self, texte: &str, depuis: &str, profondeur: u8) -> String {
        let octets = texte.as_bytes();
        let commence = |ici: usize, mot: &str| {
            octets
                .get(ici..ici + mot.len())
                .is_some_and(|la| la.eq_ignore_ascii_case(mot.as_bytes()))
        };
        let mut pret = String::new();
        let (mut recopie, mut ici) = (0, 0);
        while ici < octets.len() {
            let change = match octets[ici] {
                b'/' if commence(ici, "/*") => {
                    ici = texte[ici + 2..].find("*/").map_or(octets.len(), |fin| ici + fin + 4);
                    continue;
                }
                b'"' | b'\'' => {
                    ici = fin_du_texte(octets, ici);
                    continue;
                }
                b'@' if commence(ici, "@import") => adresse_css(texte, ici + 7).and_then(|(adresse, apres)| {
                    let fin = texte[apres..].find(';').map_or(octets.len(), |fin| apres + fin);
                    let quand = texte[apres..fin].trim();
                    if profondeur >= PROFONDEUR || quand.starts_with("layer") || quand.starts_with("supports") {
                        return None;
                    }
                    let contenu = self.feuille(&voisin_nomme(depuis, &adresse)?, profondeur + 1)?;
                    let mise = if quand.is_empty() {
                        contenu
                    } else {
                        format!("@media {quand}{{{contenu}}}")
                    };
                    Some(((fin + 1).min(octets.len()), mise))
                }),
                b'u' | b'U' if commence(ici, "url(") => adresse_css(texte, ici)
                    .and_then(|(adresse, fin)| Some((fin, format!("url(\"{}\")", self.donnees(depuis, &adresse)?)))),
                _ => None,
            };
            if let Some((fin, mise)) = change {
                pret.push_str(&texte[recopie..ici]);
                pret.push_str(&mise);
                (recopie, ici) = (fin, fin);
            } else {
                ici += 1;
            }
        }
        pret.push_str(&texte[recopie..]);
        pret
    }
}

/// La place après le texte entre guillemets qui commence à `ici`.
fn fin_du_texte(octets: &[u8], ici: usize) -> usize {
    let guillemet = octets[ici];
    let mut la = ici + 1;
    while let Some(octet) = octets.get(la) {
        la += 1;
        match octet {
            b'\\' => la += 1,
            autre if *autre == guillemet => break,
            _ => {}
        }
    }
    la.min(octets.len())
}

/// L'adresse qui commence à `ici` : `url(a.png)`, `url("a.png")` ou `"a.css"` ; et la place après elle.
fn adresse_css(texte: &str, ici: usize) -> Option<(String, usize)> {
    let reste = texte.get(ici..)?;
    let ici = ici + reste.len() - reste.trim_start().len();
    let reste = reste.trim_start();
    let dans = reste.get(..4).is_some_and(|debut| debut.eq_ignore_ascii_case("url("));
    let (ouvre, reste) = if dans {
        let suite = &reste[4..];
        (ici + 4 + suite.len() - suite.trim_start().len(), suite.trim_start())
    } else {
        (ici, reste)
    };
    if reste.starts_with(['"', '\'']) {
        let ferme = fin_du_texte(texte.as_bytes(), ouvre);
        let adresse = texte.get(ouvre + 1..ferme.checked_sub(1)?)?.to_owned();
        let fin = if dans {
            ferme + texte.get(ferme..)?.find(')')? + 1
        } else {
            ferme
        };
        return Some((adresse, fin));
    }
    let ferme = reste.find(')').filter(|_| dans)?;
    Some((reste[..ferme].trim().to_owned(), ouvre + ferme + 1))
}

/// `texte`, chaque `mot` (sans égard à la casse) écrit `autre`.
fn echapper(texte: &str, mot: &str, autre: &str) -> String {
    let bas = texte.to_ascii_lowercase();
    let mut pret = String::with_capacity(texte.len());
    let mut recopie = 0;
    for (ici, _) in bas.match_indices(mot) {
        pret.push_str(&texte[recopie..ici]);
        pret.push_str(autre);
        recopie = ici + mot.len();
    }
    pret.push_str(&texte[recopie..]);
    pret
}

#[cfg(test)]
mod essais {
    use std::collections::BTreeMap;

    use super::*;

    /// La page prête, avec ces voisins ; et ceux qu'elle a demandés.
    fn prete(html: &str, page: &str, voisins: &[(&str, &str)]) -> (String, Vec<String>) {
        let voisins: BTreeMap<&str, &str> = voisins.iter().copied().collect();
        let mut demandes = Vec::new();
        let mut retouches = integrer(html, page, &mut |nom| {
            demandes.push(nom.to_owned());
            voisins.get(nom).map(|contenu| contenu.as_bytes().to_vec())
        });
        retouches.sort_by_key(|retouche| retouche.place.start);
        let (mut pret, mut ici) = (String::new(), 0);
        for retouche in retouches {
            pret.push_str(&html[ici..retouche.place.start]);
            pret.push_str(&retouche.texte);
            ici = retouche.place.end;
        }
        (pret + &html[ici..], demandes)
    }

    #[test]
    fn la_feuille_les_scripts_et_les_images_voisins_sont_dans_la_page() {
        let (page, _) = prete(
            "<link rel=\"stylesheet\" media=print href=\"css/style.css?v=2\"><img src='photo%201.png' srcset=\"a.png 1x, b.png 2x\"><p style=\"background:url(a.png)\">x</p><script src=\"app.js\" id=s></script>",
            "accueil.html",
            &[
                (
                    "css/style.css",
                    "@import 'base.css';p{background:url(../a.png)}/* url(a.png) */",
                ),
                ("css/base.css", "b{}</style>"),
                ("photo 1.png", "P"),
                ("a.png", "A"),
                ("app.js", "dire('</script>')"),
            ],
        );
        assert_eq!(
            page,
            "<style  media=print >b{}<\\/style>p{background:url(\"data:image/png;base64,QQ==\")}/* url(a.png) */</style>\
             <img src=\"data:image/png;base64,UA==\" srcset=\"data:image/png;base64,QQ== 1x, b.png 2x\">\
             <p style=\"background:url(&quot;data:image/png;base64,QQ==&quot;)\">x</p>\
             <script  id=s>dire('<\\/script>')</script>"
        );
    }

    #[test]
    fn un_script_qui_attend_la_page_passe_apres_elle_dans_le_meme_ordre() {
        let (page, _) = prete(
            "<script defer src=un.js></script><script type=module src=deux.js></script><script src=trois.js async nomodule></script><p>x</p>",
            "a.html",
            &[("un.js", "1"), ("deux.js", "2"), ("trois.js", "3")],
        );
        assert_eq!(
            page,
            "<script type=module >2</script><p>x</p><script>1</script><script nomodule>3</script>"
        );
    }

    #[test]
    fn rien_de_ce_qui_sort_du_dossier_n_est_demande() {
        let (page, demandes) = prete(
            "<img src=../secret.png><img src=/etc/x.png><img src=\"C:\\x.png\"><img src=\"C:/x.png\"><img src=//site/x.png><img src=https://site/x.png><img src=\"data:image/png;base64,AA\"><img src=%2e%2e/x.png><img src=a/../../x.png><img src=.git/x.png><img src=a%5C..%5Cx.png><script src=.env></script><script src=notes.txt></script><link rel=stylesheet href=a.txt><img src=note.txt>",
            "accueil.html",
            &[],
        );
        assert_eq!(demandes, Vec::<String>::new());
        assert!(page.contains("../secret.png"));
        // D'un sous-dossier, remonter jusqu'à la maquette se peut, pas plus haut.
        assert_eq!(voisin_nomme("pages", "../style.css").as_deref(), Some("style.css"));
        assert_eq!(voisin_nomme("pages", "../../style.css"), None);
        assert_eq!(
            voisin_nomme("pages", "./img/a.png#x").as_deref(),
            Some("pages/img/a.png")
        );
        assert_eq!(voisin_nomme("", "#ancre"), None);
        assert_eq!(voisin_nomme("", "mailto:a@b.fr"), None);
    }

    #[test]
    fn des_feuilles_qui_s_appellent_en_rond_s_arretent_et_un_texte_casse_ne_casse_rien() {
        let (page, demandes) = prete(
            "<style>@import url(a.css) screen;</style>",
            "x.html",
            &[("a.css", "@import \"b.css\";i{}"), ("b.css", "@import \"a.css\";")],
        );
        assert!(page.starts_with("<style>@media screen{") && page.contains("i{}"));
        assert!(demandes.len() <= usize::from(PROFONDEUR) + 1, "{demandes:?}");
        for casse in [
            "url(",
            "url(\"",
            "url(a",
            "@import",
            "@import \"",
            "@import url(",
            "'\\",
            "/*",
            "é url(é)",
            "@import 'a.css",
        ] {
            prete(&format!("<style>{casse}</style>"), "x.html", &[("a.css", "é")]);
            prete(&format!("<style>{casse}"), "x.html", &[("a.css", "é")]);
        }
    }

    #[test]
    fn les_autres_pages_de_la_maquette() {
        let html = "<a href=contact.html#bas>x</a><a href='https://a.fr/b.html'>y</a><a href=\"pages/prix.htm?x\">z</a><a href=note.pdf>n</a><a href=../a.html>h</a>";
        assert_eq!(pages(html, "accueil.html"), ["contact.html", "pages/prix.htm"]);
        assert_eq!(
            pages(html, "pages/a.html"),
            ["pages/contact.html", "pages/pages/prix.htm", "a.html"]
        );
    }
}

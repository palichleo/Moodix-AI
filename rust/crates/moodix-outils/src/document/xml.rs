//! Une partie XML lue de suite, événement par événement. Les noms sont donnés sans leur préfixe ; une entité que le
//! document déclare lui-même n'est jamais remplacée ; la profondeur est bornée.

use std::borrow::Cow;
use std::io::BufReader;
use std::rc::Rc;

use quick_xml::XmlVersion;
use quick_xml::escape::resolve_predefined_entity;
use quick_xml::events::{BytesEnd, BytesStart, Event};
use quick_xml::reader::Reader;

use super::Refus;
use super::archive::{Bornes, MAX_MORCEAU, Partie};

const MAX_PROFONDEUR: usize = 256;
/// Une formule, une adresse, un texte de remplacement n'en approchent pas ; un identifiant plus long, recopié à chaque
/// paragraphe, coûterait des heures.
const MAX_ATTRIBUT: usize = 64 * 1024;

pub(super) struct Lecteur<'a> {
    /// Le nom de la partie, pour dire où elle est abîmée.
    partie: String,
    xml: Reader<BufReader<Partie<'a>>>,
    bornes: Rc<Bornes>,
    tampon: Vec<u8>,
    profondeur: usize,
}

pub(super) enum Evenement<'a> {
    /// Une balise s'ouvre ; une balise vide s'ouvre puis se ferme.
    Debut(Balise<'a>),
    Fin(Fin<'a>),
    Texte(Cow<'a, str>),
    /// Un commentaire, une déclaration : rien pour nous.
    Autre,
    /// La fin de la partie.
    Bout,
}

pub(super) struct Balise<'a>(BytesStart<'a>);

pub(super) struct Fin<'a> {
    balise: BytesEnd<'a>,
    /// Combien de balises restent ouvertes, celle-ci fermée.
    pub(super) reste: usize,
}

impl Balise<'_> {
    pub(super) fn nom(&self) -> &str {
        self.0.name().local_name().into_inner()
    }

    fn chercher(&self, nom: &str, prefixe_exige: bool) -> Option<String> {
        self.0
            .attributes()
            .with_checks(false)
            .flatten()
            .find(|attribut| {
                attribut.key.local_name().into_inner() == nom && (!prefixe_exige || attribut.key.prefix().is_some())
            })
            .map(|attribut| {
                let mut valeur = match attribut.normalized_value(XmlVersion::Implicit1_0) {
                    Ok(valeur) => valeur.into_owned(),
                    // Une entité inconnue : la valeur telle qu'elle est écrite.
                    Err(_) => attribut.value.into_owned(),
                };
                if valeur.len() > MAX_ATTRIBUT {
                    let coupure = (0..=MAX_ATTRIBUT).rfind(|place| valeur.is_char_boundary(*place));
                    valeur.truncate(coupure.unwrap_or_default());
                }
                valeur
            })
    }

    /// La valeur de l'attribut `nom`, quel que soit son préfixe.
    pub(super) fn attribut(&self, nom: &str) -> Option<String> {
        self.chercher(nom, false)
    }

    /// L'identifiant de relation (`r:id`), à ne pas confondre avec un `id` ordinaire.
    pub(super) fn relation(&self) -> Option<String> {
        self.chercher("id", true)
    }

    pub(super) fn nombre<T: std::str::FromStr>(&self, nom: &str) -> Option<T> {
        self.attribut(nom)?.trim().parse().ok()
    }

    /// Un interrupteur (`<w:vanish/>`, `<w:vanish w:val="0"/>`) : allumé sauf s'il dit le contraire.
    pub(super) fn allume(&self) -> bool {
        self.attribut("val").is_none_or(|valeur| vrai(&valeur))
    }
}

/// Refuse un texte fait de trop de morceaux, chacun permis.
pub(super) fn mesurer(texte: &str) -> Result<(), Refus> {
    if texte.len() as u64 > MAX_MORCEAU {
        return Err(Refus::TropGros("one of its elements exceeds 16 MB".into()));
    }
    Ok(())
}

/// Un booléen de XML.
pub(super) fn vrai(valeur: &str) -> bool {
    matches!(valeur, "1" | "true" | "on")
}

impl Fin<'_> {
    pub(super) fn nom(&self) -> &str {
        self.balise.name().local_name().into_inner()
    }
}

impl<'a> Lecteur<'a> {
    pub(super) fn new(nom: &str, partie: Partie<'a>, bornes: Rc<Bornes>) -> Self {
        let mut xml = Reader::from_reader(BufReader::new(partie));
        xml.config_mut().expand_empty_elements = true;
        Self {
            partie: nom.to_owned(),
            xml,
            bornes,
            tampon: Vec::new(),
            profondeur: 0,
        }
    }

    /// `octets` de plus restent en mémoire jusqu'à la fin de la lecture du document.
    pub(super) fn garder(&self, octets: usize) -> Result<(), Refus> {
        self.bornes.garder(octets)
    }

    /// Combien de balises sont ouvertes.
    pub(super) fn profondeur(&self) -> usize {
        self.profondeur
    }

    pub(super) fn suivant(&mut self) -> Result<Evenement<'_>, Refus> {
        self.tampon.clear();
        self.bornes.morceau();
        let place = self.xml.buffer_position();
        let evenement = match self.xml.read_event_into(&mut self.tampon) {
            Ok(evenement) => evenement,
            Err(erreur) => {
                return Err(self
                    .bornes
                    .refus(format!("{} near byte {place}: {erreur}", self.partie)));
            }
        };
        Ok(match evenement {
            Event::Start(balise) => {
                self.profondeur += 1;
                if self.profondeur > MAX_PROFONDEUR {
                    return Err(Refus::TropGros(format!(
                        "{} is nested deeper than {MAX_PROFONDEUR} levels",
                        self.partie
                    )));
                }
                Evenement::Debut(Balise(balise))
            }
            Event::End(balise) => {
                self.profondeur = self.profondeur.saturating_sub(1);
                Evenement::Fin(Fin {
                    balise,
                    reste: self.profondeur,
                })
            }
            Event::Text(texte) => Evenement::Texte(texte.into_inner()),
            Event::CData(texte) => Evenement::Texte(texte.into_inner()),
            Event::GeneralRef(reference) => Evenement::Texte(match reference.resolve_char_ref() {
                Ok(Some(caractere)) => Cow::Owned(caractere.to_string()),
                Ok(None) => match resolve_predefined_entity(&reference) {
                    Some(texte) => Cow::Borrowed(texte),
                    // Une entité déclarée par le document : montrée telle quelle, jamais remplacée.
                    None => Cow::Owned(format!("&{};", &*reference)),
                },
                Err(_) => Cow::Borrowed("\u{fffd}"),
            }),
            Event::Eof if self.profondeur > 0 => {
                return Err(Refus::Abime(format!("{} ends before its last tag", self.partie)));
            }
            Event::Eof => Evenement::Bout,
            // Vide, elle a déjà été ouverte puis fermée (`expand_empty_elements`).
            Event::Empty(_) | Event::Comment(_) | Event::Decl(_) | Event::PI(_) | Event::DocType(_) => Evenement::Autre,
        })
    }

    /// Passe tout ce que contient la balise qui vient de s'ouvrir, sa fin comprise.
    pub(super) fn passer(&mut self) -> Result<(), Refus> {
        self.enfants(|_, _| {})
    }

    /// Donne à `voir` chaque balise contenue dans celle qui vient de s'ouvrir, avec les noms de celles qui la séparent
    /// d'elle.
    pub(super) fn enfants(&mut self, mut voir: impl FnMut(&[String], &Balise<'_>)) -> Result<(), Refus> {
        let fond = self.profondeur;
        let mut noms: Vec<String> = Vec::new();
        loop {
            match self.suivant()? {
                Evenement::Debut(balise) => {
                    voir(&noms, &balise);
                    noms.push(balise.nom().to_owned());
                }
                Evenement::Fin(fin) if fin.reste < fond => return Ok(()),
                Evenement::Fin(_) => {
                    noms.pop();
                }
                Evenement::Bout => return Ok(()),
                Evenement::Texte(_) | Evenement::Autre => {}
            }
        }
    }

    /// Le texte contenu dans la balise qui vient de s'ouvrir, ses balises retirées.
    pub(super) fn texte(&mut self) -> Result<String, Refus> {
        let fond = self.profondeur;
        let mut contenu = String::new();
        loop {
            match self.suivant()? {
                Evenement::Texte(texte) => {
                    contenu.push_str(&texte);
                    mesurer(&contenu)?;
                }
                Evenement::Fin(fin) if fin.reste < fond => return Ok(contenu),
                Evenement::Bout => return Ok(contenu),
                Evenement::Debut(_) | Evenement::Fin(_) | Evenement::Autre => {}
            }
        }
    }
}

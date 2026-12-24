//! Lire une page du web (`webfetch`, le texte et les arguments d'OpenCode v2.4.5, licence MIT,
//! `packages/core/src/tool/plugin/webfetch.ts`) : le modèle donne une adresse, Moodix va chercher la page lui-même
//! (`moodix_net::toile`, jamais cet ordinateur ni le réseau de la maison), la rend en markdown, en texte ou telle
//! quelle, avec son adresse finale et son titre.
//!
//! L'accord est demandé avant la requête (genre `Web`, l'adresse en détail) ; une adresse refusée d'office l'est
//! avant même de vous demander quoi que ce soit. Ce qui revient est borné à la part de la fenêtre du modèle
//! (`Limites`) ; au-delà, son début et sa fin, et le texte entier gardé dans un fichier que le modèle peut relire.
//!
//! Une page HTML lue, l'icône de son site est cherchée une fois pour son bloc à l'écran (`icone`), gardée à côté des
//! sorties (`tmp/icones`).

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::future::BoxFuture;
use moodix_net::toile::{self, ErreurWeb, Reponse, Toile};
use serde::Deserialize;
use serde_json::{Value, json};
use url::Url;

use super::icone;
use super::page::{Format, Page, decoder, lire_html};
use crate::accord::{Contexte, Demande, Genre};
use crate::image::Images;
use crate::outil::{Echec, Outil, Rendu, Spec, lire_arguments, texte};
use crate::taille::Limites;
use crate::workspace::Lieu;

pub const NOM: &str = "webfetch";

/// Dit au modèle quand une page semble ne s'écrire qu'en JavaScript : sans elle, il prendrait une page vide pour la
/// réponse.
pub const JAVASCRIPT: &str = "This page seems to need JavaScript; its text could not be read.";

pub struct LirePage {
    spec: Spec,
    toile: Toile,
    limites: Limites,
    images: Option<Arc<dyn Images>>,
}

#[derive(Deserialize)]
struct Saisie {
    url: String,
    format: Option<String>,
    timeout: Option<f64>,
}

/// Le texte d'OpenCode, sans sa phrase « Use a more targeted tool when one is available. » : Moodix n'en a pas.
fn spec() -> Spec {
    Spec {
        nom: NOM.into(),
        description: "Fetch content from an HTTP or HTTPS URL and return it as text, markdown, or HTML. Markdown is \
                      the default.\n\nThis tool is read-only. Large \
                      text results may be replaced with a preview while the complete output is retained in managed \
                      storage."
            .into(),
        parametres: json!({
            "additionalProperties": false,
            "properties": {
                "format": {
                    "description": "The format to return the content in. Defaults to markdown.",
                    "enum": ["text", "markdown", "html"],
                    "type": "string",
                },
                "timeout": {
                    "description": "Optional timeout in seconds (maximum: 120)",
                    "type": "number",
                },
                "url": {"description": "The HTTP or HTTPS URL to fetch content from", "type": "string"},
            },
            "required": ["url"],
            "type": "object",
        }),
    }
}

/// Le type d'un contenu que le modèle lit comme du texte (OpenCode, `mime.ts`).
fn textuel(genre: &str) -> bool {
    genre.starts_with("text/")
        || genre.ends_with("+json")
        || genre.ends_with("+xml")
        || matches!(
            genre,
            "application/json" | "application/xml" | "application/javascript" | "application/x-javascript"
        )
}

fn html(genre: &str) -> bool {
    matches!(genre, "text/html" | "application/xhtml+xml")
}

impl LirePage {
    pub fn new(toile: Toile, limites: Limites, images: Option<Arc<dyn Images>>) -> Self {
        LirePage {
            spec: spec(),
            toile,
            limites,
            images,
        }
    }

    async fn lire(&self, saisie: Saisie, contexte: &Contexte<'_>) -> Result<Rendu, Echec> {
        let adresse = self
            .toile
            .verifier(&saisie.url)
            .map_err(|erreur| Echec(erreur.pour_le_modele()))?;
        contexte
            .obtenir(Demande::lecture(
                NOM,
                Genre::Web,
                adresse.to_string(),
                PathBuf::new(),
                Lieu::Dehors,
            ))
            .await?;
        let format = Format::depuis(saisie.format.as_deref());
        let delai = saisie
            .timeout
            .filter(|secondes| *secondes > 0.0)
            .map_or(toile::DELAI, |secondes| {
                Duration::from_secs_f64(secondes.min(toile::DELAI_MAX.as_secs_f64()))
            });
        let debut = Instant::now();
        let reponse = self
            .toile
            .charger(
                &toile::Demande {
                    adresse: adresse.as_str(),
                    accept: format.accept(),
                    delai,
                    max_octets: toile::MAX_OCTETS,
                },
                contexte.annulation,
            )
            .await
            .map_err(|erreur| Echec(erreur.pour_le_modele()))?;
        self.rendre(reponse, format, contexte, (delai, debut)).await
    }

    /// La page lue sur un fil à elle, sous le même délai et le même arrêt que son site : des blocs par centaines de milliers l'un
    /// dans l'autre l'occupent des minutes. Lâché, ce fil finit seul, ou avec Moodix.
    async fn lire_la_page(
        &self,
        html: String,
        adresse: &Url,
        format: Format,
        contexte: &Contexte<'_>,
        (delai, debut): (Duration, Instant),
    ) -> Result<Page, Echec> {
        let (rendre, rendue) = tokio::sync::oneshot::channel();
        let base = adresse.clone();
        std::thread::spawn(move || {
            let _ = rendre.send(lire_html(&html, &base, format));
        });
        let erreur = tokio::select! {
            biased;
            () = contexte.annulation.annulee() => ErreurWeb::Arrete,
            fini = tokio::time::timeout(delai.saturating_sub(debut.elapsed()), rendue) => match fini {
                Ok(Ok(page)) => return Ok(page),
                Ok(Err(_)) => ErreurWeb::Reseau("the page could not be read".into()),
                Err(_) => ErreurWeb::Delai(delai),
            }
        };
        Err(Echec(erreur.pour_le_modele()))
    }

    /// Le dossier des icônes : à côté de celui des sorties gardées ; rien sans lui.
    fn icones(&self) -> Option<PathBuf> {
        self.limites
            .dossier
            .as_deref()
            .and_then(Path::parent)
            .map(|dossier| dossier.join(icone::DOSSIER))
    }

    async fn rendre(
        &self,
        reponse: Reponse,
        format: Format,
        contexte: &Contexte<'_>,
        temps: (Duration, Instant),
    ) -> Result<Rendu, Echec> {
        let genre = reponse.type_contenu.as_str();
        if genre.starts_with("image/") && genre != "image/svg+xml" {
            return self.image(&reponse, contexte).await;
        }
        // Sans type dit : du texte s'il se lit comme du texte.
        let sans_type = genre.is_empty() && std::str::from_utf8(&reponse.corps).is_ok();
        if !(textuel(genre) || genre == "image/svg+xml" || sans_type) {
            return Err(Echec(format!("Unsupported fetched file content type: {genre}")));
        }
        let est_html = html(genre);
        let (texte, jeu_inconnu) = decoder(&reponse.corps, reponse.jeu.as_deref(), est_html);
        let mut lignes = vec![format!("URL: {}", reponse.adresse)];
        let corps = if est_html {
            let page = self
                .lire_la_page(texte, &reponse.adresse, format, contexte, temps)
                .await?;
            if let Some(icones) = self.icones() {
                icone::garder(
                    &self.toile,
                    &icones,
                    &reponse.adresse,
                    page.icone.as_ref(),
                    contexte.annulation,
                )
                .await;
            }
            if let Some(titre) = &page.titre {
                lignes.push(format!("Title: {titre}"));
            }
            if page.javascript_seul {
                format!("{}\n\n{JAVASCRIPT}", page.texte).trim().to_string()
            } else {
                page.texte
            }
        } else {
            texte
        };
        if let Some(jeu) = jeu_inconnu {
            lignes.push(format!("Charset: {jeu} (read as UTF-8)"));
        }
        let tete = lignes.join("\n");
        Ok(Rendu::Texte(self.limites.borner(&format!("{tete}\n\n{corps}"))))
    }

    /// Une image : montrée au modèle s'il voit les images (sa copie réduite, par le fichier gardé), sinon refusée.
    async fn image(&self, reponse: &Reponse, contexte: &Contexte<'_>) -> Result<Rendu, Echec> {
        let genre = &reponse.type_contenu;
        let (Some(images), Some(dossier)) = (&self.images, &self.limites.dossier) else {
            return Err(Echec(format!("Unsupported fetched image content type: {genre}")));
        };
        let marque = uuid_court();
        let fichier = dossier.join(format!("web_{marque}.img"));
        tokio::fs::create_dir_all(dossier)
            .await
            .and(tokio::fs::write(&fichier, &reponse.corps).await)
            .map_err(|erreur| Echec(format!("Unable to keep the fetched image: {erreur}")))?;
        let adresse = images
            .copie(&fichier, contexte.annulation)
            .await
            .map_err(|probleme| Echec(format!("Unable to read the fetched image: {}", probleme.texte())));
        let _ = tokio::fs::remove_file(&fichier).await;
        Ok(Rendu::Image {
            adresse: adresse?,
            texte: format!("Image fetched from {}", reponse.adresse),
        })
    }
}

fn uuid_court() -> String {
    let marque = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    format!("{marque:x}")
}

impl Outil for LirePage {
    fn spec(&self) -> &Spec {
        &self.spec
    }
    fn decrire(&self, arguments: &Value) -> String {
        texte(arguments, "url")
    }
    fn executer<'a>(&'a self, arguments: &'a Value, contexte: &'a Contexte<'a>) -> BoxFuture<'a, Result<Rendu, Echec>> {
        Box::pin(async move { self.lire(lire_arguments(arguments)?, contexte).await })
    }
}

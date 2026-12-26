//! Ce qui a été créé depuis le message précédent de l'utilisateur, montré au modèle avec son message suivant : une ligne
//! qui le dit et des copies réduites, à part de ses mots et sous des balises qui nomment qui parle. Rien n'est regardé
//! juste après une création.
//!
//! Le bloc n'est que dans la demande envoyée au modèle : ni la conversation gardée ni l'écran ne le portent, et le
//! message d'après ne le relit pas (la prise se relit toujours par `local_read_output`).
//!
//! Un modèle en ligne reçoit la même chose (décidé le 23/12), une fois que la page a dit que ces copies partent chez son
//! service (`VueDuModele::copies`). Avant, ou s'il ne voit pas les images, il n'en a que les mots (numéro, sorte, modèle,
//! taille).

use axolithe_core::Probleme;
use axolithe_store::{Base, instants, prises, tours};
use serde_json::{Map, Value, json};

use super::Conduite;
use crate::lectures;

/// Les prises qu'une planche montre au plus (`axolithe_media::planche`).
const PAR_PLANCHE: usize = 12;
/// Ce qui ouvre le bloc.
const OUVRE: &str = "<axolithe_interface>\n";

/// Ce que le modèle voit d'office pendant ce tour.
#[derive(Debug, Clone, PartialEq)]
pub struct Regard {
    /// Ce qui a été créé, prise par prise.
    faits: String,
    /// Ce que les images jointes montrent ; vide sans image.
    joint: String,
    images: Vec<String>,
}

/// Une sortie créée depuis le message précédent.
#[derive(Debug, Clone, PartialEq)]
struct Creee {
    creation: String,
    rang: usize,
    media: String,
    /// « PRISE 5, vidéo, LTX 2.5, 1280 × 720 ».
    dite: String,
    /// « PRISE 5 », sous son image dans une planche.
    nom: String,
}

/// Depuis quand ce qui a été créé est montré avec un nouveau message : le message précédent. Régénéré, ou écrit de
/// nouveau parce que le modèle ne l'avait jamais reçu, il montre ce qu'il montrait. Rien pour une conversation dont
/// aucun tour n'est gardé : elle montrerait tout ce qu'elle a jamais fait.
pub(super) async fn depuis(base: &Base, conversation: &str, regenere: bool) -> Result<Option<String>, Probleme> {
    let conversation = conversation.to_string();
    let precedent = base
        .faire(move |connexion| tours::dernier_message_de(connexion, &conversation))
        .await?;
    Ok(precedent.and_then(|ligne| {
        let texte = |cle: &str| ligne.json.get(cle).and_then(Value::as_str).map(str::to_string);
        let fin = |cle: &str| ligne.json.get("fin").and_then(|fin| fin.get(cle)) == Some(&Value::Bool(true));
        if regenere || fin("rendu") || fin("sansReponse") || fin("modeleAbsent") {
            texte("vuDepuis")
        } else {
            texte("messageLe").or(Some(ligne.cree_le.clone()))
        }
    }))
}

/// Les sorties des créations rangées après `depuis`, jusqu'à `jusqu_a`, la plus ancienne d'abord ; jamais une retirée.
fn creees(creations: &[Map<String, Value>], depuis: &str, jusqu_a: &str) -> Vec<Creee> {
    let (Some(borne), Some(fin)) = (instants::ms(depuis), instants::ms(jusqu_a)) else {
        return Vec::new();
    };
    let date = |creation: &Map<String, Value>| creation.get("createdAt").and_then(Value::as_str).and_then(instants::ms);
    let mut neuves: Vec<&Map<String, Value>> = creations
        .iter()
        .filter(|creation| date(creation).is_some_and(|date| date > borne && date <= fin))
        .collect();
    neuves.sort_by_key(|creation| date(creation));
    neuves.into_iter().flat_map(sorties).collect()
}

fn sorties(creation: &Map<String, Value>) -> Vec<Creee> {
    let texte = |cle: &str| creation.get(cle).and_then(Value::as_str).unwrap_or_default();
    let media = Some(texte("mediaType")).filter(|m| !m.is_empty()).unwrap_or("image");
    let genre = match media {
        "video" => "vidéo",
        "audio" => "son",
        "object" => "objet 3D",
        _ => "image",
    };
    let sorties = creation.get("outputs").and_then(Value::as_array);
    sorties
        .into_iter()
        .flatten()
        .enumerate()
        .filter(|(_, sortie)| sortie.get("removed") != Some(&Value::Bool(true)))
        .map(|(rang, sortie)| {
            let nom = match sortie.get("take").and_then(Value::as_u64) {
                Some(numero) => format!("PRISE {numero}"),
                None => "sans numéro".into(),
            };
            let mut dite = vec![nom.clone(), genre.into()];
            dite.extend(Some(texte("workflowName").to_string()).filter(|modele| !modele.is_empty()));
            let cote = |cle: &str| sortie.get(cle).and_then(Value::as_u64);
            if let (Some(largeur), Some(hauteur)) = (cote("width"), cote("height")) {
                dite.push(format!("{largeur} × {hauteur}"));
            }
            Creee {
                creation: texte("id").into(),
                rang,
                media: media.into(),
                dite: dite.join(", "),
                nom,
            }
        })
        .collect()
}

/// « 0,0 s, 3,0 s, 6,0 s ».
fn instants_dits(temps: &[Value]) -> String {
    let dits: Vec<String> = temps
        .iter()
        .filter_map(Value::as_f64)
        .map(|secondes| format!("{secondes:.1} s").replace('.', ","))
        .collect();
    dits.join(", ")
}

/// Ce que les images d'une seule prise montrent.
fn joint_d_une_prise(media: &str, images: usize, temps: &[Value]) -> String {
    match (media, images) {
        (_, 0) => String::new(),
        ("video", 1) => format!(
            "Une image de cette vidéo est jointe par l’interface ({}).",
            instants_dits(temps)
        ),
        ("video", nombre) => {
            let nombre = match nombre {
                2 => "Deux".to_string(),
                3 => "Trois".to_string(),
                autre => autre.to_string(),
            };
            format!(
                "{nombre} images de cette vidéo sont jointes par l’interface ({}).",
                instants_dits(temps)
            )
        }
        _ => "Une copie réduite est jointe par l’interface.".into(),
    }
}

impl Regard {
    /// Le bloc, tel que le modèle le lit : ce que c'est, sans rien lui demander.
    fn texte(&self, copies: bool) -> String {
        let joint = if copies && !self.joint.is_empty() {
            format!(" {}", self.joint)
        } else {
            String::new()
        };
        format!(
            "{OUVRE}Ajouté par l’interface, pas par l’utilisateur.\nCréé depuis son dernier message : {}.{joint}\n</axolithe_interface>",
            self.faits
        )
    }

    /// Le bloc posé dans la demande envoyée au modèle : un message à part, juste avant celui de l'utilisateur
    /// (`juge/banc/regard.mjs` : après ses mots, ou dans son message, le modèle agit moins bien) ; le modèle local le
    /// reçoit dans le résultat de la création (`dans_le_resultat`). Sans `copies` (il ne voit pas les images, ou
    /// l'utilisateur ne sait pas encore qu'elles partent), il n'en reçoit que le texte.
    pub fn poser(&self, demande: &mut Value, copies: bool) {
        let Some(messages) = demande.get_mut("messages").and_then(Value::as_array_mut) else {
            return;
        };
        let Some(rang) = messages
            .iter()
            .rposition(axolithe_agent::valeur::ecrit_par_l_utilisateur)
        else {
            return;
        };
        let mut parties = vec![json!({"type": "text", "text": self.texte(copies)})];
        if copies {
            parties.extend(
                self.images
                    .iter()
                    .map(|url| json!({"type": "image_url", "image_url": {"url": url}})),
            );
        }
        messages.insert(rang, json!({"role": "user", "internal": true, "content": parties}));
    }
}

/// Le même corps, le bloc rangé dans le résultat d'outil qui le précède, pour le modèle local : c'est là qu'il s'en sert
/// le mieux et qu'il commente le moins ce qu'on ne lui demande pas (`juge/banc/regard.mjs`). Rien s'il n'y a pas de bloc,
/// ou pas de résultat d'outil depuis le message d'avant de l'utilisateur : une prise venue du Studio, par exemple.
pub(crate) fn dans_le_resultat(corps: &Value) -> Option<Value> {
    let messages = corps.get("messages")?.as_array()?;
    let role = |rang: usize, attendu: &str| messages.get(rang).is_some_and(|m: &Value| m["role"] == attendu);
    // Le bloc est toujours suivi du message de l'utilisateur : ses propres mots, eux, sont suivis d'une réponse.
    let bloc = messages.iter().enumerate().rposition(|(rang, message)| {
        role(rang, "user")
            && role(rang + 1, "user")
            && message["content"][0]["text"]
                .as_str()
                .is_some_and(|texte| texte.starts_with(OUVRE))
    })?;
    let outil = (0..bloc)
        .rev()
        .take_while(|rang| !role(*rang, "user"))
        .find(|rang| role(*rang, "tool"))?;
    let dit = messages[outil]["content"].as_str()?;
    let mut parties = vec![json!({"type": "text", "text": dit})];
    parties.extend(messages[bloc]["content"].as_array()?.iter().cloned());
    let mut messages = messages.clone();
    messages[outil]["content"] = Value::Array(parties);
    messages.remove(bloc);
    let mut corps = corps.clone();
    corps["messages"] = Value::Array(messages);
    Some(corps)
}

impl Conduite {
    /// Un message écrit pendant la réponse vient d'arriver : il montre ce qui a été créé depuis celui d'avant.
    pub(super) async fn regarder_encore(&mut self) {
        if self.famille.is_some() {
            return;
        }
        let depuis = self.donnees().message_le.unwrap_or_else(|| self.cree_le.clone());
        let maintenant = instants::maintenant();
        self.regard = self.regarder(&depuis, &maintenant).await;
        self.changer(|d| {
            d.vu_depuis = Some(depuis);
            d.message_le = Some(maintenant);
        });
    }

    /// Ce qui a été créé dans cette conversation (le Studio compris) entre deux messages ; rien quand rien ne l'a été.
    pub(super) async fn regarder(&mut self, depuis: &str, jusqu_a: &str) -> Option<Regard> {
        let conversation = self.vivant.conversation.clone();
        let session = self.services.session.clone();
        let creations = self
            .services
            .base
            .faire(move |connexion| prises::liste(connexion, &session, &conversation, false, false))
            .await
            .inspect_err(|probleme| tracing::info!("créations depuis le message précédent non lues : {probleme}"))
            .ok()?;
        let creees = creees(&creations, depuis, jusqu_a);
        if creees.is_empty() {
            return None;
        }
        let dites: Vec<&str> = creees.iter().map(|creee| creee.dite.as_str()).collect();
        let mut regard = Regard {
            faits: dites.join(" ; "),
            joint: String::new(),
            images: Vec::new(),
        };
        let vues: Vec<&Creee> = creees
            .iter()
            .filter(|creee| ["image", "video"].contains(&creee.media.as_str()))
            .collect();
        if let [seule] = vues.as_slice() {
            if let Some(lue) = self.copie_de(seule).await {
                let temps = lue.metadonnees.get("frame_times").and_then(Value::as_array);
                regard.joint = joint_d_une_prise(
                    &seule.media,
                    lue.images.len(),
                    temps.map(Vec::as_slice).unwrap_or_default(),
                );
                regard.images = lue.images;
            }
            return Some(regard);
        }
        // Plus de prises qu'une planche n'en montre : les plus récentes ; les lignes les disent toutes.
        let montrees = &vues[vues.len().saturating_sub(PAR_PLANCHE)..];
        let mut cases = Vec::with_capacity(montrees.len());
        for creee in montrees {
            if let Some(lue) = self.copie_de(creee).await {
                cases.push((creee.nom.clone(), lue.images[0].clone()));
            }
        }
        if cases.is_empty() {
            return Some(regard);
        }
        let noms: Vec<String> = cases.iter().map(|(nom, _)| nom.clone()).collect();
        if let Some(planche) = self.services.creations.planche(cases).await {
            let toutes = noms.len() == creees.len();
            regard.joint = format!(
                "Une planche jointe par l’interface {} côte à côte, chacune sous son numéro{}.",
                if toutes {
                    "les montre".to_string()
                } else {
                    format!("montre {}", noms.join(", "))
                },
                if montrees.iter().any(|creee| creee.media == "video") {
                    " ; une vidéo par sa première image"
                } else {
                    ""
                }
            );
            regard.images = vec![planche];
        }
        Some(regard)
    }

    /// Les copies réduites d'une prise, refaites d'après son fichier si la session ne les a plus ; rien sans elles.
    async fn copie_de(&mut self, creee: &Creee) -> Option<lectures::Lue> {
        let arguments = json!({"run_id": creee.creation, "output_index": creee.rang});
        self.lire_avec_copie(self.vivant.conversation.clone(), arguments, false)
            .await
            .ok()
            .filter(|lue| !lue.images.is_empty())
    }
}

#[cfg(test)]
mod essais;

//! La règle des accords : ce qu'une demande d'un outil d'agent devient (accordée, ou posée à l'utilisateur),
//! d'après le niveau du fournisseur qui répond et ce qui est retenu pour le projet. Rien ici ne lit la base ni la page
//! (le disque dit seulement où un chemin mène vraiment), et rien de ce que le modèle écrit ou qu'un outil lit ne peut accorder quoi que ce soit.
//!
//! Les Autorisations (maquette validée par Léo le 21/12) : un niveau par fournisseur, c'est-à-dire par compte qui
//! reçoit la demande (`Fournisseur`), réglé dans Paramètres › Axolithe :
//! - « Toujours demander » : lire dans le Workspace est libre ; tout le reste se demande (lire ailleurs, écrire, même
//!   dans le Workspace, toute commande, même une qui ne fait que lire) ;
//! - « Dans le Workspace » : lire est libre partout, écrire dans le Workspace aussi, une commande qui ne fait que lire
//!   (`axolithe_outils::commande::ne_fait_que_lire`) aussi ; une autre commande et une écriture hors du Workspace se
//!   demandent ;
//! - « Tout autoriser » : rien ne se demande.
//!
//! Écrire là où un autre programme lance de lui-même ce qu'il trouve (`.git`, `.vscode`…, `Lieu::SeLance`) se demande à ces
//! deux premiers niveaux, dans le Workspace compris ; « Toujours » n'y vaut que pour ce fichier, et aucun dossier accordé ne
//! le couvre.
//!
//! Un serveur du réseau (`\\serveur\partage`) hors du Workspace se demande même pour lire, sauf si vous l'avez nommé : le
//! modèle écrit son adresse, et le joindre l'envoie déjà (`Lieu::Reseau`).
//!
//! Beaucoup de fichiers lus par un modèle en ligne (`ask_each_file`) partent chez lui : une seule question, qui dit combien, aux
//! deux premiers niveaux.
//!
//! Une page du web (`webfetch`) : jamais libre à « Toujours demander » ; à « Dans le Workspace », libre si son adresse
//! est déjà dans la conversation (écrite par l'utilisateur, trouvée sur le web ou dans un de ses fichiers, `vues`),
//! demandée sinon : la parade contre un modèle trompé qui glisserait un secret dans une adresse inventée. La question
//! montre le site, et « Toujours autoriser » retient le site pour le projet.
//!
//! Une recherche sur le web (`websearch`) : la requête part chez le service de recherche, pas chez un site choisi par
//! une page. Libre, sauf à « Toujours demander », où « Toujours autoriser » retient « chercher » pour le projet.
//!
//! Chercher dans vos autres conversations (`recall`) : ce qui est trouvé part chez le modèle. Libre pour un modèle de cet
//! ordinateur ou de la maison, à tous les niveaux (`reste_ici`) ; avec un service en ligne, demandé à « Toujours demander », où
//! « Toujours autoriser » le retient pour le projet.
//!
//! Par défaut : « Dans le Workspace » pour vos LLM locaux et un serveur de la maison ou de cet ordinateur, « Toujours
//! demander » pour un service sur Internet. « Toujours autoriser » retient pour le projet, quel que soit le
//! fournisseur, ce que la demande dit (une commande exacte, lire ou écrire dans le dossier de ce fichier hors du
//! Workspace, écrire dans le Workspace) ; jamais un disque entier ni tout le dossier personnel : là, chaque demande se
//! repose ; sans Workspace, l'accord de lire ou d'écrire se demande une seule fois par projet (« Autoriser » est
//! retenu).

use std::path::Path;

use serde_json::{Value, json};

use axolithe_core::Code;
use axolithe_core::textes::texte;
use axolithe_outils::deplacer::Deplacements;
use axolithe_outils::ecrit::Ecrit;
use axolithe_outils::{Demande, Genre, Lieu, workspace};
use axolithe_store::accords::Retenu;

/// Ce qu'Axolithe fait sans demander, pour un fournisseur.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Niveau {
    ToujoursDemander,
    Workspace,
    ToutAutoriser,
}

impl Niveau {
    /// Le mot gardé et lu par la page : `toujours-demander`, `workspace`, `tout-autoriser`.
    pub fn mot(self) -> &'static str {
        match self {
            Niveau::ToujoursDemander => "toujours-demander",
            Niveau::Workspace => "workspace",
            Niveau::ToutAutoriser => "tout-autoriser",
        }
    }

    pub fn depuis(mot: &str) -> Option<Niveau> {
        [Niveau::ToujoursDemander, Niveau::Workspace, Niveau::ToutAutoriser]
            .into_iter()
            .find(|niveau| niveau.mot() == mot)
    }

    /// Le niveau de `fournisseur` dans le réglage `agent` (`niveaux`) ; jamais réglé, ou illisible : son défaut.
    pub fn lu(reglage: Option<&Value>, fournisseur: &Fournisseur) -> Niveau {
        reglage
            .and_then(|reglage| reglage.get("niveaux"))
            .and_then(|niveaux| niveaux.get(&fournisseur.cle))
            .and_then(Value::as_str)
            .and_then(Niveau::depuis)
            .unwrap_or(fournisseur.defaut())
    }
}

/// Le compte par lequel la demande au modèle part : vos LLM locaux (`local`), un fournisseur de la liste (`chatgpt`,
/// `claude`, `openrouter`, même quand il sert le modèle d'un autre), ou un service à son adresse (`service:hôte`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fournisseur {
    pub cle: String,
    /// Sur cet ordinateur ou le réseau de la maison : rien de ce qui lui est envoyé ne part sur Internet.
    pub proche: bool,
}

impl Fournisseur {
    /// La clé de vos LLM locaux.
    pub const LOCAL: &'static str = "local";

    pub fn local() -> Self {
        Fournisseur {
            cle: Self::LOCAL.into(),
            proche: true,
        }
    }

    /// Où part ce qui lui est envoyé : sa clé ; vide quand rien ne quitte la maison.
    pub fn dehors(&self) -> &str {
        if self.proche { "" } else { &self.cle }
    }

    /// Son niveau tant que l'utilisateur ne l'a pas réglé.
    pub fn defaut(&self) -> Niveau {
        if self.proche {
            Niveau::Workspace
        } else {
            Niveau::ToujoursDemander
        }
    }
}

/// Pourquoi la demande vous est posée, dit à côté de son titre.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Raison {
    /// Hors du Workspace.
    Dehors,
    /// Le projet n'a pas de Workspace : tout l'ordinateur.
    SansWorkspace,
    /// Une commande qui ne fait pas que lire : elle peut modifier des fichiers.
    Commande,
    /// Libre au niveau « Dans le Workspace », demandée parce que le fournisseur est à « Toujours demander ».
    Niveau,
    /// Une page dont l'adresse n'est pas dans la conversation, un serveur du réseau : le modèle l'a écrite lui-même.
    Adresse,
    /// Un autre programme peut lancer de lui-même ce qui est écrit là (`.git`, `.vscode`…).
    SeLance,
    /// Ces fichiers partent chez le service en ligne qui répond.
    Envoi,
    /// Des passages d'autres conversations partent chez lui.
    Conversations,
}

impl Raison {
    fn mot(self) -> &'static str {
        match self {
            Raison::Dehors => "dehors",
            Raison::SansWorkspace => "sans-workspace",
            Raison::Commande => "commande",
            Raison::Niveau => "niveau",
            Raison::Adresse => "adresse",
            Raison::SeLance => "se-lance",
            Raison::Envoi => "envoi",
            Raison::Conversations => "conversations",
        }
    }
}

/// Ce que l'utilisateur voit dans la zone de demande.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Question {
    pub genre: Genre,
    pub lieu: Lieu,
    /// La commande exacte, le fichier lu ou écrit (son chemin tel que le modèle l'a écrit), ou le site d'une page.
    pub detail: String,
    /// L'adresse entière d'une page, montrée dans sa bulle ; rien pour un autre genre.
    pub adresse: Option<String>,
    pub raison: Raison,
    /// Ce que « Toujours autoriser… » retiendrait ; rien : pas de « toujours ».
    pub toujours: Option<Retenu>,
    /// Ce que « Autoriser » retient à lui seul (la demande unique sans Workspace).
    pub retenu_par_autoriser: Option<Retenu>,
    /// Une commande qui peut effacer des fichiers.
    pub supprime: bool,
    /// Une commande lancée pour durer : elle continuera après la réponse.
    pub continue_: bool,
    /// Ce qu’une écriture mettra dans le fichier.
    pub ecrit: Option<Box<Ecrit>>,
    /// D'une liste de déplacements, ce qu'elle dit d'elle-même.
    pub deplacements: Option<Box<Deplacements>>,
}

impl Question {
    /// Ce que la page lit dans l'attente du tour (`kind: "accord"`), sous l'identifiant `id`. `toujours` : le genre
    /// de ce que « Toujours autoriser » retiendrait (`commande`, `lecture-dossier`…), ou rien ; `dossier` : celui auquel
    /// il se limiterait, ou le seul fichier (raison `se-lance`) ; `supprime` : la commande peut effacer des fichiers, absent
    /// sinon ; `continue` : elle continuera après la réponse, absent sinon ; `rangement` : une liste de déplacements, combien ne
    /// bougeront pas, et le dossier où tout se passe.
    pub fn json(&self, id: &str, outil: &str) -> Value {
        let mut json = json!({
            "kind": "accord",
            "id": id,
            "outil": outil,
            "genre": match self.genre {
                Genre::Lecture => "lecture",
                Genre::Commande => "commande",
                Genre::Ecriture => "ecriture",
                Genre::Web => "web",
                Genre::Recherche => "recherche",
                Genre::Envoi { .. } => "envoi",
                Genre::Conversations { .. } => "conversations",
            },
            "lieu": match self.lieu {
                Lieu::Dedans => "dedans",
                Lieu::Dehors | Lieu::Reseau | Lieu::SeLance => "dehors",
                Lieu::SansWorkspace => "partout",
            },
            "raison": self.raison.mot(),
            "detail": self.detail,
            "toujours": self.toujours.as_ref().map(Retenu::genre),
            "unique": self.retenu_par_autoriser.is_some(),
        });
        if let (Some(adresse), Some(objet)) = (&self.adresse, json.as_object_mut()) {
            objet.insert("adresse".into(), json!(adresse));
        }
        if let (Some(Retenu::LectureDossier(dossier) | Retenu::EcritureDossier(dossier)), Some(objet)) =
            (&self.toujours, json.as_object_mut())
        {
            objet.insert("dossier".into(), json!(dossier));
        }
        if let Genre::Envoi { fichiers } = self.genre {
            json["fichiers"] = json!(fichiers);
        }
        if let Genre::Conversations { ouvre } = self.genre {
            json["ouvre"] = json!(ouvre);
            json["titre"] = json!(texte(Code::AccordConversationsTitre, &[]));
            json["pourquoi"] = json!(texte(Code::AccordConversationsPourquoi, &[]));
            json["toujoursDit"] = json!(texte(Code::AccordConversationsToujours, &[]));
        }
        if self.supprime {
            json["supprime"] = json!(true);
        }
        if self.continue_ {
            json["continue"] = json!(true);
        }
        if let Some(Ecrit { texte, reste }) = self.ecrit.as_deref() {
            json["ecrit"] = json!({ "texte": texte, "reste": reste });
        }
        if let Some(liste) = self.deplacements.as_deref() {
            json["rangement"] = json!({
                "total": liste.total,
                "dossiers": liste.dossiers,
                "pris": liste.pris,
                "absents": liste.absents,
                "refuses": liste.refuses,
                "dossier": liste.dossier,
            });
        }
        json
    }
}

/// Ce que devient une demande.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    Accorde,
    Demander(Question),
}

/// La question à poser, sauf si `retenu` l'est déjà pour le projet ; `unique` : « Autoriser » le retient.
fn demander(demande: &Demande, raison: Raison, retenu: Retenu, unique: bool, retenus: &[Retenu]) -> Decision {
    if retenus.contains(&retenu) {
        return Decision::Accorde;
    }
    Decision::Demander(Question {
        genre: demande.genre,
        lieu: demande.lieu,
        detail: demande.detail.clone(),
        adresse: None,
        raison,
        toujours: (!unique).then(|| retenu.clone()),
        retenu_par_autoriser: unique.then_some(retenu),
        supprime: demande.supprime,
        continue_: demande.continue_,
        ecrit: demande.ecrit.clone(),
        deplacements: None,
    })
}

/// Lire ou écrire hors du Workspace : accordé partout par une version d'avant (`partout`), ou dans un dossier qui
/// contient ce fichier ; sinon la question, dont « Toujours » se limite au dossier du fichier.
fn dehors(demande: &Demande, partout: &Retenu, limite: fn(String) -> Retenu, retenus: &[Retenu]) -> Decision {
    let accorde = retenus.iter().any(|retenu| {
        (retenu == partout && demande.lieu != Lieu::Reseau)
            || matches!(retenu, Retenu::LectureDossier(dossier) | Retenu::EcritureDossier(dossier)
                if *retenu == limite(dossier.clone()) && workspace::est_dans(&demande.chemin, Path::new(dossier)))
    });
    if accorde {
        return Decision::Accorde;
    }
    let dossier = workspace::maison().and_then(|maison| workspace::dossier_a_autoriser(&demande.chemin, &maison));
    Decision::Demander(Question {
        genre: demande.genre,
        lieu: demande.lieu,
        detail: demande.detail.clone(),
        adresse: None,
        raison: match (demande.lieu, demande.genre) {
            (Lieu::Reseau, Genre::Lecture) => Raison::Adresse,
            (_, _) => Raison::Dehors,
        },
        toujours: dossier.map(|dossier| limite(dossier.to_string_lossy().into_owned())),
        retenu_par_autoriser: None,
        supprime: demande.supprime,
        continue_: demande.continue_,
        ecrit: demande.ecrit.clone(),
        deplacements: None,
    })
}

/// Le site d'une page : son hôte, sans `www.` ; l'adresse telle quelle si elle n'en a pas.
pub fn site(adresse: &str) -> String {
    axolithe_outils::web::site(adresse)
}

/// La demande de lire une page : son site retenu, sinon la question qui montre le site.
fn page(demande: &Demande, raison: Raison, retenus: &[Retenu]) -> Decision {
    let site = site(&demande.detail);
    let retenu = Retenu::Site(site.clone());
    match demander(demande, raison, retenu, false, retenus) {
        Decision::Demander(question) => Decision::Demander(Question {
            detail: site,
            adresse: Some(demande.detail.clone()),
            ..question
        }),
        Decision::Accorde => Decision::Accorde,
    }
}

/// Ce que la demande veut lire ne quitte pas la maison : rien à demander, quel que soit le niveau.
pub fn reste_ici(fournisseur: &Fournisseur, demande: &Demande) -> bool {
    fournisseur.proche && matches!(demande.genre, Genre::Conversations { .. })
}

/// La règle, et pour une page ou un serveur du réseau : `vue`, son adresse est déjà dans la conversation (`vues`).
pub fn decider_vu(niveau: Niveau, demande: &Demande, retenus: &[Retenu], vue: bool) -> Decision {
    if niveau == Niveau::ToutAutoriser {
        return Decision::Accorde;
    }
    match &demande.deplacements {
        None => decider_un(niveau, demande, retenus, vue),
        Some(liste) => decider_une_liste(niveau, demande, liste, retenus),
    }
}

/// Une liste de déplacements : chacun de ses endroits doit être permis. Une seule question, celle du plus exigeant qui ne l'est
/// pas ; « Toujours » n'y est que si ce qu'il retient suffirait pour tous.
fn decider_une_liste(niveau: Niveau, demande: &Demande, liste: &Deplacements, retenus: &[Retenu]) -> Decision {
    let mut un = Demande {
        ecrit: None,
        deplacements: None,
        ..demande.clone()
    };
    let mut questions: Vec<Question> = Vec::new();
    for (chemin, lieu) in &liste.endroits {
        un.lieu = *lieu;
        // Un endroit est un dossier, qui n'existe peut-être pas encore : la règle est celle d'un fichier qu'on y écrirait. Ce
        // qui se lance tout seul est nommé lui-même.
        un.chemin = match lieu {
            Lieu::SeLance => chemin.clone(),
            Lieu::Dedans | Lieu::Dehors | Lieu::SansWorkspace | Lieu::Reseau => chemin.join("fichier.txt"),
        };
        if let Decision::Demander(question) = decider_un(niveau, &un, retenus, false) {
            questions.push(question);
        }
    }
    let Some(premiere) = questions.first().cloned() else {
        return Decision::Accorde;
    };
    let suffit_une_fois = questions
        .iter()
        .all(|autre| autre.retenu_par_autoriser == premiere.retenu_par_autoriser);
    Decision::Demander(Question {
        ecrit: demande.ecrit.clone(),
        deplacements: demande.deplacements.clone(),
        toujours: un_seul_pour_tous(&questions),
        retenu_par_autoriser: premiere.retenu_par_autoriser.clone().filter(|_| suffit_une_fois),
        ..premiere
    })
}

/// Ce qu'il suffirait de retenir pour que plus aucune de ces questions ne se pose : le dossier qui contient tous les autres.
/// Jamais quand l'un des endroits se lance tout seul, ni quand l'un d'eux est trop grand pour être retenu.
fn un_seul_pour_tous(questions: &[Question]) -> Option<Retenu> {
    if questions.iter().any(|question| question.lieu == Lieu::SeLance) {
        return None;
    }
    let tous: Vec<&Retenu> = questions
        .iter()
        .map(|question| question.toujours.as_ref())
        .collect::<Option<_>>()?;
    let contient = |un: &Retenu, autre: &Retenu| match (un, autre) {
        (Retenu::EcritureDossier(un), Retenu::EcritureDossier(autre)) => Path::new(autre).starts_with(un),
        (un, autre) => un == autre,
    };
    let suffit = |un: &&&Retenu| tous.iter().all(|autre| contient(un, autre));
    tous.iter().find(suffit).map(|retenu| (*retenu).clone())
}

fn decider_un(niveau: Niveau, demande: &Demande, retenus: &[Retenu], vue: bool) -> Decision {
    let toujours_demander = niveau == Niveau::ToujoursDemander;
    match (demande.genre, demande.lieu) {
        (Genre::Web, _) if toujours_demander => page(demande, Raison::Niveau, retenus),
        (Genre::Web, _) if vue => Decision::Accorde,
        (Genre::Web, _) => page(demande, Raison::Adresse, retenus),
        (Genre::Recherche, _) if toujours_demander => {
            demander(demande, Raison::Niveau, Retenu::Recherche, false, retenus)
        }
        (Genre::Recherche, _) => Decision::Accorde,
        (Genre::Conversations { .. }, _) if toujours_demander => {
            demander(demande, Raison::Conversations, Retenu::Conversations, false, retenus)
        }
        (Genre::Conversations { .. }, _) => Decision::Accorde,
        // Des centaines de fichiers d'un coup : demandé chaque fois, même dans le Workspace, et jamais retenu.
        (Genre::Envoi { .. }, _) => Decision::Demander(Question {
            genre: demande.genre,
            lieu: demande.lieu,
            detail: demande.detail.clone(),
            adresse: None,
            raison: Raison::Envoi,
            toujours: None,
            retenu_par_autoriser: None,
            supprime: false,
            continue_: false,
            ecrit: None,
            deplacements: None,
        }),
        // Le Workspace choisi est autorisé à la lecture : rien ne s'y demande, à aucun niveau.
        (Genre::Lecture, Lieu::Dedans) => Decision::Accorde,
        (Genre::Lecture, Lieu::Dehors | Lieu::SansWorkspace) if !toujours_demander => Decision::Accorde,
        (Genre::Lecture, Lieu::Reseau) if vue && !toujours_demander => Decision::Accorde,
        (Genre::Lecture, Lieu::Dehors | Lieu::Reseau | Lieu::SeLance) => {
            dehors(demande, &Retenu::LectureDehors, Retenu::LectureDossier, retenus)
        }
        (Genre::Lecture, Lieu::SansWorkspace) => {
            demander(demande, Raison::SansWorkspace, Retenu::LecturePartout, true, retenus)
        }
        (Genre::Commande, _) if demande.lecture_seule && !toujours_demander => Decision::Accorde,
        (Genre::Commande, _) => {
            let raison = if demande.lecture_seule {
                Raison::Niveau
            } else {
                Raison::Commande
            };
            demander(
                demande,
                raison,
                Retenu::Commande(demande.detail.clone()),
                false,
                retenus,
            )
        }
        (Genre::Ecriture, Lieu::SeLance) => {
            let fichier = workspace::fichier_a_autoriser(&demande.chemin);
            let retenu = Retenu::EcritureDossier(fichier.to_string_lossy().into_owned());
            demander(demande, Raison::SeLance, retenu, false, retenus)
        }
        (Genre::Ecriture, Lieu::Dedans) if !toujours_demander => Decision::Accorde,
        (Genre::Ecriture, Lieu::Dedans) => demander(demande, Raison::Niveau, Retenu::EcritureDedans, false, retenus),
        (Genre::Ecriture, Lieu::Dehors | Lieu::Reseau) => {
            dehors(demande, &Retenu::EcritureDehors, Retenu::EcritureDossier, retenus)
        }
        (Genre::Ecriture, Lieu::SansWorkspace) => {
            demander(demande, Raison::SansWorkspace, Retenu::EcriturePartout, true, retenus)
        }
    }
}

/// La réponse de l'utilisateur dans la zone de demande.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Choix {
    Autoriser,
    Refuser,
    ToujoursAutoriser,
    /// Le Workspace ou le niveau vient de changer : la demande est jugée de nouveau.
    Revoir,
}

impl Choix {
    /// Tel que la page le dit : `allow`, `deny`, `always`, `revoir`.
    pub fn depuis(mot: &str) -> Option<Choix> {
        match mot {
            "allow" => Some(Choix::Autoriser),
            "deny" => Some(Choix::Refuser),
            "always" => Some(Choix::ToujoursAutoriser),
            "revoir" => Some(Choix::Revoir),
            _ => None,
        }
    }
}

/// Ce que la réponse `choix` à `question` donne : accordé ou non, et ce qui est retenu pour le projet. « Toujours »
/// sur une question qui n'en a pas vaut « Autoriser ». « Revoir » n'accorde rien : la conduite juge de nouveau.
pub fn repondre(question: &Question, choix: Choix) -> (bool, Option<Retenu>) {
    match choix {
        Choix::Refuser | Choix::Revoir => (false, None),
        Choix::Autoriser => (true, question.retenu_par_autoriser.clone()),
        Choix::ToujoursAutoriser => (
            true,
            question
                .toujours
                .clone()
                .or_else(|| question.retenu_par_autoriser.clone()),
        ),
    }
}

#[cfg(test)]
mod essais;

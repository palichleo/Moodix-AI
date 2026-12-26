//! Les essais de la recherche : le banc de la mesure refait sans modèle, les mots difficiles, et l'index qui suit la base.

mod banc;
mod hasard;
mod index;
mod mots;
mod vitesse;

use serde_json::{Value, json};

use crate::Base;

struct Lieu {
    base: Base,
    _dossier: tempfile::TempDir,
}

impl Lieu {
    fn new() -> Lieu {
        let dossier = tempfile::tempdir().unwrap();
        Lieu {
            base: Base::ouvrir(&dossier.path().join("axolithe.sqlite")).unwrap(),
            _dossier: dossier,
        }
    }

    fn ecrire(&self, id: &str, messages: &[Value]) {
        let mut connexion = self.base.tenir();
        let transaction = connexion.transaction().unwrap();
        ecrire_dans(&transaction, id, "2026-10-12T10:00:00.000Z", messages);
        transaction.commit().unwrap();
    }

    /// Les passages trouvés pour ce que l'on tape : leur conversation et leur numéro.
    fn trouver(&self, saisie: &str) -> Vec<(String, i64)> {
        let trouves = super::passages::chercher(&self.base.tenir(), &super::mots::mots(saisie), "", 30).unwrap();
        trouves
            .into_iter()
            .map(|passage| (passage.fiche.id, passage.numero))
            .collect()
    }
}

fn ecrire_dans(connexion: &rusqlite::Connection, id: &str, le: &str, messages: &[Value]) {
    let derive = crate::conversations::deriver("", false, messages);
    connexion
        .execute(
            "INSERT INTO conversations (id, projet, titre, titre_montre, cree_le, modifie_le, revision, consignes, premier,
                apercu, nombre_messages)
             VALUES (?1, 'inbox', '', '', ?2, ?2, 1, '', ?3, ?4, 0)
             ON CONFLICT (id) DO UPDATE SET revision = revision + 1",
            rusqlite::params![id, le, derive.premier, derive.apercu],
        )
        .unwrap();
    crate::conversations::ecrire_messages(connexion, id, messages).unwrap();
}

fn lui(texte: &str) -> Value {
    json!({"role": "user", "content": texte})
}

fn axolithe(texte: &str) -> Value {
    json!({"role": "assistant", "content": texte})
}

/// Les fausses conversations et les demandes de la mesure du 25/12.
fn corpus() -> Value {
    serde_json::from_str(include_str!("../../essais/corpus.json")).unwrap()
}

/// Les messages d'une conversation du corpus.
fn messages(conversation: &Value) -> Vec<Value> {
    let messages = conversation["messages"].as_array().unwrap();
    messages
        .iter()
        .map(|m| json!({"role": m["role"], "content": m["texte"]}))
        .collect()
}

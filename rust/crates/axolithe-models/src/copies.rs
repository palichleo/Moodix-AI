//! Les copies de modèles des versions d'avant (`model-cache`). Pour lire certains fichiers, Axolithe en faisait une copie
//! entière à l'en-tête corrigé ; il les ouvre maintenant tels quels, et n'ouvre plus aucune copie. Il ne les efface
//! jamais de lui-même : il dit la place qu'elles prennent, et l'utilisateur choisit.

use std::fs;
use std::path::Path;

use axolithe_core::{Code, Probleme};
use serde::Serialize;
use serde_json::Value;

/// Une copie, pour la page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Copie {
    /// Son fichier dans `model-cache`.
    pub name: String,
    pub bytes: u64,
    /// Le modèle dont elle a été faite ; vide quand personne ne le sait plus.
    pub source: String,
    /// Ce modèle est toujours là, à la même taille : la copie n'apporte rien de plus.
    pub source_present: bool,
}

/// `qwen35-compatible-<20 chiffres hexadécimaux>.gguf`, et son début resté d'une copie interrompue (`.….tmp`).
fn est_une_copie(nom: &str) -> bool {
    let Some(reste) = nom.strip_prefix("qwen35-compatible-") else {
        return false;
    };
    let hexadecimal = |texte: &str| texte.bytes().all(|o| matches!(o, b'0'..=b'9' | b'a'..=b'f'));
    let Some((cle, fin)) = reste.split_once(".gguf") else {
        return false;
    };
    let interrompue = fin
        .strip_prefix('.')
        .and_then(|fin| fin.strip_suffix(".tmp"))
        .is_some_and(|marque| !marque.is_empty() && hexadecimal(marque));
    cle.len() == 20 && hexadecimal(cle) && (fin.is_empty() || interrompue)
}

/// Les copies gardées dans `dossier`, la plus grosse d'abord.
pub fn lister(dossier: &Path) -> Vec<Copie> {
    let index: Value = fs::read_to_string(dossier.join("index.json"))
        .ok()
        .and_then(|texte| serde_json::from_str(&texte).ok())
        .unwrap_or_default();
    let mut copies: Vec<Copie> = fs::read_dir(dossier)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entree| entree.file_type().is_ok_and(|genre| genre.is_file()))
        .filter_map(|entree| {
            let name = entree.file_name().to_string_lossy().into_owned();
            let bytes = entree.metadata().ok().filter(|_| est_une_copie(&name))?.len();
            let source = index["copies"][&name].as_str().unwrap_or_default().to_string();
            Some(Copie {
                source_present: fs::metadata(&source).is_ok_and(|infos| infos.is_file() && infos.len() == bytes),
                name,
                bytes,
                source,
            })
        })
        .collect();
    copies.sort_by(|une, autre| autre.bytes.cmp(&une.bytes).then_with(|| une.name.cmp(&autre.name)));
    copies
}

/// Efface de `dossier` les copies de ces noms, choisies par l'utilisateur : la place rendue, en octets. Un nom qui
/// n'est pas celui d'une copie est refusé, et rien n'est effacé.
pub fn effacer(dossier: &Path, noms: &[String]) -> Result<u64, Probleme> {
    let copies = lister(dossier);
    let choisies = noms
        .iter()
        .map(|nom| copies.iter().find(|copie| copie.name == *nom))
        .collect::<Option<Vec<_>>>()
        .ok_or_else(|| Probleme::new(Code::CopieDeModeleInconnue))?;
    let mut rendus = 0;
    for copie in choisies {
        fs::remove_file(dossier.join(&copie.name)).map_err(|erreur| {
            Probleme::new(Code::CopieDeModeleOuverte)
                .avec("nom", &copie.name)
                .avec("cause", erreur)
        })?;
        rendus += copie.bytes;
    }
    Ok(rendus)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_copies_se_disent_avec_leur_modele_et_ne_partent_que_nommees() {
        let banc = tempfile::tempdir().unwrap();
        let cache = banc.path().join("model-cache");
        assert_eq!(lister(&cache), Vec::new());
        fs::create_dir(&cache).unwrap();
        let modele = banc.path().join("modele.gguf");
        fs::write(&modele, [0; 300]).unwrap();
        let nom = |lettre: &str| format!("qwen35-compatible-{}.gguf", lettre.repeat(20));
        let interrompue = format!("{}.0a1b.tmp", nom("c"));
        for (fichier, taille) in [
            (nom("a"), 300),
            (nom("b"), 200),
            (interrompue.clone(), 100),
            ("à moi.gguf".into(), 900),
            ("qwen35-compatible-court.gguf".into(), 900),
        ] {
            fs::write(cache.join(fichier), vec![0; taille]).unwrap();
        }
        let index = serde_json::json!({ "copies": { nom("a"): modele, nom("b"): "D:/parti.gguf" } });
        fs::write(cache.join("index.json"), index.to_string()).unwrap();
        let copies = lister(&cache);
        let vues: Vec<_> = copies
            .iter()
            .map(|c| (c.name.clone(), c.bytes, c.source_present))
            .collect();
        assert_eq!(
            vues,
            [(nom("a"), 300, true), (nom("b"), 200, false), (interrompue, 100, false)]
        );
        for refuse in ["à moi.gguf", "../modele.gguf", "index.json"] {
            let refus = effacer(&cache, &[nom("a"), refuse.into()]).unwrap_err();
            assert_eq!(refus.code, Code::CopieDeModeleInconnue, "{refuse}");
        }
        assert_eq!(lister(&cache).len(), 3, "un refus n'efface rien");
        assert_eq!(effacer(&cache, &[nom("a")]).unwrap(), 300);
        assert_eq!(lister(&cache).len(), 2);
        assert!(modele.exists() && cache.join("à moi.gguf").exists());
    }
}

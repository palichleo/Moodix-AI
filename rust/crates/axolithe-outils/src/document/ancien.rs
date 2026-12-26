//! Les documents d'avant 2007 (`.doc`, `.xls`, `.ppt`) et ceux qu'un mot de passe protège : une autre sorte de fichier,
//! qu'Axolithe ne lit pas. Le modèle apprend ce que c'est et quoi demander, au lieu de « fichier binaire ».

use std::fs::File;
use std::io::Read as _;
use std::path::Path;

use super::Refus;

/// Ce qu'on lit du fichier pour y trouver les noms de ce qu'il contient.
const MAX_LU: u64 = 32 * 1024 * 1024;

pub(super) const PROTEGE: &str =
    "it is protected by a password. Ask the user to save a copy without the password, then read that copy.";

/// Le début de ces fichiers, comme d'autres (un message Outlook, un installeur) qui ne sont pas des documents.
pub(super) fn est_un_conteneur(debut: &[u8]) -> bool {
    debut.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])
}

/// Pourquoi ce fichier ne se lit pas ; rien quand ce n'est pas un document.
pub(super) fn refus(chemin: &Path) -> Option<Refus> {
    let mut octets = Vec::new();
    File::open(chemin).ok()?.take(MAX_LU).read_to_end(&mut octets).ok()?;
    // Les noms y sont écrits en UTF-16, chacun au début d'une entrée de 128 octets.
    let contient = |nom: &str| {
        let nom: Vec<u8> = nom.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect();
        octets
            .as_chunks::<128>()
            .0
            .iter()
            .any(|entree| entree.starts_with(&nom))
    };
    if contient("EncryptedPackage") {
        return Some(Refus::Protege(PROTEGE.into()));
    }
    let (nom, ancien, nouveau) = if contient("WordDocument") {
        ("Word", ".doc", ".docx")
    } else if contient("Workbook") || contient("Book") {
        ("Excel", ".xls", ".xlsx")
    } else if contient("PowerPoint Document") {
        ("PowerPoint", ".ppt", ".pptx")
    } else {
        return None;
    };
    let dit = format!(
        "it is in the old {ancien} format of {nom}. Ask the user to save it as {nouveau}, then read that file."
    );
    Some(Refus::Ancien(dit, nouveau.into()))
}

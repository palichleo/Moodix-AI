//! Les disques de cet ordinateur où un programme peut s'installer : fixes, jamais une clé USB ni un partage du réseau.

use std::path::PathBuf;

/// La racine de chaque disque fixe (`C:\`, `D:\`…), dans l'ordre des lettres. Vide ailleurs que sous Windows : un
/// système à une seule arborescence n'a pas de disque à choisir.
pub fn fixes() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        windows::fixes()
    }
    #[cfg(not(windows))]
    Vec::new()
}

#[cfg(windows)]
mod windows {
    use std::path::PathBuf;

    use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives};

    /// Le numéro que Windows donne à un disque fixe (`DRIVE_FIXED`).
    const FIXE: u32 = 3;

    #[allow(
        unsafe_code,
        reason = "deux questions au système, sans mémoire partagée : les disques présents, et leur genre"
    )]
    pub fn fixes() -> Vec<PathBuf> {
        // SAFETY : sans argument ; rend un bit par lettre.
        let presents = unsafe { GetLogicalDrives() };
        ('A'..='Z')
            .enumerate()
            .filter(|(rang, _)| presents & (1 << rang) != 0)
            .map(|(_, lettre)| format!("{lettre}:\\"))
            .filter(|racine| {
                let large: Vec<u16> = racine.encode_utf16().chain([0]).collect();
                // SAFETY : un texte fini par zéro, vivant le temps de l'appel.
                (unsafe { GetDriveTypeW(large.as_ptr()) }) == FIXE
            })
            .map(PathBuf::from)
            .collect()
    }
}

#[cfg(all(test, windows))]
mod essais {
    #[test]
    fn le_disque_du_systeme_est_un_disque_fixe() {
        let systeme = std::env::var("SystemDrive").unwrap().to_uppercase();
        assert!(
            super::fixes()
                .iter()
                .any(|d| d.to_string_lossy().to_uppercase().starts_with(&systeme))
        );
    }
}

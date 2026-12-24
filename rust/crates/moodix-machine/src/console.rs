//! La page de code où un programme de Windows écrit dans sa console quand il n'écrit pas en UTF-8 : 850 en France, 437 aux
//! États-Unis. Ailleurs, tout est en UTF-8.

/// UTF-8, pour Windows.
pub const UTF_8: u32 = 65001;

/// Celle des consoles de cet ordinateur.
pub fn page() -> u32 {
    #[cfg(windows)]
    {
        // SAFETY: aucun argument ; un nombre rendu.
        unsafe { windows_sys::Win32::Globalization::GetOEMCP() }
    }
    #[cfg(not(windows))]
    UTF_8
}

/// `octets` lus dans la page `page` ; rien quand elle ne se lit pas ici.
pub fn lire(octets: &[u8], page: u32) -> Option<String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Globalization::MultiByteToWideChar;
        let taille = i32::try_from(octets.len()).ok().filter(|taille| *taille > 0)?;
        // Un octet donne au plus un signe de 16 bits.
        let mut signes = vec![0u16; octets.len()];
        // SAFETY: les deux tampons vivent pendant l'appel et sont donnés avec leur taille exacte, que le système ne
        // dépasse pas.
        let ecrits = unsafe { MultiByteToWideChar(page, 0, octets.as_ptr(), taille, signes.as_mut_ptr(), taille) };
        let ecrits = usize::try_from(ecrits).ok().filter(|ecrits| *ecrits > 0)?;
        Some(String::from_utf16_lossy(&signes[..ecrits]))
    }
    #[cfg(not(windows))]
    {
        let _ = (octets, page);
        None
    }
}

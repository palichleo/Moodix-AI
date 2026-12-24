//! Les signes qu'un tableur de cet ordinateur attend dans un tableau en texte (`.csv`) : Excel sépare les cases par le
//! « séparateur de liste » de Windows, un point-virgule en France, et lit la décimale de ses réglages régionaux.

/// Le séparateur des cases et la décimale, tels que cet ordinateur les règle ; ailleurs que sous Windows, la virgule et le
/// point.
pub fn signes() -> (char, char) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Globalization::{LOCALE_SDECIMAL, LOCALE_SLIST};
        (
            regle(LOCALE_SLIST).unwrap_or(','),
            regle(LOCALE_SDECIMAL).unwrap_or('.'),
        )
    }
    #[cfg(not(windows))]
    (',', '.')
}

/// Un signe des réglages régionaux de l'utilisateur ; rien quand il en a mis plusieurs, ou un qui ne peut pas servir.
#[cfg(windows)]
fn regle(lequel: u32) -> Option<char> {
    let mut signes = [0u16; 8];
    // SAFETY: un nom nul désigne l'utilisateur de cet ordinateur ; le tampon vit pendant l'appel et est donné avec sa taille,
    // que le système ne dépasse pas.
    let ecrits =
        unsafe { windows_sys::Win32::Globalization::GetLocaleInfoEx(std::ptr::null(), lequel, signes.as_mut_ptr(), 8) };
    // Le zéro de fin compte.
    let ecrits = usize::try_from(ecrits).ok()?.checked_sub(1)?;
    utile(&String::from_utf16_lossy(&signes[..ecrits]))
}

#[cfg_attr(not(windows), allow(dead_code))]
fn utile(regle: &str) -> Option<char> {
    let mut signes = regle.chars();
    let signe = signes.next().filter(|_| signes.next().is_none())?;
    let genant = signe.is_alphanumeric() || signe == '"' || signe == '-' || (signe.is_control() && signe != '\t');
    (!genant).then_some(signe)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn un_reglage_qui_casserait_le_tableau_ne_sert_pas() {
        assert_eq!(
            (utile(";"), utile(","), utile("\t")),
            (Some(';'), Some(','), Some('\t'))
        );
        for genant in ["", "; ", "a", "1", "\"", "\n"] {
            assert_eq!(utile(genant), None, "{genant:?}");
        }
    }

    /// Ce que Windows garde pour l'utilisateur, lu d'une autre façon.
    #[cfg(windows)]
    #[test]
    fn ce_sont_les_signes_regles_sur_cet_ordinateur() {
        let garde = |nom: &str| {
            let cle = r"HKCU\Control Panel\International";
            let lu = std::process::Command::new("reg")
                .args(["query", cle, "/v", nom])
                .output()
                .unwrap();
            let lu = String::from_utf8_lossy(&lu.stdout).into_owned();
            utile(lu.split("REG_SZ").nth(1)?.trim())
        };
        let (separateur, decimale) = signes();
        assert_eq!(garde("sList").unwrap_or(','), separateur);
        assert_eq!(garde("sDecimal").unwrap_or('.'), decimale);
    }
}

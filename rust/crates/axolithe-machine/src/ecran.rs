//! Ce qu'une fenêtre montre vraiment, lu du système (Windows) : une page peut tourner sans que son image arrive à
//! l'écran (la carte graphique saturée par un jeu), et elle n'en sait rien.

/// Une zone de l'intérieur d'une fenêtre, en pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Zone {
    pub x: i32,
    pub y: i32,
    pub largeur: i32,
    pub hauteur: i32,
}

/// Un pixel sur `PAS`, dans chaque sens ; à `ECART` près sur chaque couleur ; moins de `SEUIL` pixels autres : rien
/// n'est dessiné (une page d'Axolithe en a des milliers, son grain et son texte).
const PAS: usize = 3;
const ECART: u8 = 3;
const SEUIL: usize = 20;

/// L'image (`pixels` : bleu, vert, rouge, rien, ligne par ligne) est-elle d'un seul ton, celui de `fond` ?
pub fn d_un_seul_ton(pixels: &[u8], largeur: usize, fond: [u8; 3]) -> bool {
    if largeur == 0 || pixels.is_empty() {
        return false;
    }
    let [rouge, vert, bleu] = fond;
    let autres = pixels
        .chunks_exact(largeur * 4)
        .step_by(PAS)
        .flat_map(|ligne| ligne.as_chunks::<4>().0.iter().step_by(PAS))
        .filter(|pixel| {
            pixel
                .iter()
                .zip([bleu, vert, rouge])
                .any(|(vu, voulu)| vu.abs_diff(voulu) > ECART)
        })
        .take(SEUIL)
        .count();
    autres < SEUIL
}

/// Cette zone de la fenêtre ne montre-t-elle que `fond` (rouge, vert, bleu) ? Ce que le système compose, même sous
/// une autre fenêtre. `None` : impossible à savoir.
#[cfg(windows)]
pub fn zone_vide(fenetre: isize, zone: Zone, fond: [u8; 3]) -> Option<bool> {
    let largeur = usize::try_from(zone.largeur).ok()?;
    windows::pixels(fenetre, zone).map(|pixels| d_un_seul_ton(&pixels, largeur, fond))
}

/// Une place à l'écran : gauche, haut, droite, bas, en pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rectangle {
    pub gauche: i32,
    pub haut: i32,
    pub droite: i32,
    pub bas: i32,
}

impl std::fmt::Display for Rectangle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{}×{} à ({}, {})",
            self.droite - self.gauche,
            self.bas - self.haut,
            self.gauche,
            self.haut
        )
    }
}

/// Une surface qui n'est pas sur sa vue : la place de la vue, celle de la surface.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ecart {
    pub vue: Rectangle,
    pub surface: Rectangle,
}

impl std::fmt::Display for Ecart {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "vue {}, surface {}", self.vue, self.surface)
    }
}

/// Les surfaces où WebView2 dessine, sous cette fenêtre, qui ne sont pas exactement sur leur vue. Au démarrage, il
/// arrive que l'une reste à un pixel, ou posée ailleurs : la page tourne, se dessine, et ne se voit pas, ou se voit
/// décalée. Pendant que la fenêtre change de taille, un instant aussi.
#[cfg(windows)]
pub fn surfaces_de_travers(fenetre: isize) -> Vec<Ecart> {
    windows::surfaces(fenetre, false)
}

/// Ces surfaces reposées sur leur vue. Celle restée à un pixel demande aussi que sa vue change de taille.
#[cfg(windows)]
pub fn reposer_les_surfaces(fenetre: isize) {
    windows::surfaces(fenetre, true);
}

/// Ce qu'une fenêtre peut occuper sur l'écran qui tient ce point : l'écran sans la barre des tâches, en pixels. Un point
/// hors de tout écran prend le plus proche. `None` : impossible à savoir.
#[cfg(windows)]
pub fn zone_de_travail(x: i32, y: i32) -> Option<Rectangle> {
    windows::zone_de_travail(x, y)
}

/// Un message du système, sans aucune fenêtre d'Axolithe : ce qui empêche justement d'en ouvrir une se dit ainsi.
#[cfg(windows)]
pub fn annoncer(titre: &str, texte: &str) {
    windows::annoncer(titre, texte);
}

/// La fenêtre (de ce programme) composée par le système mais jamais montrée : les essais la conduisent à sa vraie place
/// sans que l'utilisateur la voie. Faux si le système refuse.
#[cfg(windows)]
pub fn voiler(fenetre: isize) -> bool {
    windows::voiler(fenetre)
}

#[cfg(windows)]
mod windows {
    use std::mem;
    use std::ptr;

    use windows_sys::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
    use windows_sys::Win32::Graphics::Dwm::{DWMWA_CLOAK, DwmSetWindowAttribute};
    use windows_sys::Win32::Graphics::Gdi::{
        BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, CreateDIBSection, DIB_RGB_COLORS, DeleteDC,
        DeleteObject, GdiFlush, GetMonitorInfoW, HBITMAP, HDC, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromPoint,
        SelectObject,
    };
    use windows_sys::Win32::Storage::Xps::PrintWindow;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, GetClassNameW, GetParent, GetWindowRect, MB_ICONINFORMATION, MB_OK, MB_SETFOREGROUND,
        MessageBoxW, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOZORDER, SetWindowPos,
    };
    use windows_sys::core::BOOL;

    use super::{Ecart, Rectangle, Zone};

    /// L'intérieur seul (1), ce que le compositeur montre vraiment, vues du navigateur comprises (2).
    const INTERIEUR_COMPOSE: u32 = 1 | 2;

    struct Toile(HDC);
    impl Drop for Toile {
        fn drop(&mut self) {
            // SAFETY : faite par CreateCompatibleDC, à nous seuls, lâchée une fois.
            unsafe { DeleteDC(self.0) };
        }
    }
    struct Image(HBITMAP);
    impl Drop for Image {
        fn drop(&mut self) {
            // SAFETY : faite par CreateDIBSection, à nous seuls ; la toile qui la tenait est lâchée avant elle.
            unsafe { DeleteObject(self.0) };
        }
    }

    /// Le nom que Chromium donne à la fenêtre où sa carte graphique dessine.
    const SURFACE: &str = "Intermediate D3D Window";

    /// Ce que `regarder` reçoit et rend.
    struct Regard {
        reposer: bool,
        de_travers: Vec<Ecart>,
    }

    /// Les surfaces qui ne sont pas à la place de leur vue, et où elles sont ; reposées si on le demande.
    pub fn surfaces(fenetre: isize, reposer: bool) -> Vec<Ecart> {
        let mut regard = Regard {
            reposer,
            de_travers: Vec::new(),
        };
        // SAFETY : `regarder` n'est appelée que pendant cet appel, avec l'adresse de `regard`, vivant jusque-là.
        unsafe { EnumChildWindows(fenetre as _, Some(regarder), ptr::from_mut(&mut regard) as LPARAM) };
        regard.de_travers
    }

    /// Une fenêtre enfant ; rend toujours 1 (la suivante).
    unsafe extern "system" fn regarder(enfant: HWND, regard: LPARAM) -> BOOL {
        let mut nom = [0_u16; 64];
        // SAFETY : `nom` a 64 unités, dites à l'appel.
        let lues = unsafe { GetClassNameW(enfant, nom.as_mut_ptr(), 64) };
        let lues = usize::try_from(lues).unwrap_or_default();
        if !nom
            .get(..lues)
            .unwrap_or_default()
            .iter()
            .copied()
            .eq(SURFACE.encode_utf16())
        {
            return 1;
        }
        let place = |fenetre: HWND| {
            let mut place = RECT::default();
            // SAFETY : `place` reçoit quatre nombres ; une fenêtre partie rend 0.
            (unsafe { GetWindowRect(fenetre, &mut place) } != 0).then_some(Rectangle {
                gauche: place.left,
                haut: place.top,
                droite: place.right,
                bas: place.bottom,
            })
        };
        // SAFETY : `enfant` vient du système, qui rend nul sans parent.
        let vue = unsafe { GetParent(enfant) };
        if let (Some(surface), Some(vue)) = (place(enfant), place(vue))
            && surface != vue
        {
            // SAFETY : l'adresse du `Regard` de `surfaces`, en attente de cet appel, et à lui seul.
            let regard = unsafe { &mut *(regard as *mut Regard) };
            regard.de_travers.push(Ecart { vue, surface });
            if regard.reposer {
                let Rectangle {
                    gauche,
                    haut,
                    droite,
                    bas,
                } = vue;
                // SAFETY : une demande au système, sans attendre le processus de la carte (ASYNC).
                unsafe {
                    SetWindowPos(
                        enfant,
                        ptr::null_mut(),
                        0,
                        0,
                        droite - gauche,
                        bas - haut,
                        SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
                    )
                };
            }
        }
        1
    }

    pub fn zone_de_travail(x: i32, y: i32) -> Option<Rectangle> {
        // SAFETY : une structure de nombres, dont zéro est une valeur permise.
        let mut ecran: MONITORINFO = unsafe { mem::zeroed() };
        ecran.cbSize = u32::try_from(mem::size_of::<MONITORINFO>()).ok()?;
        // SAFETY : le point est donné par valeur ; `ecran` dit sa taille et vit le temps de l'appel.
        let lu = unsafe { GetMonitorInfoW(MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST), &mut ecran) };
        (lu != 0).then_some(Rectangle {
            gauche: ecran.rcWork.left,
            haut: ecran.rcWork.top,
            droite: ecran.rcWork.right,
            bas: ecran.rcWork.bottom,
        })
    }

    pub fn annoncer(titre: &str, texte: &str) {
        let large = |mot: &str| mot.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let (titre, texte) = (large(titre), large(texte));
        // SAFETY : deux textes finis par zéro, vivants le temps de l'appel.
        unsafe {
            MessageBoxW(
                ptr::null_mut(),
                texte.as_ptr(),
                titre.as_ptr(),
                MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND,
            )
        };
    }

    pub fn voiler(fenetre: isize) -> bool {
        let oui = 1_i32;
        // SAFETY : l'attribut est un BOOL de 4 octets, lu le temps de l'appel.
        let rendu = unsafe { DwmSetWindowAttribute(fenetre as _, DWMWA_CLOAK as u32, ptr::from_ref(&oui).cast(), 4) };
        rendu == 0
    }

    /// Les pixels de la zone (bleu, vert, rouge, rien), de haut en bas.
    pub fn pixels(fenetre: isize, zone: Zone) -> Option<Vec<u8>> {
        let (large, haute) = (zone.x.checked_add(zone.largeur)?, zone.y.checked_add(zone.hauteur)?);
        if zone.x < 0 || zone.y < 0 || zone.largeur <= 0 || zone.hauteur <= 0 || large > 16_384 || haute > 16_384 {
            return None;
        }
        // SAFETY : une structure de nombres, dont zéro est une valeur permise.
        let mut forme: BITMAPINFO = unsafe { mem::zeroed() };
        forme.bmiHeader.biSize = u32::try_from(mem::size_of::<BITMAPINFOHEADER>()).ok()?;
        forme.bmiHeader.biWidth = large;
        // Négative : la première ligne est celle du haut.
        forme.bmiHeader.biHeight = -haute;
        forme.bmiHeader.biPlanes = 1;
        forme.bmiHeader.biBitCount = 32;
        forme.bmiHeader.biCompression = BI_RGB;
        let mut octets = ptr::null_mut();
        // SAFETY : `forme` décrit une image de 32 bits, `octets` reçoit son adresse ; un échec rend nul.
        let image =
            unsafe { CreateDIBSection(ptr::null_mut(), &forme, DIB_RGB_COLORS, &mut octets, ptr::null_mut(), 0) };
        if image.is_null() || octets.is_null() {
            return None;
        }
        let image = Image(image);
        // SAFETY : une toile en mémoire, compatible avec l'écran ; un échec rend nul.
        let toile = unsafe { CreateCompatibleDC(ptr::null_mut()) };
        if toile.is_null() {
            return None;
        }
        let toile = Toile(toile);
        // SAFETY : la toile et l'image sont à nous et vivantes ; une fenêtre partie entre-temps rend 0.
        let dessinee = unsafe {
            SelectObject(toile.0, image.0);
            let dessinee = PrintWindow(fenetre as _, toile.0, INTERIEUR_COMPOSE);
            GdiFlush();
            dessinee
        };
        if dessinee == 0 {
            return None;
        }
        let ligne = usize::try_from(large).ok()? * 4;
        let taille = ligne * usize::try_from(haute).ok()?;
        // SAFETY : CreateDIBSection a réservé `large` × `haute` pixels de 4 octets à cette adresse, tenus par `image`.
        let tout = unsafe { std::slice::from_raw_parts(octets.cast::<u8>(), taille) };
        let (debut, fin) = (usize::try_from(zone.x).ok()? * 4, ligne);
        let lus = tout
            .chunks_exact(ligne)
            .skip(usize::try_from(zone.y).ok()?)
            .flat_map(|rangee| rangee.get(debut..fin).unwrap_or_default().iter().copied())
            .collect();
        drop(toile);
        Some(lus)
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    const FOND: [u8; 3] = [11, 12, 10];

    fn unie(largeur: usize, hauteur: usize) -> Vec<u8> {
        [10, 12, 11, 0].repeat(largeur * hauteur)
    }

    #[test]
    fn une_page_unie_dans_la_couleur_de_la_salle_est_vide() {
        assert!(d_un_seul_ton(&unie(300, 200), 300, FOND));
        // Noire (une vidéo en plein écran entre deux plans) : ce n'est pas la couleur de la salle.
        assert!(!d_un_seul_ton(&vec![0; 300 * 200 * 4], 300, FOND));
        assert!(!d_un_seul_ton(&[], 0, FOND));
    }

    #[test]
    fn un_ecart_se_dit_en_tailles_et_places() {
        let ecart = Ecart {
            vue: Rectangle {
                gauche: 8,
                haut: 40,
                droite: 1496,
                bas: 876,
            },
            surface: Rectangle {
                gauche: 8,
                haut: 40,
                droite: 9,
                bas: 41,
            },
        };
        assert_eq!(ecart.to_string(), "vue 1488×836 à (8, 40), surface 1×1 à (8, 40)");
    }

    #[test]
    fn une_page_dessinee_ne_l_est_pas() {
        let mut image = unie(300, 200);
        for pixel in image.as_chunks_mut::<4>().0.iter_mut().skip(300 * 90).take(300 * 12) {
            *pixel = [222, 232, 238, 0];
        }
        assert!(!d_un_seul_ton(&image, 300, FOND));
    }
}

//! Un programme qui en lance un autre à sa place, et vit et meurt avec lui (axolithe-setup, `bin/relais.rs`).

use std::io;
use std::process::Command;

/// Lance `commande`, mêmes entrée et sorties, et rend son code de sortie. Ce programme-ci arrêté, même de force, elle
/// s'arrête ; ce qu'elle a détaché reste.
#[cfg(windows)]
pub fn relayer(commande: Command) -> io::Result<u8> {
    let code = super::windows::relayer(commande)?;
    // Un code au-delà d'un octet (un plantage de Windows) reste un échec.
    Ok(u8::try_from(code).unwrap_or(u8::MAX))
}

/// `commande` prend la place de ce programme-ci : le même processus, les mêmes signaux.
#[cfg(unix)]
pub fn relayer(mut commande: Command) -> io::Result<u8> {
    use std::os::unix::process::CommandExt;
    Err(commande.exec())
}

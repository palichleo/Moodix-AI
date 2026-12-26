//! Le relais : posé dans chaque version sous l'ancien nom du programme (`rust/outils/fabriquer.mjs`), pour les lanceurs
//! d'avant (`axolithe_core::ancien_nom`), qui ne connaissent que celui-là : jusqu'à la 0.7.349, ce sont eux qui lancent la
//! version neuve. Il lance le vrai programme, à côté de lui, avec les mêmes arguments et les mêmes sorties, rend son code,
//! et vit et meurt avec lui : arrêté de force, il l'arrête aussi.

#![cfg_attr(windows, windows_subsystem = "windows")]

use std::process::{Command, ExitCode};

use axolithe_machine::processus::relayer;

fn main() -> ExitCode {
    let Ok(relais) = std::env::current_exe() else {
        return ExitCode::FAILURE;
    };
    let programme = relais.with_file_name(axolithe_setup::disposition::nom_programme());
    if programme == relais {
        return ExitCode::FAILURE;
    }
    let mut commande = Command::new(&programme);
    commande.args(std::env::args_os().skip(1));
    match relayer(commande) {
        Ok(code) => ExitCode::from(code),
        Err(erreur) => {
            eprintln!("{} : {erreur}", programme.display());
            ExitCode::FAILURE
        }
    }
}

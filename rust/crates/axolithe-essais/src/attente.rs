//! Attendre un état, jamais une durée : un essai qui dort « assez longtemps » échoue sur une machine chargée. Celle qui
//! fabrique Axolithe a quatre cœurs.

use std::fmt::Display;
use std::time::{Duration, Instant};

/// Le plus long qu'un essai attend : un garde-fou contre un essai figé, jamais une mesure.
pub const AU_PLUS: Duration = Duration::from_secs(90);

/// Le temps entre deux regards.
const REGARD: Duration = Duration::from_millis(5);

/// Regarde jusqu'à ce que `lire` rende ce que l'essai attend (`attendu` le dit) ; sinon, ce qu'il a vu à la place.
pub async fn attendre_que<T, V: Display>(attendu: &str, lire: impl AsyncFnMut() -> Result<T, V>) -> T {
    attendre_au_plus(AU_PLUS, attendu, lire).await
}

/// La même attente pour ce qui est long par nature (un film encodé à la plus basse priorité).
pub async fn attendre_au_plus<T, V: Display>(
    limite: Duration,
    attendu: &str,
    mut lire: impl AsyncFnMut() -> Result<T, V>,
) -> T {
    let debut = Instant::now();
    loop {
        match lire().await {
            Ok(vu) => return vu,
            Err(vu) => encore(debut, limite, attendu, &vu),
        }
        tokio::time::sleep(REGARD).await;
    }
}

/// La même attente quand le regard est immédiat : l'essai entier peut alors partir dans une tâche.
pub async fn attendre_vu<T, V: Display>(attendu: &str, mut lire: impl FnMut() -> Result<T, V>) -> T {
    let debut = Instant::now();
    loop {
        match lire() {
            Ok(vu) => return vu,
            Err(vu) => encore(debut, AU_PLUS, attendu, &vu),
        }
        tokio::time::sleep(REGARD).await;
    }
}

/// La même attente dans un essai sans exécuteur.
pub fn attendre_ici<T, V: Display>(attendu: &str, mut lire: impl FnMut() -> Result<T, V>) -> T {
    let debut = Instant::now();
    loop {
        match lire() {
            Ok(vu) => return vu,
            Err(vu) => encore(debut, AU_PLUS, attendu, &vu),
        }
        std::thread::sleep(REGARD);
    }
}

fn encore(debut: Instant, limite: Duration, attendu: &str, vu: &impl Display) {
    assert!(
        debut.elapsed() < limite,
        "attendu en vain pendant {} secondes : {attendu} ; vu : {vu}",
        limite.as_secs()
    );
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn ce_qui_finit_par_venir_est_rendu() {
        let mut regards = 0;
        let vu = attendre_ici("trois regards", || {
            regards += 1;
            if regards == 3 { Ok("venu") } else { Err(regards) }
        });
        assert_eq!((vu, regards), ("venu", 3));
    }
}

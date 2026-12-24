use moodix_models::besoin::{Mesure, Mesures};
use moodix_models::moe::TypeContexte;
use moodix_models::placement::{GIO, MIO, Memoire, Savoir};
use moodix_models::profils::{self, Dense, Lancement};

use super::super::invites::Invitee;
use super::*;

#[test]
fn chaque_place_de_plus_ajoute_sa_part() {
    for (contexte, places, attendu) in [
        (131_072, 1, 131_072),
        (131_072, 4, 131_072 + 3 * 16_384),
        (32_768, 4, 32_768 + 3 * 8_192),
        (100_000, 2, 112_500),
        // Un grand contexte est à lui seul la réserve de tous.
        (196_608, 4, 196_608),
        (524_288, 4, 524_288),
    ] {
        assert_eq!(total(contexte, places), attendu, "{contexte} à {places}");
    }
}

#[test]
fn un_moteur_sans_reserve_commune_ou_sans_pause_ne_sait_pas() {
    let vrai = "-kvu,  --kv-unified, -no-kvu, --no-kv-unified\n\
                --kv-unified-per-slot N                 context limit per parallel slot\n\
                --kv-unified-preempt, --no-kv-unified-preempt\n";
    assert!(sait(&Aide::lire(vrai)));
    for sans in ["--kv-unified-per-slot", "--kv-unified-preempt"] {
        assert!(!sait(&Aide::lire(&vrai.replace(sans, "--autre"))), "{sans}");
    }
}

const JETONS: u32 = 65_536;

fn personne() -> Logis {
    Logis::default()
}

/// Un modèle ordinaire de 10 Gio dont la conversation prend 2 Gio en 16 bits et 1 en 8, à tant de places : 256 Mio pour
/// chacune de plus (128 en 8 bits), et 64 qui ne dépendent pas de sa longueur.
fn placer(cartes: &[Memoire], places: u16) -> Placement {
    let de_plus = f64::from(places - 1);
    let compte = |jetons: f64| Mesure {
        poids: 10.0 * GIO,
        contexte: jetons / 65_536.0 + de_plus * 64.0 * MIO,
        calcul: 512.0 * MIO,
    };
    let jetons = f64::from(total(JETONS, places));
    let mut mesures = Mesures::default();
    mesures.poser(TypeContexte::F16, Some(compte(jetons * 2.0 * GIO)));
    mesures.poser(TypeContexte::Q8_0, Some(compte(jetons * GIO)));
    let seule = cartes[0];
    let plusieurs = cartes.len() > 1;
    let demande = Lancement {
        carte: Some(seule.totale),
        carte_libre: Some(seule.libre),
        ram: Memoire {
            totale: 32.0 * GIO,
            libre: 24.0 * GIO,
        },
        contexte: total(JETONS, places),
        projecteur: 0.0,
        couches_gpu: 999,
        essai: 0,
        plusieurs,
        tete: 0.0,
        dense: Some(Dense {
            ajuste: true,
            blocs: Some(32),
        }),
        savoir: Savoir::default(),
        mesures,
        conversation: None,
    };
    profils::placer(None, if plusieurs { cartes } else { &[] }, &demande)
}

/// Une carte dont il reste tant de Mio une fois posés le modèle, sa conversation en 16 bits, ses tampons, la marge et le
/// moteur.
fn carte(reste: f64) -> Memoire {
    let totale = 24.0 * GIO;
    Memoire {
        totale,
        libre: 12.75 * GIO + totale / 20.0 + reste * MIO,
    }
}

/// Une place de plus prend ici 320 Mio. Aucune n'enlève rien au modèle : ni son entier, ni ses 16 bits.
#[test]
fn les_places_ne_prennent_que_ce_qui_reste() {
    for (reste, attendues) in [
        (0.0, 1),
        (319.0, 1),
        (321.0, 2),
        (639.0, 2),
        (641.0, 3),
        (961.0, 4),
        (9000.0, 4),
    ] {
        let une = placer(&[carte(reste)], 1);
        let (places, placement) = choisir(une.clone(), &personne(), |places| placer(&[carte(reste)], places));
        assert_eq!(places, attendues, "{reste}");
        assert_eq!((&placement.args, placement.entier), (&une.args, une.entier), "{reste}");
        if places == 1 {
            assert_eq!(placement, une, "{reste}");
        }
    }
    // Déjà en 8 bits, faute de place : elles prennent 192 Mio, et y restent.
    let en_huit = placer(&[carte(-500.0)], 1);
    assert!(en_huit.entier && en_huit.args.contains(&"q8_0".to_string()));
    assert_eq!(
        choisir(en_huit, &personne(), |places| placer(&[carte(-500.0)], places)).0,
        3
    );
}

/// La voix demande 2 000 Mio, et chaque place 320 : la marge (1 229) et ce qui reste lui servent. Il n'y en avait déjà pas
/// assez à une seule : les places n'y changent rien.
#[test]
fn la_voix_garde_la_sienne() {
    for (reste, attendues) in [(700.0, 3), (800.0, 1), (1100.0, 2), (1500.0, 3), (1800.0, 4)] {
        let logis = Logis {
            libres: vec![carte(reste).libre],
            invitees: vec![Invitee {
                prend: 2000.0 * MIO,
                demande: vec![Some(2000.0 * MIO)],
            }],
        };
        let une = placer(&[carte(reste)], 1);
        let places = choisir(une, &logis, |places| placer(&[carte(reste)], places)).0;
        assert_eq!(places, attendues, "{reste}");
    }
}

#[test]
fn un_modele_qui_n_est_pas_entier_garde_une_seule_place() {
    for (nom, une) in [
        ("trop gros", placer(&[carte(-3000.0)], 1)),
        (
            "une carte que personne n'a mesurée",
            Placement {
                ajuste: true,
                ..Placement::vide()
            },
        ),
        (
            "le processeur",
            Placement {
                couches_gpu: Some(0),
                ..Placement::vide()
            },
        ),
    ] {
        assert!(!une.entier, "{nom}");
        let (places, placement) = choisir(une.clone(), &personne(), |_| panic!("{nom} : rien à essayer"));
        assert_eq!((places, placement), (1, une), "{nom}");
    }
}

/// Sur plusieurs cartes, les couches peuvent se partager autrement ; une carte de plus, ou le projecteur chassé, non.
#[test]
fn seul_le_partage_entre_les_cartes_peut_bouger() {
    let de = |args: &str, cartes| Placement {
        args: args.split(' ').map(String::from).collect(),
        entier: true,
        cartes,
        ..Placement::vide()
    };
    let une = de("--cache-type-k q8_0 --tensor-split 28,14 --load-mode none", None);
    for (autre, attendues) in [
        (de("--cache-type-k q8_0 --tensor-split 27,15 --load-mode none", None), 4),
        (de("--cache-type-k q4_0 --tensor-split 28,14 --load-mode none", None), 1),
        (
            de(
                "--cache-type-k q8_0 --tensor-split 28,14 --load-mode none --no-mmproj-offload",
                None,
            ),
            1,
        ),
        (de("--cache-type-k q8_0 --load-mode none", Some(1)), 1),
    ] {
        assert_eq!(
            choisir(une.clone(), &personne(), |_| autre.clone()).0,
            attendues,
            "{autre:?}"
        );
    }
}

/// Ce que llama.cpp b13689 a écrit à trois places le 24/12 : la première réponse est seule ; les trois suivantes se
/// croisent ; la dernière commence avant que la troisième finisse.
#[test]
fn seule_une_reponse_ecrite_seule_dit_une_vitesse() {
    let journal = "\
0.25.204.627 I slot       select: id  0 | task -1 | selected slot by id (0)
0.25.205.117 I slot launch_slot_: id  0 | task 15 | processing task, is_child = 0
0.29.187.478 I slot print_timing: id  0 | task 15 |        eval time =    3827.76 ms /   400 tokens (    9.59 ms per token,   104.24 tokens per second)
0.29.187.713 I slot      release: id  0 | task 15 | stop processing: n_tokens = 20435, truncated = 0
0.29.194.433 I slot launch_slot_: id  1 | task 418 | processing task, is_child = 0
0.29.673.881 I slot launch_slot_: id  2 | task 419 | processing task, is_child = 0
0.42.917.161 I slot print_timing: id  1 | task 418 |        eval time =    7248.07 ms /   400 tokens (   18.17 ms per token,    55.05 tokens per second)
0.42.917.409 I slot      release: id  1 | task 418 | stop processing: n_tokens = 20462, truncated = 0
0.42.950.819 I slot launch_slot_: id  1 | task 834 | processing task, is_child = 0
0.44.585.250 I slot print_timing: id  2 | task 419 |        eval time =    7709.63 ms /   400 tokens (   19.32 ms per token,    51.75 tokens per second)
0.44.585.722 I slot      release: id  2 | task 419 | stop processing: n_tokens = 20473, truncated = 0
0.49.193.078 I slot print_timing: id  1 | task 834 |        eval time =    4019.44 ms /   400 tokens (   10.07 ms per token,    99.27 tokens per second)
0.49.193.545 I slot      release: id  1 | task 834 | stop processing: n_tokens = 20434, truncated = 0
\u{1b}[34m1.31.292.876\u{1b}[0m \u{1b}[32mI \u{1b}[0mslot launch_slot_: id  0 | task 6702 | processing task, is_child = 0
\u{1b}[34m1.31.473.321\u{1b}[0m \u{1b}[32mI \u{1b}[0mslot print_timing: id  0 | task 6702 |        eval time =      22.59 ms /     2 tokens (   22.59 ms per token,    44.27 tokens per second)";
    let mesurees = |places| -> Vec<&str> {
        let mut en_cours = EnCours::new(places);
        let vues = journal
            .lines()
            .filter(|ligne| en_cours.seule(ligne) && ligne.contains("eval time"));
        vues.map(|ligne| ligne.rsplit(',').next().unwrap().trim()).collect()
    };
    assert_eq!(mesurees(3), ["104.24 tokens per second)", "44.27 tokens per second)"]);
    assert_eq!(mesurees(1).len(), 5, "à une place, toutes comptent");
}

/// La réserve pleine : la plus récente est mise en pause, puis reprise seule. Elle ne compte pas pour autant.
#[test]
fn une_reponse_mise_en_pause_ne_compte_pas() {
    let mut en_cours = EnCours::new(2);
    for ligne in [
        "slot launch_slot_: id  1 | task 0 | processing task, is_child = 0",
        "slot launch_slot_: id  0 | task 1 | processing task, is_child = 0",
        "slot select_preem: id  0 | task 1 | KV cache is full, pausing the request to recompute it later",
        "slot      release: id  1 | task 0 | stop processing: n_tokens = 19050, truncated = 0",
        "slot   operator(): id  0 | task 1 | recomputed 16399 tokens, resuming the request",
        "slot print_timing: id  0 | task 1 |        eval time =   71764.26 ms /  4000 tokens",
    ] {
        en_cours.seule(ligne);
    }
    assert!(!en_cours.seule("slot print_timing: id  0 | task 1 |        eval time = 1 ms"));
    // Une fin que personne n'a dite ne prive pas la suivante, à la même place.
    en_cours.seule("slot launch_slot_: id  0 | task 7 | processing task, is_child = 0");
    assert!(en_cours.seule("slot print_timing: id  0 | task 7 |        eval time = 1 ms"));
}

use super::*;

const TOTAL: u32 = 200_000;
const VIDE: BTreeSet<u16> = BTreeSet::new();

fn agent(place: u16, qui: u64, jetons: u64) -> Voulue {
    Voulue {
        place,
        qui: Some(qui),
        rang: Rang::Agent,
        jetons,
    }
}

fn au_repos(jetons: u64) -> Vue {
    Vue {
        jetons,
        travaille: false,
    }
}

fn au_travail(jetons: u64) -> Vue {
    Vue {
        jetons,
        travaille: true,
    }
}

/// Un compte où chacun de ces demandeurs a répondu à sa place, l'un après l'autre, et s'y repose.
fn passes(voulues: &[Voulue], maintenant: Instant) -> Compte {
    let mut compte = Compte::new(TOTAL);
    for (rang, voulue) in (0..).zip(voulues) {
        let quand = maintenant - Duration::from_secs(30 - rang);
        compte.partir(voulue, 0, quand);
        compte.finir(voulue.place, quand);
    }
    compte
}

/// Ce que dit le compte quand la mémoire vive garde ce que `rangeable` veut bien, `attendus` attendant de repartir.
fn avec(compte: &Compte, vues: &[Vue], voulue: Voulue, quand: Instant, rangeable: fn(u64) -> bool) -> Avis {
    let autour = Autour {
        vues,
        sauf: &VIDE,
        attendus: &BTreeSet::new(),
        bloques: false,
        maintenant: quand,
    };
    compte.juger(&voulue, autour, rangeable)
}

fn juger(compte: &Compte, vues: &[Vue], voulue: Voulue) -> Avis {
    avec(compte, vues, voulue, Instant::now(), |_| true)
}

/// La séance du 25/12 : la conversation, et trois agents qui grossissent. Personne n'est vidé ni mis en pause.
#[test]
fn celle_qui_se_repose_depuis_le_plus_longtemps_est_rangee() {
    let compte = passes(
        &[agent(1, 1, 60_000), agent(2, 2, 60_000), agent(3, 3, 60_000)],
        Instant::now(),
    );
    let vues = [au_repos(0), au_repos(60_000), au_repos(60_000), au_repos(60_000)];
    assert_eq!(juger(&compte, &vues, agent(3, 3, 70_000)), Avis::Partir, "tout tient");
    assert_eq!(
        juger(&compte, &vues, agent(3, 3, 90_000)),
        Avis::Ranger(1),
        "la plus ancienne"
    );
    assert_eq!(
        juger(&compte, &vues, agent(1, 1, 90_000)),
        Avis::Ranger(2),
        "jamais la sienne"
    );
    // Celle-là répond : la suivante.
    let vues = [au_repos(0), au_travail(60_000), au_repos(60_000), au_repos(60_000)];
    assert_eq!(juger(&compte, &vues, agent(3, 3, 90_000)), Avis::Ranger(2));
    // Le moteur n'a pas voulu : une autre, sinon la fin d'une réponse.
    let sauf = BTreeSet::from([2]);
    let autour = Autour {
        vues: &vues,
        sauf: &sauf,
        attendus: &BTreeSet::new(),
        bloques: false,
        maintenant: Instant::now(),
    };
    assert_eq!(compte.juger(&agent(3, 3, 90_000), autour, |_| true), Avis::Attendre);
}

/// Ce qu'une réponse en cours prendra compte dès son départ, pas seulement ce qu'elle a déjà lu.
#[test]
fn une_reponse_en_cours_tient_ce_qu_elle_prendra() {
    let mut compte = Compte::new(TOTAL);
    compte.partir(&agent(1, 1, 110_000), 0, Instant::now());
    let vues = [au_repos(0), au_travail(2_000), au_repos(0)];
    assert_eq!(juger(&compte, &vues, agent(2, 2, 100_000)), Avis::Attendre);
    assert_eq!(juger(&compte, &vues, agent(2, 2, 80_000)), Avis::Partir);
    // Plus longue que prévu : elle tient davantage.
    assert!(!compte.grandir(1, 105_000, 4_096));
    assert!(compte.grandir(1, 109_500, 4_096));
    assert_eq!(juger(&compte, &vues, agent(2, 2, 86_000)), Avis::Attendre);
    compte.finir(1, Instant::now());
    let vues = [au_repos(0), au_repos(109_600), au_repos(0)];
    assert_eq!(juger(&compte, &vues, agent(2, 2, 100_000)), Avis::Ranger(1));
}

/// Un modèle ouvert a toujours de quoi tenir une conversation entière : seule, elle part, même plus longue que la réserve.
#[test]
fn seule_elle_part_toujours() {
    let compte = Compte::new(TOTAL);
    assert_eq!(juger(&compte, &[au_repos(0); 4], agent(0, 1, 300_000)), Avis::Partir);
}

/// La conversation de l'utilisateur reste, avec de quoi dire son prochain message ; lui n'attend personne qui se repose.
#[test]
fn l_utilisateur_passe_avant_les_agents() {
    let maintenant = Instant::now();
    let lui = Voulue {
        rang: Rang::Utilisateur,
        ..agent(0, 9, 40_000)
    };
    let compte = passes(&[lui, agent(1, 1, 60_000), agent(2, 2, 60_000)], maintenant);
    let vues = [au_repos(40_000), au_repos(60_000), au_repos(60_000)];
    // 40 000 à lui, 12 500 d'avance : un agent en range un autre avant d'y toucher, et lui part sans rien ranger.
    assert_eq!(juger(&compte, &vues, agent(2, 2, 90_000)), Avis::Ranger(1));
    assert_eq!(juger(&compte, &vues, Voulue { jetons: 50_000, ..lui }), Avis::Partir);
    // Un agent attend la fin d'un autre plutôt que de le ranger lui.
    let vues = [au_repos(40_000), au_travail(60_000), au_repos(60_000)];
    assert_eq!(juger(&compte, &vues, agent(2, 2, 110_000)), Avis::Attendre);
    // Plus personne d'autre : sa conversation attend en mémoire vive, plutôt que l'agent sans fin.
    let vues = [au_repos(40_000), au_repos(0), au_repos(60_000)];
    assert_eq!(juger(&compte, &vues, agent(2, 2, 170_000)), Avis::Ranger(0));
    // La mémoire vive pleine ne le retient pas : l'agent qui se repose est oublié.
    let vues = [au_repos(40_000), au_repos(80_000), au_repos(70_000)];
    let grand = Voulue { jetons: 60_000, ..lui };
    assert_eq!(avec(&compte, &vues, grand, maintenant, |_| false), Avis::Effacer(1));
}

/// Quand la mémoire vive manque, les agents travaillent moins à la fois ; rien n'est relu, sauf ce que personne ne reprend.
#[test]
fn sans_memoire_vive_les_agents_attendent_leur_tour() {
    let maintenant = Instant::now();
    let compte = passes(&[agent(1, 1, 90_000), agent(2, 2, 90_000)], maintenant);
    let vues = [au_repos(0), au_repos(90_000), au_repos(90_000)];
    let nouveau = agent(0, 3, 50_000);
    assert_eq!(avec(&compte, &vues, nouveau, maintenant, |_| false), Avis::Manquer);
    assert!(!compte.commencee(nouveau.qui) && compte.commencee(Some(2)));
    // Une plus petite tiendrait en mémoire vive.
    let vues = [au_repos(0), au_repos(120_000), au_repos(60_000)];
    assert_eq!(
        avec(&compte, &vues, nouveau, maintenant, |jetons| jetons < 70_000),
        Avis::Ranger(2)
    );
    // Au bout d'une heure, personne ne le reprendra.
    let plus_tard = maintenant + OUBLI;
    assert_eq!(avec(&compte, &vues, nouveau, plus_tard, |_| false), Avis::Effacer(1));
    // Sauf s'il attend lui-même de repartir.
    let autour = Autour {
        vues: &vues,
        sauf: &VIDE,
        attendus: &BTreeSet::from([1]),
        bloques: false,
        maintenant: plus_tard,
    };
    assert_eq!(compte.juger(&nouveau, autour, |_| false), Avis::Effacer(2));
}

/// Plus rien n'avance, mémoire vive pleine : le premier efface la plus ancienne plutôt que d'attendre sans fin.
#[test]
fn quand_rien_n_avance_un_seul_est_sacrifie() {
    let maintenant = Instant::now();
    let compte = passes(&[agent(1, 1, 90_000), agent(2, 2, 90_000)], maintenant);
    let vues = [au_repos(0), au_repos(90_000), au_repos(90_000)];
    let dire = |bloques, vues: &[Vue]| {
        let autour = Autour {
            vues,
            sauf: &VIDE,
            attendus: &BTreeSet::from([1, 2]),
            bloques,
            maintenant,
        };
        compte.juger(&agent(2, 2, 110_000), autour, |_| false)
    };
    assert_eq!(dire(false, &vues), Avis::Manquer);
    assert_eq!(dire(true, &vues), Avis::Effacer(1));
}

/// Mémoire vive pleine, un agent n'efface ni la conversation que l'utilisateur a laissée, ni un agent dont l'outil dure.
#[test]
fn qui_s_absente_quelques_minutes_garde_sa_conversation() {
    let maintenant = Instant::now();
    let lui = Voulue {
        rang: Rang::Utilisateur,
        ..agent(0, 9, 90_000)
    };
    let compte = passes(&[lui, agent(1, 1, 60_000)], maintenant);
    let vues = [au_repos(90_000), au_repos(60_000)];
    let nouveau = agent(2, 2, 70_000);
    let plus_tard = maintenant + 5 * SOMMEIL;
    assert_eq!(avec(&compte, &vues, nouveau, plus_tard, |_| false), Avis::Manquer);
    let compte = passes(&[lui], maintenant);
    let vues = [au_repos(90_000), au_repos(0), au_travail(60_000)];
    assert_eq!(
        avec(&compte, &vues, agent(1, 2, 70_000), plus_tard, |_| false),
        Avis::Attendre
    );
}

/// À la place d'un autre : il est rangé d'abord. Rangée, la conversation qui revient prend sa place, et le moteur les échange.
#[test]
fn une_place_prise_est_rendue_sans_rien_perdre() {
    let maintenant = Instant::now();
    let mut compte = passes(&[agent(1, 1, 30_000)], maintenant);
    let vues = [au_repos(0), au_repos(30_000)];
    assert_eq!(juger(&compte, &vues, agent(1, 2, 20_000)), Avis::Ranger(1));
    compte.ranger(1, 30_000, maintenant);
    assert!(!compte.partir(&agent(1, 2, 20_000), 1, maintenant), "elle commence");
    compte.finir(1, maintenant);
    let vues = [au_repos(0), au_repos(20_000)];
    assert!(compte.commencee(Some(1)));
    assert_eq!(juger(&compte, &vues, agent(1, 1, 35_000)), Avis::Partir);
    assert!(compte.partir(&agent(1, 1, 35_000), 20_000, maintenant), "elle revient");
    // L'autre est rangée à son tour. Le moteur peut la jeter quand personne ne la reprend.
    for (quand, attendus, delaissees) in [
        (maintenant, None, vec![]),
        (maintenant + OUBLI, Some(2), vec![]),
        (maintenant + OUBLI, None, vec![20_000]),
    ] {
        let autour = Autour {
            vues: &vues,
            sauf: &VIDE,
            attendus: &attendus.into_iter().collect(),
            bloques: false,
            maintenant: quand,
        };
        assert_eq!(compte.delaissees(autour), delaissees);
    }
}

/// La mémoire vive pleine, deux conversations ne s'échangent pas : le moteur en jetterait une. Un sous-agent qui a fini s'en va.
#[test]
fn un_echange_attend_que_la_memoire_vive_le_tienne() {
    let maintenant = Instant::now();
    let mut compte = passes(&[agent(1, 1, 30_000)], maintenant);
    compte.ranger(1, 30_000, maintenant);
    compte.partir(&agent(1, 2, 20_000), 1, maintenant);
    compte.finir(1, maintenant);
    let vues = [au_repos(0), au_repos(20_000)];
    let revient = agent(1, 1, 35_000);
    assert_eq!(avec(&compte, &vues, revient, maintenant, |_| false), Avis::Manquer);
    assert_eq!(avec(&compte, &vues, revient, maintenant, |_| true), Avis::Partir);
    compte.congedier(2);
    assert_eq!(avec(&compte, &vues, revient, maintenant, |_| false), Avis::Effacer(1));
    // Il est redemandé : on le garde de nouveau.
    compte.partir(&agent(1, 2, 21_000), 20_000, maintenant);
    compte.finir(1, maintenant);
    assert_eq!(avec(&compte, &vues, revient, maintenant, |_| false), Avis::Manquer);
}

/// Ce qu'Axolithe a remis à une place en ouvrant le modèle est pour qui y vient ; une question posée en passant ne se garde pas.
#[test]
fn rien_n_est_range_pour_personne() {
    let maintenant = Instant::now();
    let vues = [au_repos(11_776), au_repos(700)];
    assert_eq!(juger(&Compte::new(TOTAL), &vues, agent(0, 1, 20_000)), Avis::Partir);
    let question = Voulue {
        qui: None,
        rang: Rang::Fond,
        ..agent(1, 0, 700)
    };
    let compte = passes(&[question], maintenant);
    assert_eq!(juger(&compte, &vues, agent(1, 1, 20_000)), Avis::Effacer(1));
    // Elle part si elle tient ; sinon elle range qui se repose, même à un ordinateur de deux places que deux conversations tiennent.
    let compte = passes(&[agent(0, 1, 90_000), agent(1, 2, 90_000)], maintenant);
    let vues = [au_repos(90_000), au_repos(90_000), au_repos(0)];
    let ailleurs = Voulue { place: 2, ..question };
    assert_eq!(juger(&compte, &vues, ailleurs), Avis::Partir);
    assert_eq!(juger(&compte, &vues, question), Avis::Ranger(1));
    let vues = [au_repos(90_000), au_repos(109_000), au_repos(0)];
    assert_eq!(juger(&compte, &vues, ailleurs), Avis::Ranger(0));
    // La mémoire vive pleine, elle attend, même quand rien n'avance : personne ne relit sa conversation pour elle.
    for bloques in [false, true] {
        let autour = Autour {
            vues: &vues,
            sauf: &VIDE,
            attendus: &BTreeSet::new(),
            bloques,
            maintenant,
        };
        assert_eq!(compte.juger(&question, autour, |_| false), Avis::Manquer);
    }
    let plus_tard = maintenant + SOMMEIL;
    // Un fichier à lire en fond, lui, range ce qui dort.
    let fichier = Voulue {
        qui: Some(5),
        jetons: 30_000,
        ..ailleurs
    };
    assert_eq!(avec(&compte, &vues, fichier, maintenant, |_| true), Avis::Manquer);
    assert_eq!(avec(&compte, &vues, fichier, plus_tard, |_| true), Avis::Ranger(0));
}

/// Mémoire vive pleine, et plus rien n'avance : un souvenir n'attend pas une heure. Il prend la place de la plus ancienne
/// conversation que l'utilisateur a laissée, jamais celle où il vient de parler, ni celle d'un agent.
#[test]
fn une_petite_question_prend_la_place_d_une_conversation_laissee() {
    let maintenant = Instant::now();
    let lui = |place, qui| Voulue {
        rang: Rang::Utilisateur,
        ..agent(place, qui, 90_000)
    };
    let question = |place| Voulue {
        rang: Rang::Fond,
        ..agent(place, 7, 1_800)
    };
    let dire = |compte: &Compte, vues: &[Vue], voulue: Voulue, bloques, quand| {
        let autour = Autour {
            vues,
            sauf: &VIDE,
            attendus: &BTreeSet::new(),
            bloques,
            maintenant: quand,
        };
        compte.juger(&voulue, autour, |_| false)
    };
    let plus_tard = maintenant + SOMMEIL;
    let compte = passes(&[lui(0, 1), lui(1, 2), lui(2, 3)], maintenant);
    let vues = [au_repos(60_000), au_repos(60_000), au_repos(60_000)];
    // À la place de la plus ancienne, ou à une autre que la réserve ne peut pas encore tenir.
    assert_eq!(dire(&compte, &vues, question(0), true, plus_tard), Avis::Effacer(0));
    let vues = [au_repos(60_000), au_repos(60_000), au_repos(60_000), au_repos(0)];
    assert_eq!(dire(&compte, &vues, question(3), true, plus_tard), Avis::Effacer(0));
    // Quelque chose avance, ou il vient d'y passer : elle attend.
    assert_eq!(dire(&compte, &vues, question(3), false, plus_tard), Avis::Manquer);
    assert_eq!(dire(&compte, &vues, question(3), true, maintenant), Avis::Manquer);
    // Celle où il a parlé en dernier reste, et celle qu'Axolithe a remise en ouvrant le modèle tant qu'il n'a pas parlé ailleurs.
    assert_eq!(dire(&compte, &vues, question(2), true, plus_tard), Avis::Manquer);
    assert_eq!(
        dire(
            &Compte::new(TOTAL),
            &[au_repos(198_000), au_repos(0)],
            question(1),
            true,
            plus_tard
        ),
        Avis::Manquer
    );
    // Un agent dont l'outil dure garde la sienne.
    let compte = passes(&[agent(0, 1, 90_000), lui(1, 2)], maintenant);
    assert_eq!(
        dire(
            &compte,
            &[au_repos(90_000), au_repos(90_000)],
            question(0),
            true,
            plus_tard
        ),
        Avis::Manquer
    );
}

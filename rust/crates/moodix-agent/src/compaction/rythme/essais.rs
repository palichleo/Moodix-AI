use super::*;
use serde_json::json;

#[test]
fn par_lots_tant_que_le_moteur_reprend_son_cache() {
    let mut rythme = Rythme::default();
    assert!(!rythme.continu());
    // Le cache est repris : par lots.
    rythme.passage(true, Some(10_000), Some(9_500));
    rythme.passage(true, Some(12_000), Some(10_000));
    assert!(!rythme.continu());
    // Une fois tout relu : pas encore.
    rythme.passage(true, Some(14_000), Some(0));
    assert!(!rythme.continu());
    // Deux fois de suite : continu.
    rythme.passage(true, Some(16_000), Some(256));
    assert!(rythme.continu());
    // Le cache est repris de nouveau : par lots.
    rythme.passage(true, Some(18_000), Some(16_000));
    assert!(!rythme.continu());
}

#[test]
fn seuls_comptent_les_passages_ou_le_debut_n_a_pas_change_et_qui_sont_mesures() {
    let mut rythme = Rythme::default();
    // Le début a changé (un allègement, un nouveau message) : tout relire est normal, ça ne compte pas.
    rythme.passage(false, Some(14_000), Some(0));
    rythme.passage(false, Some(14_000), Some(0));
    assert!(!rythme.continu());
    // Un service qui ne dit rien de son cache : rien ne change.
    rythme.passage(true, Some(14_000), None);
    rythme.passage(true, None, Some(0));
    assert!(!rythme.continu());
    rythme.passage(true, Some(14_000), Some(0));
    rythme.passage(false, Some(14_000), Some(0));
    rythme.passage(true, Some(15_000), Some(0));
    assert!(rythme.continu(), "un passage au début changé n'interrompt pas la suite");
}

#[test]
fn une_demande_qui_ne_fait_qu_ajouter_a_la_fin_se_reconnait() {
    let avant = json!({"tools": [{"name": "read"}], "messages": [{"role": "system", "content": "S"}, {"role": "user", "content": "A"}]});
    let apres = json!({"tools": [{"name": "read"}], "messages": [
        {"role": "system", "content": "S"}, {"role": "user", "content": "A"}, {"role": "assistant", "content": "B"}
    ]});
    assert!(ajout_seul(&empreintes(&avant), &empreintes(&apres)));
    // Un message d'avant changé, ou d'autres outils : le début a changé.
    let change = json!({"tools": [{"name": "read"}], "messages": [{"role": "system", "content": "S"}, {"role": "user", "content": "A2"}]});
    assert!(!ajout_seul(&empreintes(&avant), &empreintes(&change)));
    let outils =
        json!({"tools": [], "messages": [{"role": "system", "content": "S"}, {"role": "user", "content": "A"}]});
    assert!(!ajout_seul(&empreintes(&avant), &empreintes(&outils)));
    // Rien d'avant : pas un ajout.
    assert!(!ajout_seul(&[], &empreintes(&avant)));
    assert_eq!(empreintes(&avant), empreintes(&avant.clone()));
}

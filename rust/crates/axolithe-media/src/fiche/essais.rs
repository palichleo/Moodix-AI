//! Repris de tests/media-info.mjs.

use super::*;

/// La fiche que portent des octets déjà lus.
fn lire_octets(mut octets: &[u8]) -> Option<Value> {
    plan(&mut octets).ok().flatten().and_then(|plan| plan.fiche)
}

fn morceau_brut(type_: &str, donnees: &[u8]) -> Vec<u8> {
    let mut corps = type_.as_bytes().to_vec();
    corps.extend_from_slice(donnees);
    let mut sortie = (donnees.len() as u32).to_be_bytes().to_vec();
    sortie.extend_from_slice(&corps);
    sortie.extend_from_slice(&crc32(&corps).to_be_bytes());
    sortie
}

/// Les pixels (déjà compressés) d'un PNG de 2 × 1 : laissés tels quels.
const PIXELS: &[u8] = &[120, 156, 99, 248, 207, 192, 0, 2, 255, 1, 0, 6, 251, 1, 255];

/// Un vrai PNG de 2 × 1, avec ce que le moteur y écrit (les chemins de ses fichiers).
fn png(moteur: bool) -> Vec<u8> {
    let mut entete = 2u32.to_be_bytes().to_vec();
    entete.extend_from_slice(&1u32.to_be_bytes());
    entete.extend_from_slice(&[8, 2, 0, 0, 0]);
    let mut octets = vec![137, 80, 78, 71, 13, 10, 26, 10];
    octets.extend(morceau_brut("IHDR", &entete));
    if moteur {
        octets.extend(morceau_brut(
            "tEXt",
            b"atelier\0{\"job\":{\"components\":{\"model\":\"D:\\\\models\\\\krea2.safetensors\"}}}",
        ));
    }
    octets.extend(morceau_brut("tEXt", b"Software\0Autre programme"));
    octets.extend(morceau_brut("IDAT", PIXELS));
    octets.extend(morceau_brut("IEND", b""));
    octets
}

fn boite(type_: &str, donnees: &[u8]) -> Vec<u8> {
    let mut sortie = ((8 + donnees.len()) as u32).to_be_bytes().to_vec();
    sortie.extend_from_slice(type_.as_bytes());
    sortie.extend_from_slice(donnees);
    sortie
}

/// Les boîtes d'un MP4 comme ffmpeg les écrit avec « faststart ».
fn mp4() -> Vec<u8> {
    let mut octets = boite("ftyp", b"isom\0\0\x02\0isomiso2avc1mp41");
    octets.extend(boite("moov", &[7; 40]));
    octets.extend(boite("free", &[0; 8]));
    octets.extend(boite("mdat", &[9; 300]));
    octets
}

/// Un WAV de 24 bits, mono, avec un nombre impair d'octets de son (et son octet de remplissage).
fn wav() -> Vec<u8> {
    let mut format = Vec::new();
    format.extend_from_slice(&1u16.to_le_bytes());
    format.extend_from_slice(&1u16.to_le_bytes());
    format.extend_from_slice(&48000u32.to_le_bytes());
    format.extend_from_slice(&144_000u32.to_le_bytes());
    format.extend_from_slice(&3u16.to_le_bytes());
    format.extend_from_slice(&24u16.to_le_bytes());
    let mut corps = b"WAVEfmt ".to_vec();
    corps.extend_from_slice(&16u32.to_le_bytes());
    corps.extend_from_slice(&format);
    corps.extend_from_slice(b"data");
    corps.extend_from_slice(&9u32.to_le_bytes());
    corps.extend_from_slice(&[3; 9]);
    corps.push(0);
    let mut octets = b"RIFF".to_vec();
    octets.extend_from_slice(&(corps.len() as u32).to_le_bytes());
    octets.extend(corps);
    octets
}

fn creation() -> Value {
    json!({
        "id": "c0f7ab71-8d76-489e-a099-56db66c84653",
        "conversationId": "129dd11b-90e5-48d3-9407-990310f8b175",
        "mediaType": "video",
        "workflowId": "e06b6ac9-0d3f-4538-b9ff-bf41cf3ef38f",
        "workflowName": "MiniMax H3 Omni",
        "prompt": "Un éléphant d’Afrique lève sa trompe — plan fixe, « heure dorée ».",
        "createdAt": "2026-11-16T15:02:11.000Z",
        "parameters": {
            "seed": 1_050_750_569_041_u64,
            "seed_given": true,
            "width": 768,
            "height": 448,
            "frames": 124,
            "fps": 24,
            "stage": "draft",
            "loras": [{ "id": "grain", "strength": 0.8 }],
            "styles": [{ "name": "sub\\light.safetensors", "strength": 1 }],
            "references": [{ "input": "subject-1", "role": "reference_image", "output_id": "8d0511eb",
                "label": "Krea 2", "path": "F:\\output\\x.png", "url": "/gallery/x" }],
            "native_components": { "model": "D:\\models\\minimax.safetensors" },
            "workflow_digest": "a".repeat(64),
            "generation_duration_ms": 116_300,
            "runner_duration_ms": 116_000,
            "generation_time": { "total_ms": 118_800, "prepare_ms": 2500, "engine_ms": 116_300 },
            "reference_count": 1,
            "reference_capacity": 3,
            "reference_mode": "pixels",
            "reference_default_count": 0,
            "reference_defaults": [],
            "replay_args": { "workflow_id": "e06b6ac9", "prompt": "x" },
            "routing_notes": ["note"]
        },
        "outputs": [{ "source": { "filename": "clip.mp4", "subfolder": "", "type": "output" }, "take": 7 }]
    })
}

#[test]
fn la_fiche_dit_ce_qui_a_fait_la_creation_jamais_ce_qui_est_a_cet_ordinateur() {
    let fiche = decrire(&creation(), 0, "0.6.29");
    let cles: Vec<&str> = fiche.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        cles,
        [
            "axolithe",
            "app",
            "id",
            "output",
            "conversationId",
            "mediaType",
            "workflowId",
            "workflowName",
            "prompt",
            "parameters",
            "createdAt",
            "take"
        ]
    );
    assert_eq!(fiche["take"], json!(7));
    assert_eq!(fiche["mediaType"], json!("video"));
    assert_eq!(
        fiche["parameters"],
        json!({
            "seed": 1_050_750_569_041_u64, "seed_given": true, "width": 768, "height": 448, "frames": 124, "fps": 24,
            "stage": "draft", "loras": [{ "id": "grain", "strength": 0.8 }],
            "styles": [{ "name": "sub\\light.safetensors", "strength": 1 }],
            "references": [{ "input": "subject-1", "role": "reference_image", "label": "Krea 2", "output_id": "8d0511eb" }]
        })
    );
    // L'ordre des clés d'une entrée : celui de la liste, comme l'ancien serveur.
    let entree: Vec<&str> = fiche["parameters"]["references"][0]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(entree, ["input", "role", "label", "output_id"]);
    let texte = fiche.to_string();
    for prive in [
        "D:\\\\models",
        "F:\\\\output",
        "workflow_digest",
        "duration_ms",
        "generation_time",
        "total_ms",
    ] {
        assert!(!texte.contains(prive), "{prive}");
    }
    // Une image sans numéro encore, d'une création sans genre.
    let image = decrire(&json!({ "id": "i", "outputs": [{}], "parameters": {} }), 0, "");
    assert_eq!(image["mediaType"], json!("image"));
    assert!(image.get("take").is_none() && image.get("app").is_none());
}

#[test]
fn une_image_un_clip_et_un_son_portent_leur_fiche_quel_que_soit_leur_nom() {
    let dossier = tempfile::tempdir().unwrap();
    let fiche = decrire(&creation(), 0, "0.6.29");
    for (nom, octets, genre) in [
        ("image.png", png(true), Genre::Png),
        ("clip.mp4", mp4(), Genre::Mp4),
        ("son.wav", wav(), Genre::Wav),
    ] {
        let chemin = dossier.path().join(nom);
        fs::write(&chemin, &octets).unwrap();
        assert_eq!(genre_de(&octets), Some(genre));
        assert_eq!(lire(&chemin), None, "{nom} : rien avant");
        assert!(ecrire(&chemin, &fiche).unwrap(), "{nom}");
        let renomme = dossier.path().join(format!("renommé {nom}"));
        fs::rename(&chemin, &renomme).unwrap();
        assert_eq!(lire(&renomme), Some(fiche.clone()), "{nom}");
        let ecrit = fs::read(&renomme).unwrap();
        assert_eq!(lire_octets(&ecrit), Some(fiche.clone()));
        // Écrite de nouveau : une seule fiche, la dernière.
        let mut autre = fiche.clone();
        autre["take"] = json!(8);
        assert!(ecrire(&renomme, &autre).unwrap());
        let encore = fs::read(&renomme).unwrap();
        let trouve = plan(&mut encore.as_slice()).unwrap().unwrap();
        assert_eq!(
            trouve.morceaux.iter().filter(|morceau| morceau.a_axolithe).count(),
            1,
            "{nom}"
        );
        assert_eq!(trouve.fiche.unwrap()["take"], json!(8));
        assert_eq!(encore.len(), ecrit.len(), "{nom} : pas plus long qu'avec la première");
        // Rien laissé à côté.
        assert_eq!(fs::read_dir(dossier.path()).unwrap().count(), 1);
        fs::remove_file(&renomme).unwrap();
    }
}

#[test]
fn le_fichier_reste_le_meme_seule_la_fiche_s_ajoute_les_notes_du_moteur_partent() {
    let dossier = tempfile::tempdir().unwrap();
    let fiche = json!({ "axolithe": 1, "id": "x", "prompt": "été" });
    let image = dossier.path().join("a.png");
    fs::write(&image, png(true)).unwrap();
    assert!(ecrire(&image, &fiche).unwrap());
    let apres = fs::read(&image).unwrap();
    let mut morceaux = Vec::new();
    let mut a = 8;
    while a < apres.len() {
        let longueur = be32(&apres, a) as usize;
        let corps = &apres[a + 4..a + 8 + longueur];
        assert_eq!(be32(&apres, a + 8 + longueur), crc32(corps));
        morceaux.push((String::from_utf8_lossy(&corps[..4]).into_owned(), corps[4..].to_vec()));
        a += 12 + longueur;
    }
    let types: Vec<&str> = morceaux.iter().map(|(type_, _)| type_.as_str()).collect();
    assert_eq!(types, ["IHDR", "tEXt", "iTXt", "IDAT", "IEND"]);
    assert!(morceaux[1].1.starts_with(b"Software\0"));
    let texte = String::from_utf8_lossy(&apres);
    assert!(!texte.contains("atelier\0") && !texte.contains("D:\\\\models"));
    assert_eq!(morceaux[3].1, PIXELS);
    assert_eq!(
        String::from_utf8(morceaux[2].1.clone()).unwrap(),
        "axolithe\0\0\0\0\0{\"axolithe\":1,\"id\":\"x\",\"prompt\":\"été\"}"
    );
    // MP4 : tout ce qu'il avait, octet pour octet, puis une boîte à Axolithe.
    let clip = dossier.path().join("a.mp4");
    let film = mp4();
    fs::write(&clip, &film).unwrap();
    assert!(ecrire(&clip, &fiche).unwrap());
    let marque = fs::read(&clip).unwrap();
    assert_eq!(&marque[..film.len()], film.as_slice());
    assert_eq!(be32(&marque, film.len()) as usize, marque.len() - film.len());
    assert_eq!(
        &marque[film.len() + 4..film.len() + 24],
        [b"uuid", BOITE.as_slice()].concat()
    );
    // WAV : le son tel quel ; RIFF dit la nouvelle longueur ; le morceau a une longueur paire.
    let son = dossier.path().join("a.wav");
    let onde = wav();
    fs::write(&son, &onde).unwrap();
    assert!(ecrire(&son, &fiche).unwrap());
    let porte = fs::read(&son).unwrap();
    assert_eq!(&porte[8..onde.len()], &onde[8..]);
    assert_eq!(le32(&porte, 4) as usize, porte.len() - 8);
    assert_eq!(&porte[onde.len()..onde.len() + 4], MORCEAU);
    assert_eq!(porte.len() % 2, 0);
}

#[test]
fn un_fichier_qui_n_est_aucun_des_quatre_ou_abime_est_laisse_tel_quel() {
    let dossier = tempfile::tempdir().unwrap();
    let mut ouvert = boite("ftyp", b"isom");
    ouvert.extend_from_slice(&0u32.to_be_bytes());
    ouvert.extend_from_slice(b"mdat");
    ouvert.extend_from_slice(&[0; 20]);
    let cas: Vec<(&str, Vec<u8>)> = vec![
        ("photo.jpg", vec![255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0]),
        ("coupé.png", png(true)[..40].to_vec()),
        ("coupé.mp4", mp4()[..60].to_vec()),
        ("ouvert.mp4", ouvert),
        ("vide.bin", Vec::new()),
    ];
    for (nom, octets) in cas {
        let chemin = dossier.path().join(nom);
        fs::write(&chemin, &octets).unwrap();
        assert!(!ecrire(&chemin, &json!({ "axolithe": 1 })).unwrap(), "{nom}");
        assert_eq!(fs::read(&chemin).unwrap(), octets, "{nom} intact");
        assert_eq!(lire(&chemin), None);
    }
    // Le PNG d'un autre programme : un texte à lui sous un autre nom, ou un « axolithe » qui n'est pas le nôtre.
    for texte in [&b"parameters\0a fox, steps 20"[..], b"axolithe\0not json"] {
        let propre = png(false);
        let mut octets = propre[..33].to_vec();
        octets.extend(morceau_brut("tEXt", texte));
        octets.extend_from_slice(&propre[33..]);
        assert_eq!(lire_octets(&octets), None);
    }
    assert_eq!(
        ecrire(&dossier.path().join("absent.png"), &json!({ "axolithe": 1 }))
            .unwrap_err()
            .kind(),
        io::ErrorKind::NotFound
    );
    let grand = dossier.path().join("grand.png");
    fs::write(&grand, png(true)).unwrap();
    assert!(!ecrire(&grand, &json!({ "axolithe": 1, "prompt": "x".repeat(300_000) })).unwrap());
}

#[test]
fn chaque_fichier_d_une_creation_recoit_sa_fiche_un_absent_ne_change_rien() {
    let dossier = tempfile::tempdir().unwrap();
    fs::write(dossier.path().join("un.png"), png(true)).unwrap();
    fs::write(dossier.path().join("deux.png"), png(true)).unwrap();
    let mut faite = creation();
    faite.as_object_mut().unwrap().remove("mediaType");
    faite["outputs"] = json!(["un.png", "deux.png", "absent.png"]
        .iter()
        .enumerate()
        .map(|(rang, nom)| json!({ "source": { "filename": nom, "subfolder": "", "type": "output" }, "take": 10 + rang }))
        .collect::<Vec<_>>());
    let noms = ["un.png", "deux.png", "absent.png"];
    let ecrits = ecrire_creation(&faite, "0.6.29", |rang| Some(dossier.path().join(noms[rang])));
    assert_eq!(ecrits, [0, 1]);
    let premiere = lire(&dossier.path().join("un.png")).unwrap();
    let seconde = lire(&dossier.path().join("deux.png")).unwrap();
    assert_eq!(
        [
            &premiere["output"],
            &premiere["take"],
            &seconde["output"],
            &seconde["take"]
        ],
        [&json!(0), &json!(10), &json!(1), &json!(11)]
    );
    assert_eq!(premiere["mediaType"], json!("image"));
}

#[test]
fn les_notes_du_moteur_partent_quel_que_soit_leur_morceau() {
    let dossier = tempfile::tempdir().unwrap();
    let travail = "{\"job\":{\"prompt\":\"l’éléphant — heure dorée\",\"components\":{\"model\":\"D:\\\\models\\\\krea2.safetensors\"}}}";
    let mut internationale = b"atelier\0\0\0\0\0".to_vec();
    internationale.extend_from_slice(travail.as_bytes());
    let mut compressee = b"atelier\0\0".to_vec();
    compressee.extend_from_slice(b"x\x9c...krea2.safetensors...");
    let propre = png(false);
    for (nom, type_, donnees) in [("i", "iTXt", internationale), ("z", "zTXt", compressee)] {
        let chemin = dossier.path().join(format!("{nom}.png"));
        let mut octets = propre[..33].to_vec();
        octets.extend(morceau_brut(type_, &donnees));
        // Un mot qui commence seulement pareil est à quelqu'un d'autre : gardé.
        octets.extend(morceau_brut("tEXt", b"atelier-notes\0bonjour"));
        octets.extend_from_slice(&propre[33..]);
        fs::write(&chemin, octets).unwrap();
        let fiche = json!({ "axolithe": 1, "id": "x", "prompt": "été" });
        assert!(ecrire(&chemin, &fiche).unwrap());
        let apres = String::from_utf8_lossy(&fs::read(&chemin).unwrap()).into_owned();
        assert!(
            !apres.contains("atelier\0") && !apres.contains("krea2.safetensors"),
            "{nom}"
        );
        assert!(apres.contains("atelier-notes\0bonjour"));
        assert_eq!(lire(&chemin), Some(fiche));
    }
}

#[test]
fn un_son_d_une_longueur_impaire_sans_remplissage_porte_une_fiche_relue() {
    let dossier = tempfile::tempdir().unwrap();
    let rempli = wav();
    let mut nu = rempli[..rempli.len() - 1].to_vec();
    let longueur = (nu.len() - 8) as u32;
    nu[4..8].copy_from_slice(&longueur.to_le_bytes());
    assert_eq!(nu.len() % 2, 1);
    let chemin = dossier.path().join("impair.wav");
    let fiche = json!({ "axolithe": 1, "id": "son", "prompt": "une porte qui grince" });
    fs::write(&chemin, &nu).unwrap();
    assert!(ecrire(&chemin, &fiche).unwrap());
    let apres = fs::read(&chemin).unwrap();
    assert_eq!(&apres[8..nu.len()], &nu[8..]);
    assert_eq!(apres[nu.len()], 0, "l'octet que RIFF demande");
    assert_eq!(&apres[nu.len() + 1..nu.len() + 5], MORCEAU);
    assert_eq!(le32(&apres, 4) as usize, apres.len() - 8);
    assert_eq!(apres.len() % 2, 0);
    assert_eq!(lire(&chemin), Some(fiche.clone()));
    let mut autre = fiche;
    autre["prompt"] = json!("une autre");
    assert!(ecrire(&chemin, &autre).unwrap());
    let encore = fs::read(&chemin).unwrap();
    assert_eq!(encore.windows(4).filter(|morceau| morceau == MORCEAU).count(), 1);
    assert_eq!(encore.len() % 2, 0);
    assert_eq!(le32(&encore, 4) as usize, encore.len() - 8);
    assert_eq!(lire(&chemin).unwrap()["prompt"], json!("une autre"));
}

#[test]
fn un_objet_3d_porte_sa_fiche_dans_extras() {
    let dossier = tempfile::tempdir().unwrap();
    let mut json = br#"{"asset":{"version":"2.0"},"extras":{"autre":1}}"#.to_vec();
    while !json.len().is_multiple_of(4) {
        json.push(b' ');
    }
    let binaire = [1u8, 2, 3, 4];
    let mut octets = b"glTF".to_vec();
    octets.extend_from_slice(&2u32.to_le_bytes());
    let total = 12 + 8 + json.len() + 8 + binaire.len();
    octets.extend_from_slice(&(total as u32).to_le_bytes());
    octets.extend_from_slice(&(json.len() as u32).to_le_bytes());
    octets.extend_from_slice(&JSON_GLB.to_le_bytes());
    octets.extend_from_slice(&json);
    octets.extend_from_slice(&(binaire.len() as u32).to_le_bytes());
    octets.extend_from_slice(b"BIN\0");
    octets.extend_from_slice(&binaire);
    let chemin = dossier.path().join("objet.glb");
    fs::write(&chemin, &octets).unwrap();
    let fiche = json!({ "axolithe": 1, "id": "o" });
    assert!(ecrire(&chemin, &fiche).unwrap());
    let apres = fs::read(&chemin).unwrap();
    assert_eq!(le32(&apres, 8) as usize, apres.len());
    assert!(apres.ends_with(&binaire));
    assert_eq!(lire(&chemin), Some(fiche));
    let trouve = plan(&mut apres.as_slice()).unwrap().unwrap();
    assert_eq!(trouve.gltf.unwrap()["extras"]["autre"], json!(1));
}

/// Les créations faites sous l'ancien nom, des quatre genres : relues, et réécrites sous celui d'aujourd'hui sans que l'ancienne
/// fiche reste à côté.
#[test]
fn les_creations_d_avant_gardent_leur_fiche() {
    let dossier = tempfile::tempdir().unwrap();
    let mot = ancien_nom::MOT;
    let ancienne = json!({ mot: 1, "id": "a", "prompt": "été" });
    let corps = ancienne.to_string().into_bytes();
    let itxt = [mot.as_bytes(), &[0; 5], &corps].concat();
    let sans_fin = png(false);
    let sans_fin = &sans_fin[..sans_fin.len() - 12];
    let image = [sans_fin, &morceau_brut("iTXt", &itxt), &morceau_brut("IEND", b"")].concat();
    let film = [mp4(), boite("uuid", &[ancien_nom::BOITE.as_slice(), &corps].concat())].concat();
    let mut son = wav();
    son.extend_from_slice(ancien_nom::MORCEAU);
    son.extend_from_slice(&(corps.len() as u32).to_le_bytes());
    son.extend_from_slice(&corps);
    if corps.len() % 2 == 1 {
        son.push(0);
    }
    let longueur = (son.len() - 8) as u32;
    son[4..8].copy_from_slice(&longueur.to_le_bytes());
    let mut gltf = json!({ "asset": { "version": "2.0" }, "extras": { mot: ancienne } })
        .to_string()
        .into_bytes();
    while !gltf.len().is_multiple_of(4) {
        gltf.push(b' ');
    }
    let mut objet = b"glTF".to_vec();
    objet.extend_from_slice(&2u32.to_le_bytes());
    objet.extend_from_slice(&((20 + gltf.len()) as u32).to_le_bytes());
    objet.extend_from_slice(&(gltf.len() as u32).to_le_bytes());
    objet.extend_from_slice(&JSON_GLB.to_le_bytes());
    objet.extend_from_slice(&gltf);
    let neuve = json!({ "axolithe": 1, "id": "a", "prompt": "relue" });
    for (nom, octets) in [("a.png", image), ("a.mp4", film), ("a.wav", son), ("a.glb", objet)] {
        let chemin = dossier.path().join(nom);
        fs::write(&chemin, &octets).unwrap();
        assert_eq!(lire(&chemin), Some(ancienne.clone()), "{nom}");
        assert!(ecrire(&chemin, &neuve).unwrap(), "{nom}");
        assert_eq!(lire(&chemin), Some(neuve.clone()), "{nom}");
        let apres = fs::read(&chemin).unwrap();
        assert!(
            !apres.windows(6).any(|mots| mots == "été\"".as_bytes()),
            "{nom} : l'ancienne est partie"
        );
    }
}

/// Une boîte qui se dit plus longue que ce qu'un ordinateur compte : le fichier est laissé tel quel.
#[test]
fn une_boite_de_taille_impossible_n_est_pas_lue() {
    for taille in [u64::MAX, u64::MAX - 20, 1 << 63] {
        let mut octets = mp4();
        octets.extend_from_slice(&1u32.to_be_bytes());
        octets.extend_from_slice(b"uuid");
        octets.extend_from_slice(&taille.to_be_bytes());
        octets.extend_from_slice(BOITE);
        assert!(plan(&mut octets.as_slice()).unwrap().is_none(), "{taille}");
    }
}

/// Des fichiers abîmés au hasard, toujours le même : une fiche ou rien, jamais une panique.
#[test]
fn un_fichier_abime_au_hasard_ne_fait_rien_tomber() {
    let fiche = json!({"axolithe": 1, "id": "a", "prompt": "été"});
    let mut film = mp4();
    film.extend(boite_mp4(&fiche));
    let mut son = wav();
    son.extend(morceau_wav(&fiche));
    let mut graine = 0x9E37_79B9_7F4A_7C15u64;
    let mut tirer = |sous: usize| {
        graine ^= graine << 13;
        graine ^= graine >> 7;
        graine ^= graine << 17;
        (graine % sous.max(1) as u64) as usize
    };
    for modele in [png(true), film, son] {
        for variante in 0..4000 {
            let mut octets = modele.clone();
            if variante % 3 == 0 {
                octets.truncate(tirer(modele.len()));
            } else {
                // Un octet au hasard, ou quatre qui font un très grand nombre.
                let (place, large) = (tirer(octets.len() - 4), variante % 3 == 1);
                let neuf = if large { [0xff; 4] } else { [tirer(256) as u8; 4] };
                let combien = if large { 4 } else { 1 };
                octets[place..place + combien].copy_from_slice(&neuf[..combien]);
            }
            let _ = lire_octets(&octets);
            let _ = crate::ondes::niveaux(&octets, 64);
        }
    }
}

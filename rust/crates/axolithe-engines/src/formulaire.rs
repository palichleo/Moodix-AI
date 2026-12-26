//! Un formulaire `multipart/form-data` écrit à la main (ce que `FormData` faisait), pour envoyer un son à
//! llama-server : les champs dans leur ordre, puis le fichier.

/// Le type du corps (avec sa frontière) et le corps.
pub fn formulaire(champs: &[(&str, String)], fichier: (&str, &str, &str, &[u8])) -> (String, Vec<u8>) {
    let frontiere = format!("----axolithe{}", hex::encode(rand::random::<[u8; 12]>()));
    let mut corps = Vec::new();
    for (nom, valeur) in champs {
        corps.extend_from_slice(
            format!("--{frontiere}\r\nContent-Disposition: form-data; name=\"{nom}\"\r\n\r\n{valeur}\r\n").as_bytes(),
        );
    }
    let (nom, nom_du_fichier, type_du_fichier, octets) = fichier;
    corps.extend_from_slice(
        format!(
            "--{frontiere}\r\nContent-Disposition: form-data; name=\"{nom}\"; filename=\"{nom_du_fichier}\"\r\nContent-Type: {type_du_fichier}\r\n\r\n"
        )
        .as_bytes(),
    );
    corps.extend_from_slice(octets);
    corps.extend_from_slice(format!("\r\n--{frontiere}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={frontiere}"), corps)
}

#[cfg(test)]
mod essais {
    use super::*;

    #[test]
    fn les_champs_puis_le_fichier() {
        let (genre, corps) = formulaire(
            &[("model", "dictation".into())],
            ("file", "dictee.wav", "audio/wav", b"RIFF"),
        );
        let frontiere = genre.strip_prefix("multipart/form-data; boundary=").unwrap();
        let texte = String::from_utf8(corps).unwrap();
        assert!(texte.starts_with(&format!(
            "--{frontiere}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\ndictation\r\n"
        )));
        assert!(texte.contains("filename=\"dictee.wav\"\r\nContent-Type: audio/wav\r\n\r\nRIFF\r\n"));
        assert!(texte.ends_with(&format!("--{frontiere}--\r\n")));
    }
}

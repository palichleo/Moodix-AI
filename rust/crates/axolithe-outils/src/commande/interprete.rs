//! Le programme qui lance les commandes du modèle (Agentix, `Shell::detect`). Les modèles écrivent le shell POSIX
//! bien plus sûrement que PowerShell : sous Windows, Git Bash quand Git est installé (un « bash » nu y serait le
//! lanceur de WSL), sinon PowerShell ; ailleurs, le shell de l'utilisateur.

use std::env;
use std::ffi::OsString;
use std::path::{Component, Path, PathBuf, Prefix};

use axolithe_machine::processus::Commande;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Interprete {
    /// Son nom pour le modèle (« Git Bash (bash) », « PowerShell », « sh »).
    pub nom: String,
    programme: PathBuf,
    powershell: bool,
}

/// Git Bash réduit `\\` à `\` dans une ligne que lui donne un programme de Windows (sauf devant un guillemet) : `\\'` y
/// deviendrait `\'`, et la commande lancée ne serait plus celle qui a été montrée. Une suite de barres est donc doublée,
/// moins une quand leur nombre est impair : pair ou impair, il le reste, même si Git Bash n'y touchait plus.
fn pour_git_bash(ligne: &str) -> String {
    if !cfg!(windows) {
        return ligne.to_owned();
    }
    let mut donnee = String::with_capacity(ligne.len() + 1);
    // Sans espace, la ligne lui serait donnée sans guillemets : il la couperait à ses sauts de ligne, lui ôterait ses
    // apostrophes et suivrait ses motifs de noms. Une espace devant ne change rien à ce qu'elle fait.
    if !ligne.contains([' ', '\t']) {
        donnee.push(' ');
    }
    let mut barres = 0;
    for c in ligne.chars() {
        if c == '\\' {
            barres += 1;
        } else {
            if c != '"' {
                donnee.extend(std::iter::repeat_n('\\', barres - barres % 2));
            }
            barres = 0;
        }
        donnee.push(c);
    }
    donnee
}

/// La ligne donnée à PowerShell, dans l'environnement de `cmd`.
const LIGNE: &str = "LIGNE_DE_L_AGENT";
/// `cmd` ne lance pas une ligne de plus de 8191 signes.
const LIGNE_MAX: usize = 7500;

/// Les arguments de PowerShell avant la ligne à lancer.
const POUR_POWERSHELL: [&str; 3] = ["-NoProfile", "-NonInteractive", "-Command"];

/// `texte` entre guillemets, tel qu'un programme de Windows le relit d'un seul tenant.
fn cite(texte: &str) -> String {
    let mut cite = String::from("\"");
    let mut barres = 0;
    for c in texte.chars() {
        if c == '"' {
            cite.extend(std::iter::repeat_n('\\', barres + 1));
        }
        barres = if c == '\\' { barres + 1 } else { 0 };
        cite.push(c);
    }
    cite.extend(std::iter::repeat_n('\\', barres));
    cite.push('"');
    cite
}

/// Windows PowerShell écrit dans la page de code de sa console, et y perd ce qu'elle n'a pas (« € », « ’ », « → »). `cmd` met
/// d'abord la sienne en UTF-8, puis le lance avec la même ligne, au signe près : elle passe par une variable, que `cmd`
/// remplace une fois sa propre ligne lue. Tous nommés par leur chemin : `cmd` chercherait d'abord dans le dossier du projet.
struct EnUtf8 {
    cmd: PathBuf,
    /// Ce que `cmd` lance.
    suite: String,
    /// La valeur de `LIGNE`.
    ligne: String,
}

impl EnUtf8 {
    /// Rien quand `cmd` ne le peut pas : un autre PowerShell, une ligne trop longue, un dossier du réseau.
    fn new(programme: &Path, ligne: &str, dossier: &Path) -> Option<Self> {
        let disque = matches!(dossier.components().next(), Some(Component::Prefix(debut)) if matches!(debut.kind(), Prefix::Disk(_)));
        let ligne = cite(ligne);
        if programme != Path::new(POWERSHELL)
            || !disque
            || ligne.encode_utf16().count() > LIGNE_MAX
            || ligne.contains('\0')
        {
            return None;
        }
        let systeme = PathBuf::from(env::var_os("SystemRoot")?).join("System32");
        let (cmd, chcp) = (systeme.join("cmd.exe"), systeme.join("chcp.com"));
        let programme = systeme.join("WindowsPowerShell").join("v1.0").join(POWERSHELL);
        let simple = systeme
            .to_str()?
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ":\\_-.".contains(c));
        if !simple || ![&cmd, &chcp, &programme].iter().all(|fichier| fichier.is_file()) {
            return None;
        }
        let suite = format!(
            "{} 65001 >nul & {} {} !{LIGNE}!",
            chcp.display(),
            programme.display(),
            POUR_POWERSHELL.join(" ")
        );
        Some(Self { cmd, suite, ligne })
    }
}

const POWERSHELL: &str = "powershell.exe";

impl Interprete {
    /// `programme` : PowerShell si son nom le dit, un shell POSIX sinon.
    pub fn new(programme: &Path) -> Self {
        let nom = programme
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        let powershell = nom.contains("powershell") || nom.contains("pwsh");
        Self {
            nom: if powershell { "PowerShell".into() } else { "bash".into() },
            programme: programme.to_owned(),
            powershell,
        }
    }

    /// Celui de cette machine.
    pub fn detecter() -> Self {
        let posix = |programme: PathBuf, nom: &str| Self {
            nom: nom.into(),
            programme,
            powershell: false,
        };
        if !cfg!(windows) {
            let shell = env::var_os("SHELL")
                .map(PathBuf::from)
                .filter(|chemin| chemin.is_file());
            return posix(shell.unwrap_or_else(|| "/bin/sh".into()), "sh");
        }
        for dossier in env::split_paths(&env::var_os("PATH").unwrap_or_default()) {
            if !dossier.join("git.exe").is_file() {
                continue;
            }
            for candidat in [dossier.join("../bin/bash.exe"), dossier.join("../../bin/bash.exe")] {
                if candidat.is_file() {
                    return posix(candidat, "Git Bash (bash)");
                }
            }
        }
        Self {
            nom: "PowerShell".into(),
            programme: POWERSHELL.into(),
            powershell: true,
        }
    }

    pub fn programme(&self) -> &Path {
        &self.programme
    }

    pub fn est_powershell(&self) -> bool {
        self.powershell
    }

    /// Son langage est de ceux que la règle des lectures sait lire (`lecture`) ; pas fish, par exemple.
    pub(crate) fn se_lit(&self) -> bool {
        let nom = self
            .programme
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        self.powershell || ["bash", "sh", "dash", "zsh", "ksh"].contains(&nom.as_str())
    }

    /// La commande qui lui fait lancer `ligne` dans `dossier`.
    pub(crate) fn commande(&self, ligne: &str, dossier: &Path) -> Commande {
        let commande = match EnUtf8::new(&self.programme, ligne, dossier) {
            Some(EnUtf8 { cmd, suite, ligne }) => Commande::new(cmd)
                .arguments(["/d", "/v:on", "/s", "/c", suite.as_str()])
                .variable(LIGNE, ligne),
            None => Commande::new(&self.programme).arguments(self.arguments(ligne)),
        };
        commande.dossier(dossier)
    }

    /// Les arguments qui lui font lancer `ligne`.
    fn arguments(&self, ligne: &str) -> Vec<OsString> {
        if self.powershell {
            POUR_POWERSHELL.into_iter().chain([ligne]).map(OsString::from).collect()
        } else {
            vec!["-c".into(), pour_git_bash(ligne).into()]
        }
    }
}

#[cfg(all(test, windows))]
mod essais {
    use std::os::windows::process::CommandExt as _;
    use std::process::{Command, Output};

    use super::*;

    const SANS_FENETRE: u32 = 0x0800_0000;

    /// `ligne` lancée depuis une console en page 850, comme sur un Windows français : telle quelle, puis par `EnUtf8`.
    fn en_850(ligne: &str) -> Option<[Output; 2]> {
        // Un dossier sans accent : le nom de l'utilisateur peut en porter un, que la page 850 abîme dans les deux sorties.
        let ici = PathBuf::from(env::var_os("SystemRoot")?);
        let en_utf8 = EnUtf8::new(Path::new(POWERSHELL), ligne, &ici)?;
        let lancer = |suivies: &str, suite: String| {
            Command::new(&en_utf8.cmd)
                .raw_arg(format!("/d /v:{suivies} /s /c \"chcp 850 >nul & {suite}\""))
                .env(LIGNE, &en_utf8.ligne)
                .current_dir(&ici)
                .creation_flags(SANS_FENETRE)
                .output()
                .ok()
        };
        let sans = format!("{POWERSHELL} {} !{LIGNE}!", POUR_POWERSHELL.join(" "));
        let avec = format!("{} /d /v:on /s /c \"{}\"", en_utf8.cmd.display(), en_utf8.suite);
        Some([lancer("on", sans)?, lancer("off", avec)?])
    }

    #[test]
    fn powershell_parle_en_utf_8_quelle_que_soit_la_page_de_la_console() {
        let [sans, avec] = en_850("Write-Output 'été €'").unwrap();
        assert!(sans.stdout.starts_with(b"\x82t\x82 "), "{:?}", sans.stdout);
        assert_eq!(String::from_utf8(avec.stdout).unwrap(), "été €\r\n");
        // Un vieux programme de Windows aussi.
        let [_, avec] = en_850("cmd /c echo é").unwrap();
        assert_eq!(String::from_utf8(avec.stdout).unwrap(), "é\r\n");
    }

    #[test]
    fn la_ligne_reste_la_meme_ses_erreurs_et_son_code_aussi() {
        for ligne in [
            r#"Write-Output "a  b" 'c"d' '%PATH%' '!PATH!' '^&|<>' 'e\'"#,
            "Write-Output 'un'\nWrite-Output 'deux' # fin\n",
            "Write-Output '\u{0021}LIGNE_DE_L_AGENT\u{0021}'; exit 4",
            "Get-Item absent",
            "ls && pwd",
            "cmd /c exit 3",
            "Write-Output 'sans fin",
        ] {
            let [sans, avec] = en_850(ligne).unwrap();
            let dit = |sortie: &Output| {
                (
                    sortie.status.code(),
                    String::from_utf8_lossy(&sortie.stdout).into_owned(),
                    String::from_utf8_lossy(&sortie.stderr).into_owned(),
                )
            };
            assert_eq!(dit(&sans), dit(&avec), "{ligne}");
        }
    }

    #[test]
    fn ce_que_cmd_ne_peut_pas_part_comme_avant() {
        let ici = env::temp_dir();
        let direct =
            |programme: &str, ligne: &str, dossier: &Path| EnUtf8::new(Path::new(programme), ligne, dossier).is_none();
        assert!(!direct(POWERSHELL, "ls", &ici));
        assert!(direct(POWERSHELL, &"a".repeat(8000), &ici));
        assert!(direct(POWERSHELL, "ls", Path::new(r"\\serveur\partage")));
        assert!(direct("C:/x/pwsh.exe", "ls", &ici));
    }
}

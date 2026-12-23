use super::*;

/// Un dossier où il n'y a rien.
fn ici() -> &'static Path {
    Path::new(if cfg!(windows) { "C:/nulle-part" } else { "/nulle-part" })
}

fn lit(ligne: &str) -> bool {
    ne_fait_que_lire(ligne, false, ici())
}

#[test]
fn les_lignes_de_lecture_que_leo_a_vues_passent() {
    for ligne in [
        r#"find "$APPDATA" "$LOCALAPPDATA" -maxdepth 6 -type d \( -iname "*takes*" -o -iname "*studio*" \) 2>/dev/null | head -20; echo --; find "$USERPROFILE" -maxdepth 4 -type d 2>/dev/null"#,
        r#"find "$USERPROFILE/Documents/Codex" -maxdepth 4 -type d 2>/dev/null | head -30"#,
        r#"find "$USERPROFILE" -type f \( -iname "*.png" -o -iname "*.jpg" -o -iname "*.webp" \) -newermt "today" -not -path "*/AcTools Content Manager/*" 2>/dev/null | head"#,
        r#"for d in "$USERPROFILE/Documents" "$APPDATA" "$LOCALAPPDATA"; do [ -d "$d" ] && find "$d" -maxdepth 8 -type f -iname "*.png" 2>/dev/null | head -5; done"#,
        "ls -la",
        "cat a.txt | grep -n 'x' | wc -l",
        "git status && git log --oneline -5 && git diff HEAD~1",
        "cd src && ls; pwd",
        "rg -n fetch src 2>&1 | sort | uniq -c",
        "if [ -f a ]; then cat a; else echo absent; fi",
        "du -sh . >/dev/null",
        "tree -L 2",
        // Ce qu'un modèle écrit tous les jours, à ne pas demander pour rien.
        "# Les fichiers du projet, l'un après l'autre\nls -la  # tous",
        "for f in *.txt; do echo \"== $f\"; head -5 \"$f\"; done",
        "for f in *; do [ -f \"$f\" ] && wc -l \"$f\"; done",
        "for d in src tests; do find \"$d\" -name '*.rs' | sort | head; done",
        "for f in a.txt b.txt; do echo \"${f%.txt}\"; echo \"${f##*/}\"; cat $f; done",
        "for d in a b; do for f in x y; do cat \"$HOME/$d/$f.txt\"; done; done",
        "for d in c d; do ls \"/$d/Users\"; done; while true; do for d in c; do ls /$d/x; done; done",
        "cat \"${HOME}/notes.txt\" \"$PWD/a.txt\"",
        "echo \"$BASH_VERSION $? $0 : $HOME:$USERPROFILE\"",
        "sort -t, -k2,2 -n a.csv | uniq -c | sort -rn | head",
        "sort *.csv | uniq",
        "grep -rn \"// TODO\" src; grep -n '//todo' a.js; rg '//[a-z]+/' src",
        "grep -rn for src | head",
        "grep 'https://exemple.test//a' a.txt",
        "find . -type f -name '*.md' -not -path './node_modules/*' -printf '%s %p\\n'",
        "file -b --mime-type a.png",
        "git --no-pager log --oneline -5 -- '*.rs'; git show HEAD:a.txt; git grep -n mot -- src",
        "cd src && git status --short; cd ..; ls",
        "echo a#b '#' \"l'été\"",
        "ls 2>&1",
        "ls >/dev/null 2>&1; echo $?",
        "[ -d a ] && ls a || echo rien",
        "while true; do ls; done",
    ] {
        assert!(lit(ligne), "devrait passer : {ligne}");
    }
    // Ailleurs que sous Windows, zsh y lirait `PATH`.
    assert_eq!(lit("for path in a b; do cat \"$path\"; done"), cfg!(windows));
}

#[test]
fn les_lignes_piegees_se_demandent_encore() {
    for ligne in [
        "find . -delete",
        r"find . -exec rm {} \;",
        "find . -name x -execdir sh -c 'x' \\;",
        "find . -fprint liste.txt",
        "cat a > b",
        "cat a>b",
        "cat a >> b",
        "echo x 1>sortie.txt",
        "echo $(rm x)",
        "echo `rm x`",
        "ls; rm x",
        "ls && rm -rf ~",
        "ls | xargs rm",
        "ls & rm x",
        "sort -o a.txt b.txt",
        "sort -uo a.txt b.txt",
        "uniq a.txt b.txt",
        "tree -o arbre.txt",
        "rg --pre ./script x",
        "git checkout main",
        "git branch nouvelle",
        "git diff --output=patch.txt",
        "git push",
        "PATH=. ls",
        "./ls",
        "/bin/rm x",
        "(rm x)",
        "{ rm x; }",
        "cat < a",
        "diff <(ls) <(ls b)",
        "npm test",
        "python -c 'print(1)'",
        "sed -i s/a/b/ f",
        "for f in *; do rm $f; done",
        "echo ok > /dev/nullx",
        // Une option qui lance, écrit ou efface, entière, abrégée, groupée ou écrite en morceaux.
        "git grep -O./x foo",
        "git grep -nO./x foo",
        "git grep --open-files-in-pager=./x foo",
        "git grep --op=./x foo",
        "sort --outp=b.txt a.txt",
        "sort --o=b.txt a.txt",
        "sort -S 1k --compress-program=./x a.txt",
        "rg --hostname-bin ./x a",
        "tree -ao arbre.txt",
        "tree -R -L 2",
        "file -C -m magie",
        "find . $'-delete'",
        "find . $\"-delete\"",
        "find . -del$1ete",
        "find . -del\"$1\"ete",
        "find . $1-delete",
        "find ./a$IFS-delete",
        "echo -delete; find . $_",
        "for x in -delete; do find . $x; done",
        "for x in '. -delete'; do find $x; done",
        "for x in a-delete; do find . ${x#a}; done",
        "for x in a; do find . ${x%a}-delete; done",
        "for x in a; do ls; done; find . $x-delete",
        "find . $x-delete; for x in a; do ls; done",
        "while true; do find . $x; for y in $z; do for x in $y; do ls; done; done; for z in -delete; do ls; done; done",
        "for f in x*; do find . ${f#x}; done",
        "find . -files0-from liste",
        "wc --files0=liste",
        "file -f liste",
        // `--` peut être la valeur de l'option d'avant, et l'option suivante en être une.
        "sort -T -- -o b.txt a.txt",
        "for x in -- a; do git log $x --output=b.txt; done",
        // Un second fichier, même quand le premier est l'entrée, ou que le dossier en décide.
        "echo x | uniq - b.txt",
        "uniq *",
        "uniq $x",
        "uniq -- a.txt b.txt",
        "uniq a.txt -- --liste",
        // Ce que l'interprète ne lit pas comme il paraît.
        "ls # l'un\nrm x # l'autre",
        "echo x >&1.txt",
        "echo x 1>&2b",
        "for x in '\\140rm x\\140'; do echo \"${x@P}\"; done",
        "for d in '$'; do echo $[a[$d(rm x)]]; done",
        "for d in '$'; do test -v \"a[$d(rm x)]\"; done",
        "for d in '$'; do for x in \"b[$d(rm y)]\"; do ls; done; done",
        "test -v 'a[IFS=1]'",
        "[ -v x ]",
        // Ce que zsh y lirait.
        "for x in a-delete; do find . $x[2,8]; done",
        "for x in x; do find . $x:s/x/-delete/; done",
        "for x in '. -delete'; do find $=x; done",
        // Ce que la ligne écrit dans ses propres variables.
        "echo a; find $BASH_COMMAND",
        "cd 'a -delete'; find $PWD",
        "echo \"${!x}\" \"${x:=a}\"",
        "ls\rrm x",
        // Une boucle donne sa valeur à une variable que les programmes lisent.
        "for PATH in ./bin; do ls; done",
        "for HOME in ./x; do git log; done",
        "for IFS in x; do ls; done",
        "for LC_ALL in ja_JP.SJIS; do ls; done",
        "for x do rm $x; done",
        "git log -5 --output liste.txt",
        "",
        "   ",
        "echo 'pas fini",
    ] {
        assert!(!lit(ligne), "devrait se demander : {ligne}");
    }
}

/// Sous Windows, un chemin du réseau joint un serveur, dont le nom peut porter un secret.
#[cfg(windows)]
#[test]
fn un_chemin_du_reseau_se_demande() {
    for ligne in [
        "ls //espion.test/secret",
        r"cat '\\espion.test\secret\x'",
        r"cat \\\\espion.test\\secret",
        "grep -r mot //espion.test/x",
        "grep -f//espion.test/x a",
        "grep --file=//espion.test/x a",
        "rg --files //espion.test/x",
        "cd //espion.test/x && ls",
        "echo //espion.test/x/*",
        "git log -O//espion.test/x",
        "ls $a/$b/espion.test/x",
        "for s in /; do ls $s/espion.test/x; done",
        "for s in //espion.test; do ls $s/x; done",
        "ls //",
        "grep --exclude-from //espion.test/x mot a.txt",
        "ls ~+/espion.test/x",
        "for p in pro; do ls /${p}c/sys/x; done",
        "cd / && ls \"$PWD/espion.test/x\"",
        "ls '/proc/sys/GLOBAL??/UNC/espion.test/x'",
        "cat /dev/clipboard",
        "cat /usr/../dev/clipboard",
        "cat ../../../../../../../../../dev/clipboard",
        "cat /dev/clip*",
        "cd /dev && cat clipboard",
        "cd / && cat d*/clipboard",
        "for d in /usr/../dev; do cat $d/clipboard; done",
        "ls '/usr/../proc/sys/GLOBAL??'/U*C/espion.test/x",
    ] {
        assert!(!lit(ligne), "devrait se demander : {ligne}");
    }
    for ligne in [
        r"Get-Content \\espion.test\x",
        "Get-ChildItem //espion.test/x",
        r"Get-Item FileSystem::\\espion.test\x",
        r"Select-String -Path \\espion.test\x -Pattern a",
        r"Select-String \\espion.test\x -Pattern a",
        r"Get-Content -Path:\\espion.test\x",
        r"Get-Content –Path:\\espion.test\x",
        r"Get-Content a, \\espion.test\x",
        r"Write-Output '\\espion.test\x' | Get-Item",
        "Get-Content '\\??\\UNC\\espion.test\\x'",
    ] {
        assert!(!ne_fait_que_lire(ligne, true, ici()), "devrait se demander : {ligne}");
    }
    assert!(ne_fait_que_lire(
        r"Select-String -Pattern '// todo' C:\x\a.js; ls C:\\x",
        true,
        ici()
    ));
}

/// Ce que contient le dossier peut changer le sens d'une ligne : un fichier dont le nom est une option.
#[test]
fn un_fichier_nomme_comme_une_option_fait_demander() {
    let temp = tempfile::tempdir().unwrap();
    let ici = temp.path();
    std::fs::create_dir(ici.join("sous")).unwrap();
    let lignes = [
        "sort *",
        "wc -l *",
        "find * -name x",
        "rg mot *.txt",
        "for f in *; do du -s \"$f\"; done",
    ];
    let lit = |ligne: &str, dossier: &Path| ne_fait_que_lire(ligne, false, dossier);
    assert!(lignes.iter().all(|ligne| lit(ligne, ici)));
    std::fs::write(ici.join("--files0-from=liste"), "").unwrap();
    assert!(!lignes.iter().any(|ligne| lit(ligne, ici)));
    // Dans un autre dossier, ou derrière le nom d'un dossier, il n'en est pas une ; d'autres commandes n'en craignent aucune.
    assert!(lit("sort *", &ici.join("sous")) && !lit("cd ..; sort *", &ici.join("sous")));
    assert!(lit("sort ./*; ls *; head -5 *", ici));
}

/// Sans guillemets, `$f` coupe le nom d'un fichier à ses espaces : `.. -delete` ferait effacer le dossier d'au-dessus.
#[test]
fn un_nom_de_fichier_coupe_a_ses_espaces_peut_etre_une_option() {
    let temp = tempfile::tempdir().unwrap();
    let haut = temp.path();
    let sous = haut.join("sous");
    std::fs::create_dir(&sous).unwrap();
    std::fs::write(sous.join("Photo - copie.jpg"), "").unwrap();
    let nues = [
        (sous.as_path(), "for f in *; do find $f; done"),
        (&sous, "for f in *.jpg; do wc -c $f; done"),
        (&sous, "for f in ../sous/*; do [ -f $f ] && ls; done"),
        (haut, "for f in */*; do sort a $f; done"),
        (haut, "cd sous; for f in *; do wc -c $f; done"),
    ];
    let lue = |&(dossier, ligne): &(&Path, &str)| ne_fait_que_lire(ligne, false, dossier);
    assert!(nues.iter().all(lue));
    std::fs::write(sous.join(".. -delete"), "").unwrap();
    assert!(!nues.iter().any(lue));
    let lit = |ligne: &str| ne_fait_que_lire(ligne, false, &sous);
    // Un `cd ..` se suit jusqu'à la racine du disque, dont les noms sont ceux de chaque ordinateur : ici, le refus seul.
    assert!(!lit("cd ..; for f in sous/*; do wc -c $f; done"));
    assert!(!lit("cd ..; for f in */*; do sort a $f; done"));
    // Entre guillemets, un nom reste entier ; une commande qui ne craint aucune option ne craint pas celle-là.
    assert!(lit("for f in *; do find \"$f\"; cat $f; done"));
    assert!(!lit("for f in *; do for x in $f; do find \"$x\"; done; done"));
    // Un dossier que l'on ne sait pas nommer.
    assert!(!lit("for f in $inconnu/*; do find $f; done"));
}

/// `$PWD` porte le nom du dossier où la commande se lance.
#[test]
fn le_nom_du_dossier_compte_dans_une_variable() {
    let racine = Path::new(if cfg!(windows) { "C:/" } else { "/" });
    let lit = |ligne: &str, dossier: &str| ne_fait_que_lire(ligne, false, &racine.join(dossier));
    assert!(lit("find $PWD -name x; ls \"$PWD/a\"", "projet/a b"));
    assert!(!lit("find $PWD", "projet/a -delete") && lit("find \"$PWD\"", "projet/a -delete"));
}

#[test]
fn un_depot_qui_lance_un_programme_ne_se_lit_pas_sans_accord() {
    let temp = tempfile::tempdir().unwrap();
    let git = temp.path().join(".git");
    std::fs::create_dir_all(temp.path().join("src")).unwrap();
    std::fs::create_dir(&git).unwrap();
    std::fs::write(git.join("config"), "[core]\n\tbare = false\n").unwrap();
    let lit = |ligne: &str| ne_fait_que_lire(ligne, false, temp.path());
    let lignes = [
        "git status",
        "cd src && git diff",
        "for d in src .; do cd $d; git log; done",
    ];
    assert!(lignes.iter().all(|ligne| lit(ligne)));
    std::fs::write(git.join("config"), "[core]\n\tfsmonitor = ./x\n").unwrap();
    assert!(!lignes.iter().any(|ligne| lit(ligne)));
    // Seul `git` y lance quelque chose ; un `cd` qui ne se devine pas l'empêche de le savoir.
    assert!(lit("ls -la; cat src/*.txt"));
    std::fs::remove_file(git.join("config")).unwrap();
    assert!(lit("git status") && !lit("cd */ && git status"));
}

#[test]
fn sous_powershell_les_commandes_de_lecture_ont_leurs_noms() {
    let ps = |ligne: &str| ne_fait_que_lire(ligne, true, ici());
    assert!(ps("Get-ChildItem -Recurse -Filter *.png | Select-Object -First 20"));
    assert!(ps("gci $env:APPDATA 2>$null; Get-Content a.txt | Select-String x"));
    assert!(ps("Test-Path C:\\x; git status"));
    assert!(ps(
        "# L'essentiel\nGet-ChildItem \"l’été\" | Sort-Object Length, Name | sort -Property Name"
    ));
    assert!(ps(
        "git log --oneline -5 -- 'src/a b.rs'; Get-Content \"$env:USERPROFILE\\notes.txt\""
    ));
    assert!(ps(
        "Get-ChildItem *.txt | Sort-Object Length | Select-Object -First 3 | Get-Item | Get-Content -Wait"
    ));
    assert!(ps(
        "Get-ChildItem -Include *.txt -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum"
    ));
    for piege in [
        "Remove-Item x",
        "Get-ChildItem | Remove-Item",
        "Get-ChildItem | ForEach-Object { Remove-Item $_ }",
        "Get-Content a > b",
        "Get-ChildItem | Out-File a.txt",
        "& ./script.ps1",
        ". ./profil.ps1",
        "echo $(Remove-Item x)",
        "Get-ChildItem | Where-Object { $_.Length -gt 0 }",
        "Set-Content a b",
        // Ses guillemets courbes, ses textes en bloc, ce qu'il cesse de lire, ses commentaires.
        "echo \"a” ; Remove-Item x ; echo “b\"",
        "echo ‘a' ; Remove-Item x ; echo 'b’ '",
        "echo @\"\n\"'\n\"@\nRemove-Item x #'",
        "git log --% \"\nRemove-Item x\ngit log --% \"",
        "ls # l'un\nRemove-Item x # l'autre",
        "ls # a\rRemove-Item x",
        "ls a\rRemove-Item x",
        "ls\u{a0}a",
        // Un argument donné à un programme : refait par PowerShell, il en devient deux.
        "git grep '-O./x' foo",
        "git log '--format=%H\"\" --output=a.txt'",
        "git log \"--format=%H\"\"\"\" --output=a.txt\"",
        "git log '-1'--output=a.txt",
        "git log 'a b\\' 'c --output=a.txt'",
        "Write-Output '--output=a.txt' -OutVariable y; git log $y",
        "git log @y",
        // Un texte qu'elle prendrait pour des chemins, ou qu'elle relirait dans une variable.
        "Get-Content liste.txt | Get-Item",
        "Get-Content liste.txt | Sort-Object | Get-ChildItem",
        "Get-Content a –OutV y",
        "Get-Content a -ov y",
        "Get-Content $F:liste",
        "Get-Content ${F:liste}",
    ] {
        assert!(!ps(piege), "devrait se demander : {piege}");
    }
    // Les noms du shell POSIX ne valent pas tous sous PowerShell, et l'inverse.
    assert!(!ps("find . -name x"));
    assert!(!lit("Get-ChildItem"));
}

/// Relecture du 24/12 : ce qui passait encore, chaque fois joué pour de vrai avec un fichier témoin.
#[test]
fn les_detours_de_la_relecture_se_demandent() {
    let passent: Vec<&str> = [
        // `$_` est le dernier mot de la commande d'avant, même quand une boucle porte ce nom.
        "for _ in a; do echo -delete; find . $_; done",
        "for DIRSTACK in a; do find $DIRSTACK; done",
        // Une barre et un motif venus d'une variable : le shell y lit d'autres noms que ceux qu'on voit.
        r"for x in '/de\v/clipboar[d]'; do cat $x; done",
        r"for x in '\-delet'; do find . $x*; done",
        // Une liste de fichiers séparés par `:`.
        "file -m a://espion.test/x a.txt",
        "file --magic-file=a://espion.test/x a.txt",
        // Git y entre dans un dépôt que son index ne nomme plus, ou y lance le filtre d'un autre.
        "git log -p --submodule=diff",
        "git cat-file --filters HEAD:a.txt",
    ]
    .into_iter()
    .filter(|ligne| lit(ligne))
    .collect();
    assert!(passent.is_empty(), "devraient se demander : {passent:#?}");
}

#[cfg(windows)]
#[test]
fn les_detours_de_git_bash_se_demandent() {
    let passent: Vec<&str> = [
        // Git Bash donne `//serveur` à git pour `///serveur`.
        "git diff --no-index ///espion.test/x a",
        r"for x in '/\/espion.test/[x]'; do ls $x; done",
        // Une variable de l'ordinateur qui commence par une barre (`/tmp`, `\\PC`).
        "ls \"/$TMP.espion.test/x\"",
        "ls /$SHELL.espion.test/x",
        // Le dossier d'avant, celui d'un autre compte.
        "cd .; ls ~-/espion.test/x",
        "cd ~SYSTEM/../../dev && cat clipboard",
        // `/dev/fd` est un lien vers `/proc/self/fd`.
        "cat /dev/fd/../../registry/x",
        // Des `cd` qui mènent à `/dev`.
        "cd /c && cd .. && cd dev && cat clipboard",
        "cd C:/ && cd ../dev && cat clipboard",
        "cd ~ && cd ../../../dev && cat clipboard",
        "cd /d[e]v && cat clipboard",
        "cd $inconnue/dev && cat clipboard",
        "cd \"$TEMP\" && cd ../dev && cat clipboard",
        "grep -r -D read x /dev",
        "grep -r mot /",
        "grep -r mot $TMP/..",
        "cd \"$TMP/..\" && cd dev && cat clipboard",
        "[ -f ///espion.test/x ]",
        r"git diff --no-index '\\\espion.test\x' a",
        "sort -T ~-/espion.test/x a.txt",
    ]
    .into_iter()
    .filter(|ligne| lit(ligne))
    .collect();
    assert!(passent.is_empty(), "devraient se demander : {passent:#?}");
    // Lancée dans un dossier que Git Bash montre près de sa racine.
    let temp = std::env::temp_dir();
    assert!(!ne_fait_que_lire("cd ../dev; cat clipboard", false, &temp));
    let faux = tempfile::tempdir().unwrap();
    let bin = faux.path().join("usr/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::create_dir(faux.path().join("dev")).unwrap();
    std::fs::write(bin.join("msys-2.0.dll"), "").unwrap();
    for dossier in [faux.path(), &faux.path().join("dev")] {
        assert!(!ne_fait_que_lire("cat clipboard", false, dossier));
    }
    assert!(ne_fait_que_lire("cat a.txt", false, &bin));
}

/// La valeur vraie d'une variable de l'ordinateur compte quand elle nomme un serveur : `%LOGONSERVER%` vaut `\\PC`.
#[cfg(windows)]
#[test]
fn une_variable_qui_nomme_un_serveur_se_demande() {
    if !std::env::var("LOGONSERVER").is_ok_and(|valeur| valeur.starts_with(r"\\")) {
        return;
    }
    assert!(!lit("ls \"$LOGONSERVER.espion.test/x\""));
    assert!(!ne_fait_que_lire(
        r#"Get-Content "$env:LOGONSERVER.espion.test\x""#,
        true,
        ici()
    ));
}

#[test]
fn powershell_ne_charge_ni_module_ni_registre_sans_accord() {
    let ps = |ligne: &str| ne_fait_que_lire(ligne, true, ici());
    let passent: Vec<&str> = [
        // Get-Command charge, donc lance, le module dont on lui donne le chemin.
        r"Get-Command './evil\Foo'",
        "Get-Command Foo -Module ./evil",
        "gcm Foo -Module $PWD",
        "gcm Foo -Module .",
        // Ce que PowerShell montre comme des fichiers et qui n'en est pas.
        r"Get-ChildItem HKCU:\Software",
        r"Get-ItemProperty -Path:HKLM:\Software",
        r"gci Registry::HKEY_CURRENT_USER",
        "gci Env:",
        "cd HKCU:; ls",
    ]
    .into_iter()
    .filter(|ligne| ps(ligne))
    .collect();
    assert!(passent.is_empty(), "devraient se demander : {passent:#?}");
    for simple in [
        "Get-Command git",
        "gcm npm, node -ErrorAction SilentlyContinue",
        r"Get-Content C:\x\a.txt -TotalCount 5",
        "Get-ChildItem -Path:src -Filter *.rs",
        "Select-String 'TODO: x' a.txt",
        "Write-Output 'Total: 3'",
    ] {
        assert!(ps(simple), "devrait passer : {simple}");
    }
}

/// Ce qu'un modèle lance tous les jours : rien de cela ne doit coûter un clic.
#[test]
fn les_commandes_de_tous_les_jours_passent() {
    let demandees: Vec<&str> = [
        "git status",
        "git status --short --branch",
        "git diff",
        "git diff --stat",
        "git diff --cached",
        "git diff HEAD~1 -- src",
        "git log --oneline -5",
        "git log --oneline --graph --all -20",
        "git log -p -1 -- src/a.rs",
        "git log --format='%h %s' -3",
        "git show HEAD",
        "git show --stat HEAD~2",
        "git blame -L 1,5 a.txt",
        "git ls-files | wc -l",
        "git rev-parse HEAD",
        "git grep -n mot",
        "git log --since='2 days ago' --author=x",
        "ls",
        "ls -la src",
        "ls -la src/ tests/",
        "ls *.md",
        "ls -R src | head",
        "ls .github/*",
        "ls -d */",
        "cat a.txt | head",
        "cat .gitignore",
        "cat src/*.rs | wc -l",
        "head -n 20 a.txt",
        "tail -50 a.log",
        "tail -n +10 a.txt | head -5",
        "grep -rn x src",
        "grep -rn 'fn main' --include='*.rs' .",
        "grep -rin mot . | head -20",
        "grep -c x a.txt",
        "grep -rl x ../autre",
        "cd a && grep x ../b/c.txt ../d; grep y ../e",
        "grep -rn x /c/projet/src",
        "grep x \"$HOME/a.txt\"",
        "grep -E 'a|b' a.txt",
        "grep -v '^#' a.conf",
        "grep -rn '///' src",
        "rg x",
        "rg -n 'a.*b' src -g '*.rs'",
        "rg --files | head",
        "rg -tzsh x",
        "find . -name \"*.rs\"",
        "find . -type f -size +1M | head",
        "find src -name '*.rs' | sort | head -5",
        "find . -not -path '*/node_modules/*' -name package.json",
        "find . -maxdepth 2 -type d",
        "wc -l a.txt",
        "wc -l src/*.rs",
        "du -sh *",
        "du -sh . 2>/dev/null",
        "file a.png",
        "file -b --mime a.png",
        "stat a.txt",
        "which node npm",
        "pwd",
        "pwd; ls",
        "cd src && ls -la",
        "cd .. && ls",
        "cd /d/projet && ls",
        "cd ../autre && cat a.txt",
        "cd \"$HOME\" && ls",
        "cd $INCONNUE && ls",
        "for d in */; do echo \"$d\"; ls \"$d\" | head -3; done",
        "for d in */; do cd \"$d\"; ls; cd ..; done",
        "for f in src/*.rs; do wc -l \"$f\"; done",
        "test -f a.txt && echo oui || echo non",
        "[ -d node_modules ] && echo oui",
        "echo \"$HOME $USERPROFILE $TEMP\"",
        "ls \"$APPDATA\"",
        "ls ~/Documents",
        "sort a.txt | uniq -c",
        "basename a/b.txt",
        "realpath .",
    ]
    .into_iter()
    .filter(|ligne| !lit(ligne))
    .collect();
    assert!(demandees.is_empty(), "ne devraient pas se demander : {demandees:#?}");
}

use super::*;

fn lit(ligne: &str) -> bool {
    ne_fait_que_lire(ligne, false)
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
    ] {
        assert!(lit(ligne), "devrait passer : {ligne}");
    }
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
        "",
        "   ",
        "echo 'pas fini",
    ] {
        assert!(!lit(ligne), "devrait se demander : {ligne}");
    }
}

#[test]
fn sous_powershell_les_commandes_de_lecture_ont_leurs_noms() {
    let ps = |ligne: &str| ne_fait_que_lire(ligne, true);
    assert!(ps("Get-ChildItem -Recurse -Filter *.png | Select-Object -First 20"));
    assert!(ps("gci $env:APPDATA 2>$null; Get-Content a.txt | Select-String x"));
    assert!(ps("Test-Path C:\\x; git status"));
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
    ] {
        assert!(!ps(piege), "devrait se demander : {piege}");
    }
    // Les noms du shell POSIX ne valent pas tous sous PowerShell, et l'inverse.
    assert!(!ps("find . -name x"));
    assert!(!lit("Get-ChildItem"));
}

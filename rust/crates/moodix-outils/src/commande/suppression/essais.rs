use super::peut_effacer;

fn verifier(powershell: bool, attendu: bool, lignes: &[&str]) {
    for ligne in lignes {
        assert_eq!(peut_effacer(ligne, powershell), attendu, "{ligne}");
    }
}

#[test]
fn ce_qui_efface_se_voit_ou_qu_il_soit_dans_la_ligne() {
    verifier(
        false,
        true,
        &[
            "rm notes.txt",
            "rm -rf build && npm run build",
            "cd build; rmdir vide",
            "ls | xargs -n 1 rm",
            "find . -name '*.tmp' | xargs -I {} rm {}",
            "find . -name '*.tmp' -delete",
            "find . -name '*.tmp' -exec rm {} \\;",
            "for f in *.log; do rm \"$f\"; done",
            "if [ -f a ]; then rm a; fi",
            "sudo -u moi rm a",
            "TMP=/x rm -r a",
            "/usr/bin/rm a",
            "\\rm a",
            "(cd a && rm b)",
            "echo $(rm a)",
            "echo `rm a`",
            "{ rm a; }",
            "make 2>&1 && rm a",
            "bash -lc 'cd a && rm b'",
            "cmd //c del a.txt",
            "powershell -NoProfile -Command \"Remove-Item a\"",
            "git clean -fd",
            "git -C depot clean -fdx",
            "git rm vieux.txt",
            "npx rimraf dist",
            "rsync -a --delete a/ b/",
            "cat <<FIN > a\nun texte\nFIN\nrm b",
            "rm \\\n  a",
        ],
    );
    verifier(
        true,
        true,
        &[
            "Remove-Item a.txt",
            "remove-item -Recurse -Force .\\build",
            "del a.txt",
            "erase a.txt",
            "rd vide",
            "ri a",
            "rm a",
            "rmdir a",
            "Get-ChildItem *.tmp | Remove-Item",
            "Get-ChildItem *.tmp | ForEach-Object { Remove-Item $_ }",
            "gci | %{ ri $_ }",
            "if (Test-Path a) { Remove-Item a }",
            "Write-Output \"C:\\dossier\\\"; rm a",
            "cmd /c \"rd /s /q build\"",
            "robocopy a b /MIR",
            "git clean -fd",
            "$t = @'\nun texte\n'@\nRemove-Item a",
        ],
    );
}

#[test]
fn dans_le_doute_ou_sans_rien_effacer_rien_n_est_dit() {
    verifier(
        false,
        false,
        &[
            "",
            "ls -la",
            "echo rm a",
            "echo 'rm -rf /'",
            "echo \"on fait ; rm a\"",
            "grep -rn rm src",
            "git commit -m \"rm: retire a\"",
            "git clean -n",
            "git clean -fdn",
            "git rm --cached a",
            "git status",
            "docker run --rm image",
            "npm run rm",
            "mkdir rm",
            "cat rm",
            "# rm a",
            "ls # puis rm a",
            "python nettoyer.py",
            "cat <<'FIN' > notes.md\nrm -rf build\nFIN",
            "cat <<-FIN > notes.md\nrm a\n\tFIN",
            "cat > rm",
            "x=(rm b)",
            "echo $(date) rm a",
            "echo \"pas fermé ; rm a",
            "del a.txt",
        ],
    );
    verifier(
        true,
        false,
        &[
            "Get-ChildItem",
            "Remove-Item a -WhatIf",
            "Remove-Item Env:\\ESSAI",
            "Remove-Variable x",
            "Write-Output 'rm a'",
            "\"rm\"",
            "@'\nrm a\n'@ | Set-Content a.sh",
            "Get-Content rm",
            "$x = 'del a'",
            "npm run del",
        ],
    );
}

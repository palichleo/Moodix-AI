@echo off
rem Ce dossier etait celui d'une ancienne version. Ses sources ont ete mises a jour ; Axolithe s'installe a part.
setlocal
chcp 65001 >nul
echo.
echo   Axolithe, ce programme sous son nouveau nom, s’installe maintenant avec son installeur.
echo.
echo   Vos conversations, vos créations et vos modèles sont toujours dans ce dossier.
echo   L’installeur les retrouve et les reprend. Il ne modifie rien ici.
echo   S’il ne trouve pas ce dossier tout seul : « Modifier », puis « Localiser » à la ligne « Ancienne version ».
echo.
echo   Pour garder l’ancienne version ici : git fetch --tags, puis git checkout v0.6.947
echo.
echo   "%~dp0"
echo.
echo   La page de téléchargement s’ouvre : https://github.com/palichleo/Moodix-AI/releases/latest
echo.
if not defined AXOLITHE_ESSAI start "" "https://github.com/palichleo/Moodix-AI/releases/latest"
if not defined AXOLITHE_ESSAI pause
exit /b 0

@echo off
rem Ce dossier etait celui de l'ancien Moodix. Ses sources ont ete mises a jour ; le nouveau Moodix s'installe a part.
setlocal
chcp 65001 >nul
echo.
echo   Moodix a changé : il s’installe maintenant avec son installeur.
echo.
echo   Vos conversations, vos créations et vos modèles sont toujours dans ce dossier.
echo   L’installeur les retrouve et les reprend. Il ne modifie rien ici.
echo   S’il ne trouve pas ce dossier tout seul : « Changer », puis « Ancien Moodix ».
echo.
echo   Pour garder l’ancien Moodix ici : git fetch --tags, puis git checkout v0.6.947
echo.
echo   "%~dp0"
echo.
echo   La page de téléchargement s’ouvre : https://github.com/palichleo/Moodix-AI/releases/latest
echo.
if not defined MOODIX_ESSAI start "" "https://github.com/palichleo/Moodix-AI/releases/latest"
if not defined MOODIX_ESSAI pause
exit /b 0

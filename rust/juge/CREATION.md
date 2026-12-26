# Les anciens essais de la création, un par un

Pour chaque essai de `tests/tool-runtime.mjs`, `tests/native-tool-runtime.mjs`, `tests/tool-proposals.mjs`,
`tests/proposal-start.mjs`, `tests/image-series.mjs`, `tests/duration.mjs`, `tests/continuation-resolution.mjs`,
`tests/camera.mjs` et `tests/generation-service.mjs` : où son comportement est vérifié en Rust, ou porté le 15/12
pendant cette relecture, ou pourquoi il est sans objet. « Dans le code, sans essai » veut dire : la règle est portée
(la fonction est nommée), mais aucun essai Rust ne la vérifie à part ; c'est la liste de ce qu'il reste à couvrir.

Abréviations :
- **Grille** : `rust/outils/comparer-creation.mjs` (le travail reçu par le moteur, la proposition montrée et la fiche de
  la prise rangée, ancien contre nouveau au caractère près), suivie du cas.
- **Suites** : le même outil, des suites d'étapes sur une même proposition (la demande, des changements sur sa carte,
  « Générer », « Relancer », « Modifier », « Refaire »), comparées après chaque étape, suivies du nom de la suite.
- **creation.rs** : `axolithe-create/tests/creation.rs` ; **cloud_et_creation.rs**, **distant_*.rs** : même dossier.
- **Juge** : le scénario `creation` du juge (`rust/juge/scenarios/creation.mjs`), les deux serveurs comparés.
- **Porté** : essai écrit pendant cette relecture (dans creation.rs sauf mention).

## tests/tool-runtime.mjs (37)

| Ancien essai | Où en Rust |
|---|---|
| native deltas assemble tool arguments; text never becomes a tool | Sans objet ici : la lecture du flux du modèle est la boucle (étape 6, `axolithe-boucle`). |
| approval pins workflow, is consumed once, and enforces a turn limit | creation.rs `deux_acceptations_de_la_meme_proposition_n_en_lancent_qu_une` (consommée une fois) ; l'empreinte : `preparer_le_travail` et `creer` (dans le code, sans essai) ; la limite : cloud_et_creation.rs (cloud), dans le code pour les locales (`execution.rs`, `demande.rs`). |
| a failed GPU release keeps the LLM stopped and records the error | creation.rs `reprendre_la_carte_lache_par_la_page_va_au_bout` (libération ratée : `blocked`, l'erreur dite, la place tenue). |
| concurrent execute claims one approval before asynchronous preflight | creation.rs `deux_acceptations_de_la_meme_proposition_n_en_lancent_qu_une`. |
| a workflow changed during the engine status check never reaches execution | Dans le code (`creer` relit l'empreinte avant le moteur), sans essai. |
| a chat image reference is uploaded once and reaches the job as a staged path | Grille (« image, une référence », « sujets » : le chemin de copie) ; une copie par adresse : `travail_du_moteur` (`envoyees`), sans essai à part. |
| unconfirmed cleanup blocks execution until explicit recovery succeeds | creation.rs `reprendre_la_carte_lache_par_la_page_va_au_bout` (refus pendant `blocked`, puis libre). |
| (0.6.456) the card held after a take that failed: the page finds why | creation.rs `reprendre_la_carte_lache_par_la_page_va_au_bout` (l'erreur dans l'état, `blocked`). |
| forgetting one conversation invalidates only its pending calls and completed job | creation.rs `la_prise_est_rangee_meme_si_sa_conversation_est_partie`, **porté** `une_creation_d_une_conversation_effacee_ne_se_relance_plus`. |
| cancel targets the owned request and cannot abort another job | Dans le code (`Createur::arreter` : `PlusLaTacheCourante`) ; le cloud : distant_creations.rs `un_arret_vise_une_seule_creation_cloud`. |
| closing waits for explicit GPU recovery and rejects any later execution | creation.rs `une_acceptation_lachee_par_la_page_va_au_bout_et_rend_la_carte` (`fermer` finit) ; le refus après fermeture : `ouvert()`, sans essai. |
| GPU recovery cannot turn a failed generation into a successful image | Dans le code (`reprendre_la_carte` reprend `erreur_de_creation`), sans essai. |
| a gallery disk write failure keeps generated originals linked in session memory | Dans le code (`ranger` : réessai sans l'historique, avertissement), sans essai. |
| cancelling while global approval is saved never unloads the language model | **Porté** `arreter_avant_la_carte_ne_decharge_jamais_le_modele_de_chat` (défaut trouvé et corrigé). |
| cancelling a pending approval releases its reference copies and prevents later execution | Dans le code (`arreter` retire la proposition ; les copies ne se font qu'à l'acceptation), sans essai. |
| an active resource is passed as its original file, and deactivating it before execution keeps the model loaded | Grille (références) ; `verifier_les_references` avant la carte, sans essai à part. |
| a verb with no matching workflow explains which inputs are available | `axolithe-agent::catalogue` (route), juge `creation`. |
| an image the user named and a proposal leaves out is said on it, until it is given | Suites (« nommée : … » : la note et `cited` à travers prompt, image ajoutée puis retirée, modèle changé) ; « jusqu’à ce qu’elle soit donnée » : non (aucune référence dans le projet factice). |
| a workflow that takes no image says so of the image the user named | Suites (« nommée : par un modèle qui ne prend pas d’image »). |
| (0.6.208) an image named and left out keeps its number | Suites (« nommée : … » : `reference` gardé dans `cited.left`). |
| (0.6.209) an image named and left out comes with a picture of it | Dans le code (`Monde::apercu`), sans essai. |
| between two images of a series the chat model stays out and the generator keeps its models | **Porté** `l_image_suivante_d_une_serie_attend_le_modele_de_chat_qui_revient` (hors de la carte entre deux images). |
| a series that stops before its last image gives the chat model back at once | Dans le code (`finir_serie`, `arreter`, `devoir`) ; le minuteur : essai ci-dessus ; l'échec et la page : sans essai. |
| a page gone in the middle of a series does not leave the application without its chat model | **Porté** (même essai : le minuteur ramène le modèle). |
| a take asked in the Bobine keeps its place there | Dans le code (`prises::place_en_bobine`, fiche `bobine`), sans essai. |
| a series made in the Studio or with a remote chat model keeps its hand-back: nothing is owed | creation.rs `une_serie_propose_ses_images_une_a_une` (Studio, rien de dû). |
| each image in a Studio series keeps its manual workflow permissions | Dans le code (`Serie::a_la_main`), sans essai. |
| a failed creation made again by itself is no longer an image of its series | **Porté** `relancer_une_image_de_serie_ratee_la_fait_seule_et_modifier_attend_generer`. |
| (0.6.558) « Modifier la proposition » of a failed take waits for « Générer » | **Porté** (même essai). |
| a call gets an identifier of its own in its conversation (0.6.87) | **Porté** (même essai : un appel neuf) ; le cas des messages : `demande.rs` (`dans_les_messages`), sans essai. |
| a call gets an identifier of its own against the takes of its conversation (0.6.88) | Suites : chaque nouvelle demande d’un cas reprend l’identifiant d’une prise déjà faite, et en reçoit un neuf. |
| a proposal changed on its card is kept when what it says of a named image cannot be read (0.6.310) | Dans le code (`revision.rs`), sans essai. |
| a creation stopped while the engine is checked is said stopped (0.6.314) | **Porté** `arretee_pendant_la_verification_du_moteur_est_dite_arretee`. |
| a take the history could not keep is said by what it is (0.6.402) | Dans le code (`ranger`), sans essai. |
| a creation of a conversation erased cannot be made again from a page left open (0.6.403) | **Porté** `une_creation_d_une_conversation_effacee_ne_se_relance_plus`. |
| the runner reports model loading, video and sound decoding, and saving | `etapes.rs` `une_etape_se_dit_en_mots`, `axolithe-engines` `progression.rs`. |

## tests/native-tool-runtime.mjs (16)

| Ancien essai | Où en Rust |
|---|---|
| native immutable job keeps random seed through authorization and GPU handoff | Grille (graines) ; creation.rs `une_image_faite_est_rangee_meme_la_page_fermee`. |
| a seed named by the user reaches the job instead of a drawn one | creation.rs `une_image_faite_est_rangee_meme_la_page_fermee` (graine 42 au moteur). |
| the record of a take says when its seed was named | creation.rs (même essai : `seed_given`). |
| (0.6.624) the versions asked together in the Studio keep their request | Dans le code (`fiche_sans_sorties` : `versions`), sans essai. |
| the time of a take is counted by the server from the go to its file written (0.6.93) | creation.rs (même essai : `generation_time.total_ms`) ; repris au lancement : `une_prise_faite_quand_le_serveur_est_tue_est_retrouvee_au_lancement`. |
| native video approval shows the resolved fixed stage and cannot use global image authorization | Grille (vidéos : profil montré) ; **porté** `un_son_et_une_video_demandent_chacun_leur_confirmation`. |
| native continuation stages the original video instead of a sampled image | Grille (« suite », « suite 6 s »). |
| draft promotion retains seed and writable choices while final profile remains reviewable | Suites (« brouillon promu », « … : appel invalide », « … par Axolithe », « brouillon d’une suite, promu », « styles : brouillon promu » : graine, durée, LoRA repris, version finale tenue, puis « Relancer » et « Refaire »). |
| an enhanced prompt is kept with the image, and only when enhancement ran | Dans le code (`ranger` : `utilise` seulement avec `expandPrompt`), sans essai. |
| an image attached in the chat is upscaled from the file the user gave | Suites (« jointe : agrandie ») ; « Refaire » d’une telle prise : **corrigé** (défaut de l’ancien code, PORTAGE.md), creation.rs `refaire_une_prise_partie_d_une_image_jointe_reprend_son_original`. |
| a source the worker refuses fails before the chat model is unloaded, and its staged copy is removed | Dans le code (`verifier` du moteur dans `preparer_le_travail`, `liberer_les_copies`), sans essai. |
| a sound is always confirmed with its token, runs as audio and is saved as audio | **Porté** `un_son_et_une_video_demandent_chacun_leur_confirmation` ; grille (son). |
| a character replaced in a video runs by itself like the other videos, unless the user asked to confirm each | Dans le code (`part_seule`), sans essai. |
| a video made in another conversation of the project is continued from its own conversation | Suites (« autre conversation : … » : suite, d’Axolithe, agrandie puis suite, ajoutée sur la carte). |
| a generation the card has no memory for fails in the user's words, the chat model given back | `axolithe-engines` `echec.rs` (les mots) ; le modèle rendu : `rendre_apres`, sans essai. |
| (0.6.612) « Refaire »: the same creation from its own record, a new seed | `axolithe-agent::passages::refaire` (3 essais) ; le chemin du créateur : juge `creation`. |

## tests/tool-proposals.mjs (42)

| Ancien essai | Où en Rust |
|---|---|
| the call the schema of create_video demands promotes a draft | Suites (« brouillon promu… »). |
| the card of a continuation by LTX 2.5 shows and takes what the model may pass | Grille (« suite ») ; `axolithe-agent::catalogue`. |
| inputs a family does not combine are refused on the card, and held greyed (MiniMax) | Suites (« ajout : ensemble refusé (MiniMax) », « modèle : image de début tenue et grisée », « … grisée puis remise »). |
| an input changes role under the name of the slot or of the verb's role | Suites (« rôles : … » : `start_image`, `start`, `end`, `msr_image`, deux à la fois, plus de place, index absent). |
| a clip upscaled or smoothed in its own conversation is traced back to its original | Suites (« origine : … », « suite : d’une vidéo agrandie faite ici »). |
| a length the model made up is dropped when the only numbers name a reference, a take or a format | `axolithe-agent::longueur` (`ce_qui_nomme_n_est_pas_une_longueur`). |
| the format of a clip follows the image it starts from | Grille (« image de début »). |
| an image joined to the message, given the role of first frame on the proposal, gives the clip its format | Suites (« jointe : sujet devenu image de début, le format la suit »). |
| the lengths told to the model before a continuation are those a continuation adds | Grille (« suite 6 s ») ; `axolithe-agent::catalogue` (`lengths`). |
| a frame only means something for a video: an image reference named with one is passed as its file | Dans le code (`entrees::images_fixes`), sans essai. |
| the record of an upscale or a smoothing keeps the size, the rate and the frame count the engine reports | Grille (« upscale », « interpolate » : la fiche) ; `ranger` (`faits`). |
| a seed typed on a proposal stays the user's through the changes that follow | Grille (« taille changée » garde la graine) ; `seed_given` (`changes`). |
| the LoRAs of the user shown with a proposal go with it | Grille (« LoRA ») ; `styles.rs` (`les_notes_des_styles`). |
| an image made from another keeps its format | Grille (« image à modifier »). |
| the last image of a video take starts a new clip: read once, kept as a reference | Le refus quand elle ne se lit pas : suites (« suite : de l’image d’une vidéo faite ») ; l’image lue et gardée : `image_fixe.rs` ; le reste sans essai. |
| a first or last image in every role that takes an image | Grille (« début et fin ») ; le reste dans le code. |
| a frame named on an image is the image itself; a picture that cannot be read is said before | Suites (« image d’une image : elle-même », un `frame` inconnu refusé) ; l’image illisible : sans essai. |
| a creation asked in the Chat is made with the LoRAs saved for its model; never one asked in the Studio | Suites (« gardés : … » : ceux du modèle choisi sur la carte, jamais ceux de l’autre ; jamais pour une suite ; retirés à la main) ; « jamais dans le Studio » : le drapeau de l’appelant (`gardes`). |
| every image of a series asked in the Chat has the LoRAs saved for its model | Dans le code (`Serie::styles`), sans essai. |
| a LoRA saved for a model whose file is gone is left out, and the proposal says which | `styles.rs` (`les_notes_des_styles`). |
| a draft promoted to its final keeps the LoRAs of the user | Suites (« styles : brouillon promu »). |
| a length asked in seconds is counted at the rate of the profile the clip is made with | Grille (« 16:9 et 5 s », « 9:16 et 30 s ») ; `axolithe-models` (`le_resolveur…`). |
| Krea 2: the denoise passed with an image to modify stays from 0.6 to 0.7 | `axolithe-models` `le_debruitage_de_krea_ne_vaut_qu_avec_une_image_a_modifier` ; grille (« image à modifier »). |
| a continuation the user did not ask for, of a take that cannot be made again, is sent back (0.6.113) | `axolithe-agent::suite` (`suite_non_demandee`) ; le renvoi : suites (« suite non demandée : d’une image »). |
| a continuation nobody asked for is proposed as the new video it stands for (0.6.114) | Suites (« suite non demandée : une nouvelle vidéo » : puis modèle changé, relancée, refaite ; « suite demandée »). |
| (0.6.211) the camera chosen in the Studio: its sentence after the prompt of the job | Grille (« caméra ») ; `camera.rs` (`la_phrase_suit_le_prompt`). |
| (0.6.521) the angle of an image set on the ball of the Studio | Grille (« angle ») ; `camera.rs` (`l_angle_d_une_image`). |
| the model of a video of Axolithe chosen in its card: what it does not take stays greyed (0.6.476) | Suites (« modèle : … », et ~150 suites tirées d’Axolithe). |
| the × of the card takes an image out of it (0.6.476) | Suites (« retrait : de chaque façon », « … tenue et grisée » : `{ held: n }`). |
| a model of the card that is not on this computer: its download offered (0.6.476) | Suites, monde « manque » (« télécharger : … » : l’offre, puis un autre modèle, « Relancer », « Refaire »). |
| (0.6.479) a model of the card lacking only the engine | Suites, monde « manque » (pi H3 n’attend que son moteur). |
| a model the card cannot take is refused in its words, the proposal kept (0.6.476) | Suites (Wan 2.2 sans image de début, sans la carte qu’il faut ; la proposition reste et se change encore). |
| an image of Axolithe whose model does not take every image given: said in its notes and its record | Grille (« Axolithe · image, une référence » : notes et `routing_notes`). |
| a video of Axolithe is made by LTX 2.5, never by MiniMax H3 Omni in its place (0.6.493) | Grille (« Axolithe · vidéo… », cinq cas). |
| what no model here takes whole is proposed, not refused in the words of the router (0.6.493) | Grille (« Axolithe · vidéo, sujets ») ; le téléchargement : sans essai. |
| a proposal whose card downloads a model waits for its files, then is made for it; else it expires | L’offre et la proposition qui attend : suites (monde « manque ») ; faite pour lui quand les fichiers sont là (`foreseen`) ; elle n'expire plus. |
| the length, the seed and the version chosen on the card stay through the changes of its model | Suites (« modèle : graine, version, durée gardées », « … durée choisie sur la carte », « … sans version (Wan 2.2) puis avec »). |
| a model greyed in the list of the card is never the one the bubble of an input says to choose | `axolithe-agent::catalogue` (`leftWhy`), sans essai à part. |
| (0.6.549) the maquette of the Studio: asked by hand, its guide given first, read by the job | `axolithe-server/tests/creation.rs` `la_maquette_dit_ce_qui_lui_manque_et_refuse_en_mots`, `axolithe-agent::passages::maquette` (6) ; le guide lu par le travail : `travail_du_moteur`, sans essai. |
| (0.6.690) the « Toujours » of the Distribution, before the camera, kept beside the prompt | Grille (« distribution ») ; `distribution.rs` (2). |
| (0.6.697) the optional width and height of Qwen-Image-Edit: by hand only | Grille (Qwen-Image-Edit, « taille changée ») ; `axolithe-models` (`un_reglage_laisse_a_l_assistant…`). |
| (0.6.697) an optional input is checked when the workflow is read | `axolithe-models` (`un_schema_refuse_l_inconnu_et_tient_les_bornes_de_la_famille`). |

## tests/proposal-start.mjs (6)

| Ancien essai | Où en Rust |
|---|---|
| a series of images waits for « Générer » when images wait; once begun, it follows | creation.rs `une_serie_propose_ses_images_une_a_une` (`autoAllow` de la deuxième). |
| a series starts by itself when images do, as one image does | Dans le code (`part_seule`, `Depart`), sans essai. |
| an image starts by itself only as the settings say when it runs, never on the word of the page | Dans le code (`accepter` relit les réglages), sans essai. |
| a video starts by itself with its token as « vidéos seules » says, unless the application holds it | **Porté** `un_son_et_une_video_demandent_chacun_leur_confirmation` (« vidéos seules » éteint : refusée sans jeton). |
| « Arrêter » stops the engine at once, and the series of the image being made with it | **Porté** `arreter_une_image_arrete_sa_serie`. |
| (0.6.554) a stop after the end, the card still held, leaves the series as it is | Dans le code (`arreter` : série retirée seulement en cours), sans essai. |

## tests/image-series.mjs (9)

| Ancien essai | Où en Rust |
|---|---|
| create_image takes the prompts of the other images (series) | Grille (« série (première) ») ; la définition de l'outil : `axolithe-agent` (étape 6). |
| several images in one call: the first proposed at once, the others one after another | creation.rs `une_serie_propose_ses_images_une_a_une`. |
| a series is only for images, of 1 to 19 prompts after the first, each a text | Dans le code (`serie_de`), sans essai. |
| the first image listed again at the head of the others is made once (0.6.91) | Dans le code (`serie_de`), sans essai. |
| a call of twenty prompts fits in the stream and in the history | Sans objet ici : le flux et l'historique (étapes 2 et 6). |
| the largest call the tool allows is not cut in its stream, nor refused when read again | Idem. |
| the images of a series one after another, then one result for the call | La boucle (étape 6) : le résultat d'un appel. |
| its last image made, then the chat model not back on the card: every image counted (0.6.99) | La boucle (étape 6). |
| a series stops at an image refused or failed; stopped by the user, the call says what was made | **Porté** `arreter_une_image_arrete_sa_serie` (côté créateur) ; ce que dit l'appel : la boucle. |

## tests/duration.mjs (12)

| Ancien essai | Où en Rust |
|---|---|
| a requested length becomes the closest frame count the workflow allows | Grille (durées de chaque vidéo) ; `axolithe-models` (résolveur). |
| the model asks for seconds; the router picks frames and says when it rounded | Grille (« Axolithe · vidéo, 7 s » : notes). |
| (0.6.461) a film asked of one clip: the card says where a film is made | `axolithe-agent::catalogue` (étape 6, la définition des outils). |
| (0.6.943) the length said of a clip is that of the model the video goes to | Idem. |
| a locked clip length keeps the workflow's value and tells the model | Grille (« 9:16 et 30 s » sur les modèles à durée fixe). |
| a length the model chose outlives the draft and final profiles | Grille (« version finale » après une durée). |
| without a chosen length, a continuation adds one profile-length clip | Grille (« suite »). |
| without a length, a draft is the standard clip, not the short one of its profile | Grille (« texte seul » des vidéos). |
| a clip length the model made up is recognised: nobody spoke of a length | `axolithe-agent::longueur` (3). |
| the numbers of a list of takes or of references are no length (0.6.306) | `axolithe-agent::longueur` (`ce_qui_nomme_n_est_pas_une_longueur`). |
| a length said right after the name of a model is kept (0.6.307) | Idem (`une_longueur_dite_par_le_modele…`). |
| a workflow whose clips are all shorter than what a continuation renders again says so (0.6.404) | `axolithe-agent::catalogue` (`lengths`), sans essai à part. |

## tests/continuation-resolution.mjs (15)

| Ancien essai | Où en Rust |
|---|---|
| a continuation stays in the workflow, or the model family, that made its source | Grille (« suite », « Axolithe · suite »). |
| a continuation is generated at its source size, whatever the draft/final profile | Grille (« suite » : taille de la source). |
| the approval card shows the source size and the job carries it | Grille (proposition et travail). |
| the user revises a proposal in place: own values, same seed, size still locked to the source | Suites (« suite : rien à la fin, la vidéo reste », « autre conversation : suite »). |
| extending an upscaled then smoothed video continues the clip it was made from | Suites (« origine : agrandie puis adoucie »). |
| a slow-motion video is its own source; a frame rate the model cannot join is refused | L’origine retrouvée : suites (« origine : adoucie… ») ; la cadence refusée : sans essai (le moteur factice ne dit pas de cadence). |
| a continuation also takes subject references, never a first or last frame | Suites (« suite : rien à la fin, la vidéo reste »). |
| the next shot of a final video is final too, unless the model says otherwise | Suites (« suite : d’une vidéo faite ici, en version finale »). |
| the user gives an input another role: a subject reference becomes the first frame, its LoRA goes | Suites (« rôles : sujets en début puis fin », « vidéo : images déplacées, puis refaite » : le LoRA des sujets part). |
| an image put in a case of the card joins the proposal | Suites (« ajout : chaque case, puis remplacée », et les suites tirées). |
| a size the workflow sets takes the format of the image the video starts from | Grille (« image de début »). |
| an image to modify gives Krea 2 its format among the sizes of Krea 2 (0.6.92) | Grille (« image à modifier » de Krea 2). |
| a proposal follows its start image, the format the model names, and keeps it across versions | Grille (« image de début », « version finale »). |
| video tools offer a picture format when the workflow sets its own size, never for a continuation | `axolithe-agent::catalogue`, sans essai à part. |
| a continuation asked by hand may arrive on an end image, in the slot of LTX 2.5 (0.6.152) | Suites (« suite à la main, avec une image de fin »). |

## tests/camera.mjs (6)

| Ancien essai | Où en Rust |
|---|---|
| each movement of the camera has its fixed sentence, at each speed | `axolithe-agent::camera` (`la_phrase_suit_le_prompt`) ; grille (« caméra »). |
| a choice of camera is of the list or is none; the page of a take names it in French | `axolithe-agent::camera` ; le nom en français : la page. |
| (0.6.212) an orbit and a crane are greyed with why | `axolithe-agent::camera` (`un_mouvement_gris_n_est_pas_choisi_mais_reste_fait`). |
| the sentence goes after the prompt, which ends its own sentence first | `axolithe-agent::camera` (`la_phrase_suit_le_prompt`). |
| the camera is taken by LTX 2.5, Wan 2.2 and MiniMax H3 for a new video | Grille (« caméra » sur chaque vidéo). |
| (0.6.222) the camera a model reads itself: its two settings | `axolithe-agent::camera`, sans essai à part. |

## tests/generation-service.mjs (20)

| Ancien essai | Où en Rust |
|---|---|
| checkpoint directory defaults to this installation, custom paths persist, old settings still load | `axolithe-create::reglages` (`les_reglages_de_la_generation_se_verifient_comme_avant`) ; `axolithe-server/tests/creation.rs` (`les_reglages_s_enregistrent_une_partie_a_la_fois`). |
| VAE and LoRA folder overrides persist, cover audio VAEs and reject invalid paths | Idem ; `axolithe-models` `dossiers.rs`. |
| browse defaults follow the registered folders | `axolithe-models` `dossiers.rs` (`un_composant_est_attendu_dans_le_dossier_de_sa_sorte…`). |
| closing during asynchronous worker setup cannot spawn an orphan after shutdown | `axolithe-engines/tests/moteur_python.rs` (`fermer_pendant_la_poignee_arrete_le_demarrage`). |
| private setup remains visible and cancelling a generation wait does not leave shutdown blocked | `moteur_python.rs` (`une_demande_arretee_dans_la_file_la_quitte`, `la_fermeture_repond_a_tout`). |
| an explicit Python override bypasses private installation and receives app-only caches | `axolithe-engines/tests/environnement_python.rs` (`windows_et_linux_prennent_un_python_et_des_caches_prives`). |
| local generation cannot be switched off any more: a save during the preparation leaves it going | `axolithe-create::reglages` (`enabled` toujours vrai), sans essai de la préparation. |
| environment verification acknowledges startup without holding the settings request open | `environnement_python.rs` (`la_preparation_est_partagee_dit_ou_elle_en_est_et_s_arrete` : la préparation tourne à part, la demande répond). |
| launch reconciles an existing private environment even with generation disabled | `environnement_python.rs` (`un_environnement_d_avant_sert_tel_quel…`, `la_verification_est_faite_une_fois…`). |
| (0.6.479) a model waiting for its engine: switched off, being installed, never installed, stopped | `axolithe-engines` `etat.rs` (2) ; `axolithe-server/tests/catalogue.rs` (`tout_l_etat_de_la_generation…`). |
| (0.6.479) the engine a download prepares: on a new installation only, stopped, then started | Étape 3 (téléchargements) et 4 : `environnement_python.rs` (`la_preparation_est_partagee…`) ; le déclenchement par un téléchargement : sans essai Rust trouvé. |
| (0.6.479) its files here on a new installation: the « Télécharger » of a model prepares the engine | Idem. |
| (0.6.503) the engine being prepared by a download: its models still lack it, read again | `axolithe-server/tests/catalogue.rs` (`tout_l_etat_de_la_generation…`), en partie. |
| (0.6.506) a tokenizer put one level too deep by an older download is mended at start | `axolithe-server/tests/catalogue.rs` (`un_tokenizer_n_est_cherche_que_pour_une_famille_qui_en_a_un`) ; la réparation au lancement : voir PORTAGE.md (étape 3). |
| the engine is told to import its libraries as it starts, unless the user turned that off (0.6.105) | `axolithe-engines` `protocole.rs` (`ready_demande_la_version_1_et_des_capacites`). |
| an engine that imports its libraries as it starts is their check (0.6.110) | `moteur_python.rs` (`une_bibliotheque_qui_ne_s_importe_pas_est_dite`). |
| no NVIDIA card: a family says so with its reason, and again when a creation is asked for | `axolithe-engines` `materiel.rs`, `moteur_python.rs` (`sans_carte_nvidia_ni_sur_un_mac_rien_ne_s_installe`). |
| the folder of each kind of file when none is set apart for it (0.6.131) | `axolithe-models` `dossiers.rs`. |
| a downloaded file the engine does not read is converted by the engine's own Python (0.6.223) | Étape 3 (conversion d'un modèle) : sans essai Rust trouvé. |
| a rejected legacy configuration is retained as is, even with a tokenizer to migrate | `axolithe-create::reglages` (réglages illisibles gardés) ; la migration du tokenizer : abandonnée exprès (PORTAGE.md, « Abandonnés exprès »). |

## Ce que la revue a trouvé

- Défaut trouvé par ces essais et corrigé : « Arrêter » pendant « Toujours » déchargeait le modèle de chat
  (`arreter_avant_la_carte_ne_decharge_jamais_le_modele_de_chat`).
- Le reste des essais portés passe sur le code tel qu'il est.
- Les révisions de la carte (le 15/12, suite de cette relecture) : la grille compare maintenant des **suites** d’étapes
  sur la même proposition (**Suites** ci-dessus : `comparer-creation.mjs`, 94 écrites à la main pour chaque façon de
  changer une proposition, et 520 tirées au hasard, graine fixe, de 2 à 6 révisions, « Générer », « Relancer »,
  « Modifier », « Refaire »). Après chaque étape, la proposition montrée ou le refus et ses mots ; à « Générer », le
  travail reçu par le moteur et la fiche de la prise. Résultat : 726 cas, 4 422 étapes comparées, 4 417 identiques au
  caractère près, 5 écarts voulus (ci-dessous), aucun autre écart.
- Un défaut de l’ancien code trouvé ainsi, non recopié (PORTAGE.md) : « Refaire » d’une prise partie d’une image jointe
  au Chat échouait toujours ; le nouveau code reprend son original.
- Restent sans essai : les images de série (`next`), une référence du projet nommée puis donnée, la cadence d’une suite
  refusée, l’attente des fichiers d’un modèle à télécharger, les aperçus des entrées (aucun dans les mondes factices).

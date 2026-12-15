//! La reprise de l'ancien dossier de Moodix (étape 2). Les règles, fixées ici avant le code :
//!
//! 1. L'ancien dossier n'est jamais modifié : il est lu, rien n'y est écrit, déplacé ni effacé. On peut reprendre
//!    deux fois le même dossier (dans une base neuve) et obtenir la même base.
//! 2. La reprise se fait dans une base neuve, en une transaction : réussie, la base est là ; ratée, il n'y a pas de
//!    base (le fichier en cours est retiré) et l'ancien dossier reste la seule source.
//! 3. Les fiches passent dans la base (conversations, prises, références, bobines, distribution, réglages,
//!    compteurs, corbeilles, journal) ; les médias (sorties, pièces jointes, références, vignettes, sons importés)
//!    sont copiés dans le nouveau dossier des données, jamais déplacés. Un média déjà là, de même empreinte,
//!    n'est pas recopié.
//! 4. Les messages sont repris dans leur forme JSON exacte : ce que l'ancien serveur relisait, le nouveau le
//!    relit à l'identique (clés dans leur ordre, textes au caractère près).
//! 5. Ce qui ne se lit pas (un fichier abîmé, une prise sans fichier) est écarté et compté, jamais deviné : le
//!    rapport de la reprise (table `reprises`) dit combien de chaque chose a été lu, repris, écarté, et pourquoi.
//!    La version précédente d'une conversation illisible (`conversation.json.prev`) est reprise comme
//!    l'ancien serveur l'aurait fait.
//! 6. Les clés d'API et les comptes (`*keys*`, `*account*`, `*token*`) vont dans le coffre du système, jamais
//!    dans la base ; sans coffre, dans le repli décrit par rust/ARCHITECTURE.md (« Clés d'API »), et le rapport
//!    le dit.
//! 7. Les numéros des prises et les compteurs des projets sont gardés tels quels : « PRISE 32 » reste la prise 32.

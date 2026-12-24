//! Réviser : ce que l'utilisateur change sur la carte d'une proposition avant de confirmer (`revise`, `#rechoose`,
//! `#addReference`, `#moveReferences`, `#removeInput`, `#placeInputs`, `#inputsOf` de lib/tool-runtime.mjs). La
//! proposition est faite de nouveau (même graine sauf changée) et remplacée par une nouvelle, avec un nouveau jeton.

mod entrees;
mod modifs;
mod rechoisir;
mod reviser;
mod roles;

pub(crate) use roles::entrees_par_role;
/// Les changements gardés d'une proposition, les derniers.
pub(crate) const MODIFS_MAX: usize = 60;

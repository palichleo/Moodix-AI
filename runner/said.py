"""What a failure of the engine is told as: one French sentence, the file it is about, what can be done.

The engine is written in English and says there what it refuses (« Incompatible LoRA: none of its layers belongs
to this model »); its libraries do the same. Those words went to the screen as they were. They stay what they
are where they are raised, and in the journal of the errors (runner.protocol, `_log_failure`), whole; here is
the only place they are turned into the user's words, as the answer leaves. A message already written for the
user, in French, goes as it is. One nobody foresaw is told as a failure of the engine, never in English.

`about` names the file a check is about: the checks read headers, not paths.
"""

from contextlib import contextmanager
import errno
from pathlib import Path
import re

# The methods whose failure is shown to the user; the others answer the application alone.
SHOWN = ('preflight', 'generate', 'frames', 'assemble', 'make_scene', 'convert')

# What PyTorch and Windows say when the RAM of the computer, or its paging file, has no room left.
RAM_SHORT = ('DefaultCPUAllocator: not enough memory', "DefaultCPUAllocator: can't allocate memory", '(os error 1455)')
RAM_SHORT += ('[WinError 1455]', '[WinError 8]')

# What the card says when it is full: told by the application, which knows the size asked for
# (rust/crates/moodix-engines/src/python/echec.rs reads these words). Left whole.
CARD = re.compile(
    'out of memory|outofmemoryerror|failed to create gpu mapping|device not ready|cudaerrormemoryallocation'
    '|cudacachingallocator',
    re.I,
)

# A sentence written for the user: its letters or its small words are French.
FRENCH = re.compile(r"[àâçéèêîôùû’«]|\b(?:le|la|les|un|une|des|du|est|pas|ce|cette|vous|produit|pour|au)\b", re.I)

QUOTED = re.compile(r"""'[^']*'|"[^"]*"|\b[A-Za-z]:[\\/].*""")


@contextmanager
def about(path):
    """What fails inside is about this file (the innermost one named is kept)."""
    try:
        yield
    except Exception as error:
        if getattr(error, 'about', None) is None:
            error.about = str(path)
        raise


# Which file a refusal is about when nothing named it: what its words are about -> the component of the family.
ROLES = [
    (r'^(?:Incompatible|Unsupported) (?:LTX2\.5 )?(model|textEncoder|vae|audioVae)\b', None),
    (r'VAE|encoder tensor', 'vae'),
    (r'vocoder', 'audioVae'),
    (r'SAM 3\.1 tokenizer', 'segmenterTokenizer'),
    (r'[Tt]okenizer (?:vocabulary|lacks)', 'tokenizer'),
    (r'CLIP', 'clipVision'),
    (r'UMT5|Gemma4|conditioner|[Tt]ext (?:encoder|weight|shape)', 'textEncoder'),
    (r'latent upscaler|Real-ESRGAN', 'upscaler'),
    (r'BiRefNet', 'cutout'),
    (r'MoGe', 'depth'),
    (r'RIFE', 'interpolator'),
    (r'SAM 3', 'segmenter'),
    (r'DINO', 'imageEncoder'),
    (r'Wan 2\.|SCAIL-2|MiniMax-H3|transformer|Transformer|native tensor|TRELLIS|LTX2\.5', 'model'),
]

DAMAGED = 'Le fichier {file} est abîmé ou n’est pas un modèle : téléchargez-le à nouveau, ou choisissez-en un autre.'
UNFIT = 'Le fichier {file} ne convient pas à {family}{role} : choisissez-en un autre.'
OTHER_LORA = 'Le LoRA {file} n’est pas fait pour {family} : retirez-le, ou choisissez-en un autre.'
LOST = 'Le calcul a donné {made} inutilisable, rien n’a été enregistré : réessayez avec une autre graine.'
UNREAD = 'L’image ou la vidéo donnée ne se lit pas : choisissez-en une autre.'
CAMERA = 'Ce mouvement de caméra ne convient pas : modifiez-le, puis réessayez.'
LENGTH = 'Cette durée ne convient pas à {family} : choisissez-en une autre.'
UNWRITTEN = 'La vidéo est calculée, mais son fichier n’a pas pu être écrit : vérifiez la place libre sur le disque.'
ENGINE = 'La création s’est arrêtée sur une erreur du moteur : réessayez, ou redémarrez Moodix.'
FAILED = {
    'convert': 'La conversion s’est arrêtée sur une erreur : réessayez, ou choisissez un autre fichier.',
    'assemble': 'Le film n’a pas pu être assemblé : réessayez, ou redémarrez Moodix.',
    'frames': 'Les images de cette vidéo n’ont pas pu être lues : réessayez, ou redémarrez Moodix.',
    'make_scene': 'La scène n’a pas pu être préparée : réessayez, ou redémarrez Moodix.',
}

# (what the engine says, what the user is told), the first that fits. `{1}`: what the words hold there.
RULES = [
    # LoRAs.
    (
        r'^Unsupported LoRA kind \((\w+)\)',
        'Le LoRA {file} est d’un type que Moodix ne lit pas ({1}) : retirez-le, ou choisissez-en un autre.',
    ),
    (
        r'^Incompatible LoRA|^Invalid LoRA alpha|MSR (?:LoRA pair|LoRA tensors|slot)|(?:Invalid|Unsupported) IC-LoRA',
        OTHER_LORA,
    ),
    (
        r'^Reference videos require',
        'Une vidéo de référence demande son LoRA de guidage (IC-LoRA) : ajoutez-le, ou retirez la vidéo.',
    ),
    (
        r'^An IC-LoRA needs',
        'Un LoRA de guidage (IC-LoRA) demande une vidéo de référence : ajoutez-la, ou retirez le LoRA.',
    ),
    (r'one (?:IC|MSR) ?-?LoRA at a time', '{family} prend un seul LoRA de ce type à la fois : retirez les autres.'),
    (
        r'^MSR references require|requires its learned-slot LoRA',
        'Les images de sujets demandent leur LoRA (MSR) : ajoutez-le, ou retirez ces images.',
    ),
    (r'^Too many LoRAs', 'Trop de LoRA pour {family} : retirez-en.'),
    (r'^Duplicate LoRA', 'Le même LoRA est choisi deux fois : gardez-en un seul.'),
    # What is given: images, videos, sounds.
    (r'not a readable file|Not a video file|no (?:usable )?video stream|no known length', UNREAD),
    (
        r'at most 600 seconds',
        'La vidéo à prolonger doit durer 10 minutes au plus : choisissez-en une plus courte.',
    ),
    (
        r'^Source (?:video|audio) is shorter|^Overlap must be|[Ii]nvalid continuation overlap|continuation overlap must',
        'La vidéo à prolonger est trop courte pour cette suite : choisissez-en une plus longue.',
    ),
    (r'at least two frames', 'La vidéo à fluidifier doit avoir au moins deux images : choisissez-en une autre.'),
    (
        r'would exceed (\d+) fps',
        'La vidéo dépasserait {1} images par seconde : choisissez un multiplicateur plus petit.',
    ),
    (
        r'^The upscaled image would exceed (\d+)',
        'L’image agrandie dépasserait {1} pixels de côté : indiquez un « Plus grand côté de sortie » plus petit.',
    ),
    (
        r'^The upscaled video would exceed (\d+)',
        'La vidéo agrandie dépasserait {1} pixels de côté : indiquez un « Plus grand côté de sortie » plus petit.',
    ),
    (
        r'enlarge more than (\d+) times',
        '{family} n’agrandit pas plus de {1} fois : demandez un agrandissement plus petit.',
    ),
    (r'^Video prompt exceeds', 'Le prompt est trop long pour {family} : raccourcissez-le.'),
    (r'^prompt must not be empty', 'Le prompt est vide : décrivez ce que vous voulez créer.'),
    (r'^Prompt expansion returned no text', 'Le prompt n’a pas pu être enrichi : réessayez, ou créez sans l’enrichir.'),
    (r'start image or source video, not both', 'Donnez une image de début ou une vidéo à prolonger, pas les deux.'),
    (
        r'^Reference videos go with',
        'Une vidéo de référence va avec une image de début ou de fin, pas avec des sujets ni une vidéo à prolonger.',
    ),
    (r'^At most (\d+) reference images', '{family} prend {1} images de sujets au plus : retirez-en.'),
    (
        r'reference images or start/end images',
        'Donnez des images de sujets, ou des images de début et de fin, pas les deux.',
    ),
    (
        r'^A continuation already starts',
        'Une suite part déjà de sa vidéo : retirez l’image de début et l’image de fin.',
    ),
    (r'needs one image of the object', '{family} demande une image de l’objet : ajoutez-la.'),
    (r'needs one start image', '{family} demande une image de début : ajoutez-la.'),
    (r'^SCAIL-2 needs one', '{family} demande une image du personnage et une vidéo à suivre : ajoutez-les.'),
    (r'^Too many references', 'Trop d’images ou de vidéos données à {family} : retirez-en.'),
    (r'^No object is left', 'Aucun objet n’a été trouvé dans cette image : essayez-en une autre.'),
    # Sizes, lengths, camera.
    (
        r'^(?:width|height) must be a multiple of (\d+)|multiples of (\d+)',
        '{family} demande une largeur et une hauteur multiples de {1}.',
    ),
    (r'frames must be|draws (?:4n|5 frames)|generates at 24 fps|segments are 4n', LENGTH),
    (r'[Cc]amera (?:movement|speed|poses|path)|^A camera |^The camera |^A lens |^Unknown easing|^The pivot ', CAMERA),
    (r'has no depth$', 'Le point choisi n’a pas de profondeur : placez-le sur le sujet, puis réessayez.'),
    # The card and the libraries.
    (r'requires (?:a )?CUDA', '{family} demande une carte graphique NVIDIA, et le moteur n’en trouve pas.'),
    (r'^Missing installed|^Missing packages', 'Il manque une bibliothèque au moteur de création : redémarrez Moodix.'),
    # What came out.
    (r'^Non-finite', LOST),
    (r'^(?:Audio mux|Continuation export) failed', UNWRITTEN),
    (
        r'^Film assembly failed',
        'Le film n’a pas pu être écrit : vérifiez la place libre sur le disque, puis réessayez.',
    ),
    # Files.
    (
        r'^Unsupported GGUF|^Not a GGUF',
        'Le fichier GGUF {file} n’est pas d’une version que Moodix lit : choisissez-en un autre.',
    ),
    (
        r'safetensors (?:header|metadata|checkpoint|trailing)|^Duplicate JSON|^Invalid tensor |^Invalid GGUF'
        r'|^Unknown GGUF|^Unexpected end of|deserializing header'
        r'|^Expecting |^Extra data|^Unterminated string|codec can.t decode',
        DAMAGED,
    ),
    (
        r'^Only the pruned',
        'Le modèle {file} est une version complète de {family} : choisissez une version allégée (« pruned »).',
    ),
    (
        r'^Not an? [\w.\- ()]+(?:checkpoint|model|encoder|VAE)|^Missing/incompatible'
        r'|^Missing (?:text|conditioner|transformer|native|MiniMax)|^Incompatible '
        r'|^(?:Unsupported|Unexpected) (?!pipeline|worker|job|size of|reference video|\w+ reference role|SCAIL-2 mode)'
        r'|[Ss]hape mismatch|^Tokenizer vocabulary|tokenizer (?:folder|lacks)|must (?:contain its|hold exactly)'
        r'|^Invalid (?:Gemma4|ConvRot)'
        r'|(?:DINOv[23]|TRELLIS(?:\.2)?) (?:weight|tensors|is written)|^Unknown TRELLIS',
        UNFIT,
    ),
]
RULES = [(re.compile(pattern), told) for pattern, told in RULES]
ROLES = [(re.compile(pattern), role) for pattern, role in ROLES]

MADE = dict(image='une image', video='une vidéo', audio='un son')


def _named(text, given, manifest, params):
    """(the path a refusal is about or None, the component it is or None, whether it is a LoRA)."""
    components = params.get('components') if isinstance(params.get('components'), dict) else {}
    loras = [item for item in params.get('loras') or () if isinstance(item, dict) and item.get('path')]
    if given is None and text.startswith('Unexpected end of ') and not text.endswith(' file'):
        given = text.removeprefix('Unexpected end of ')
    if given is None and 'LoRA' in text:
        # Named by its identity, or the only one there is.
        named = [item['path'] for item in loras if item.get('id') and str(item['id']) in text]
        given = (named or [item['path'] for item in loras if len(loras) == 1] or [None])[0]
        return given, None, True
    if given is not None:
        role = next((name for name, path in components.items() if str(path) == given), None)
        if role is None or 'LoRA' in text:
            return given, None, 'LoRA' in text or any(str(item['path']) == given for item in loras)
        return given, role, False
    for pattern, role in ROLES:
        found = pattern.search(text)
        if found:
            role = role or found.group(1)
            path = components.get(role)
            return (str(path) if path else None), (role if role in (manifest.get('components') or {}) else None), False
    return None, None, False


def _filled(told, found, text, given, manifest, params):
    path, role, lora = _named(text, given, manifest, params)
    if lora and told == UNFIT:
        told = OTHER_LORA
    label = (manifest.get('components') or {}).get(role, {}).get('label') if role else None
    values = dict(
        file=f'« {Path(path).name} »' if path else 'choisi',
        family=manifest.get('label') or 'ce modèle',
        role=f' (« {label} »)' if label else '',
        made=MADE.get(params.get('mediaType'), 'un résultat'),
    )
    held = next((group for group in found.groups() if group), '') if found else ''
    return re.sub(r'\{(\w+)\}', lambda match: held if match[1] == '1' else values[match[1]], told)


def _system(error):
    """What the system refuses: a full disk, a file that is gone or closed to us. None for anything else."""
    if not isinstance(error, OSError) or isinstance(error, (BrokenPipeError, ConnectionError)):
        return None
    if error.errno == errno.ENOSPC or getattr(error, 'winerror', None) in (39, 112):
        return 'Le disque est plein : libérez de la place, puis réessayez.'
    name = f' « {Path(str(error.filename)).name} »' if error.filename else ''
    if isinstance(error, FileNotFoundError):
        return f'Le fichier{name} est introuvable : vérifiez qu’il est toujours à sa place.'
    if isinstance(error, PermissionError):
        return f'Le fichier{name} ne s’ouvre pas : un autre programme s’en sert peut-être.'
    return None


def said(error, method='generate', params=None):
    """What the user is told of `error`, raised by `method` for the job `params`."""
    text = str(error)
    if isinstance(error, MemoryError) or any(mark in text for mark in RAM_SHORT):
        return (
            'La mémoire vive de l’ordinateur est pleine : fermez des programmes, ou choisissez une version plus '
            'légère de ce modèle.'
        )
    if method == 'convert' and CARD.search(text):
        return 'La carte graphique est pleine : fermez les programmes qui s’en servent, puis réessayez.'
    if method not in SHOWN or CARD.search(text):
        return text
    if isinstance(error, ImportError):
        return 'Une bibliothèque du moteur de création ne s’ouvre pas : réessayez, ou redémarrez Moodix.'
    if isinstance(error, KeyError):
        # (0.6.363) A key says itself alone, between quotes: « 'model.diffusion_model.blocks.0.weight' ».
        if len(error.args) == 1 and '.' in str(error.args[0]):
            return (
                'Il manque un élément au fichier du modèle : il est peut-être incomplet, ou d’une autre version. '
                'Téléchargez-le à nouveau, ou choisissez-en un autre.'
            )
        return FAILED.get(method, ENGINE)
    system = _system(error)
    if system:
        return system
    params = params if isinstance(params, dict) else {}
    try:
        from runner.registry import families

        manifest = families().get(params.get('pipeline')) or {}
    except Exception:  # noqa: BLE001 - what failed is told all the same
        manifest = {}
    for pattern, told in RULES:
        found = pattern.search(text)
        if found:
            return _filled(told, found, text, getattr(error, 'about', None), manifest, params)
    # (The path of a file, or what a message quotes, may hold a French word: neither makes it a French one.)
    if FRENCH.search(QUOTED.sub('', text)) and getattr(error, 'errno', None) is None:
        return text
    return FAILED.get(method, ENGINE)

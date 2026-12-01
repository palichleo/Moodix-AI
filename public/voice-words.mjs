/**
 * (0.6.523) What the voice of the conversation vocale says, as a voice can say it (claude_design/vocal-continu-30-11,
 * PLAN.md, part 2): no Markdown, the numbers written out in French words (Pocket TTS read 17.5 % of the words wrong
 * with digits, 4.3 % with words: claude_design/chat-vocal/ETUDE.md, 4.5), the names it says badly in the one table
 * below. Used by every engine of public/voice-out.mjs, so that the system voice and Pocket say the same words.
 */

/**
 * How a name is said: the one place where it is set. His decision of 30/11: the voice never names itself, and the
 * name, when the model writes it all the same, is said « Moodix » alone (Pocket said « Moudik Saï » for « Moodix AI »).
 */
export const SAID_AS = [[/\bMoodix\s*AI\b/gi, 'Moodix']];

const UNITS = [
  'zéro',
  'un',
  'deux',
  'trois',
  'quatre',
  'cinq',
  'six',
  'sept',
  'huit',
  'neuf',
  'dix',
  'onze',
  'douze',
  'treize',
  'quatorze',
  'quinze',
  'seize',
];
const TENS = { 2: 'vingt', 3: 'trente', 4: 'quarante', 5: 'cinquante', 6: 'soixante' };

function belowHundred(n) {
  if (n <= 16) return UNITS[n];
  if (n < 20) return 'dix-' + UNITS[n - 10];
  const tens = Math.floor(n / 10),
    unit = n % 10;
  if (tens === 7 || tens === 9) {
    if (tens === 7 && unit === 1) return 'soixante et onze';
    return (tens === 7 ? 'soixante-' : 'quatre-vingt-') + belowHundred(10 + unit);
  }
  if (tens === 8) return unit === 0 ? 'quatre-vingts' : 'quatre-vingt-' + UNITS[unit];
  if (unit === 0) return TENS[tens];
  return unit === 1 ? `${TENS[tens]} et un` : `${TENS[tens]}-${UNITS[unit]}`;
}

function belowThousand(n, last = true) {
  const hundreds = Math.floor(n / 100),
    rest = n % 100,
    parts = [];
  if (hundreds) parts.push(hundreds === 1 ? 'cent' : `${UNITS[hundreds]} ${rest === 0 && last ? 'cents' : 'cent'}`);
  if (rest || !hundreds) {
    const text = belowHundred(rest);
    parts.push(!last && text === 'quatre-vingts' ? 'quatre-vingt' : text);
  }
  return parts.join(' ');
}

/** A whole number in French words (« 1280 » → « mille deux cent quatre-vingts »), up to the billions. */
export function frenchNumber(value) {
  const n = Math.floor(Math.abs(Number(value) || 0));
  if (n < 1000) return belowThousand(n);
  if (n < 1e6) {
    const thousands = Math.floor(n / 1000),
      rest = n % 1000,
      head = thousands === 1 ? 'mille' : `${belowThousand(thousands, false)} mille`;
    return rest ? `${head} ${belowThousand(rest)}` : head;
  }
  const [size, word] = n < 1e9 ? [1e6, 'million'] : [1e9, 'milliard'],
    many = Math.floor(n / size),
    rest = n % size,
    head = `${frenchNumber(many)} ${word}${many > 1 ? 's' : ''}`;
  return rest ? `${head} ${frenchNumber(rest)}` : head;
}

// The units the model writes after a number, said in full (« 6 s » → « six secondes »).
const UNIT_WORDS = { s: 'secondes', min: 'minutes', h: 'heures', px: 'pixels', go: 'gigaoctets', mo: 'mégaoctets' };
/** « 3e » → « troisième »: the number in words, its last vowel left out (« quatre » → « quatrième »). */
const ordinal = n =>
  n === '1'
    ? 'premier'
    : frenchNumber(n)
        .replace(/cinq$/, 'cinqu')
        .replace(/neuf$/, 'neuv')
        .replace(/e$/, '') + 'ième';

/** The numbers of a text in words: « 6 s » → « six secondes », « 2,5 » → « deux virgule cinq », « 9:16 ». */
export function spellNumbers(text) {
  return (
    String(text ?? '')
      // 1 280 (a space, a no-break space, a narrow one between the thousands) → 1280.
      .replace(/(\d)[\s  ](?=\d{3}\b)/g, '$1')
      .replace(/\b(\d+)\s*:\s*(\d+)\b/g, (_, a, b) => `${frenchNumber(a)} ${frenchNumber(b)}`)
      .replace(/\b(\d+)[.,](\d+)\b/g, (_, a, b) => {
        const after = /^0/.test(b) ? [...b].map(digit => frenchNumber(digit)).join(' ') : frenchNumber(b);
        return `${frenchNumber(a)} virgule ${after}`;
      })
      .replace(/(\d)\s*%/g, '$1 pour cent')
      .replace(/\b1(?:er|re)\b/gi, match => (/re$/i.test(match) ? 'première' : 'premier'))
      .replace(/\b(\d+)e\b/g, (_, n) => ordinal(n))
      .replace(/\b(\d+)\s?(s|min|h|px|go|mo)\b/gi, (_, n, u) => `${frenchNumber(n)} ${UNIT_WORDS[u.toLowerCase()]}`)
      .replace(/\d+/g, n => ` ${frenchNumber(n)} `)
  );
}

/** A text as a voice says it: its Markdown left out, its names said as SAID_AS says, its numbers in words. */
export function speakable(text) {
  let said = String(text ?? '')
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|[-*+•]\s+|\d+[.)]\s+|>\s?)/gm, '')
    .replace(/(\*\*|__|\*|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/[*#|<>]/g, ' ')
    .replace(/[«»“”"]/g, '')
    .replace(/\s*[—–]\s*/g, ', ');
  for (const [name, spoken] of SAID_AS) said = said.replace(name, spoken);
  return spellNumbers(said)
    .replace(/\s+([,.…])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The sentences of a text, as the voice says them one after the other (its end kept when it has no point). */
export function sentences(text) {
  // (0.6.537) The point of a number is no end (« LTX 2.5 m’impressionne » was said « LTX deux. », then « cinq… »).
  const all = String(text ?? '').match(/(?:[^.!?…]|(?<=\d)\.(?=\d))+(?:[.!?…]+|$)/g) ?? [];
  return all.map(sentence => sentence.trim()).filter(Boolean);
}

/** A line to say, cut to two sentences and 250 characters at most (PLAN.md, part 2: « La ligne est taillée »). */
export function trimmed(text, { most = 2, longest = 250 } = {}) {
  let kept = sentences(String(text ?? '').replace(/\s+/g, ' '))
    .slice(0, most)
    .join(' ');
  if (kept.length > longest) {
    const cut = kept.slice(0, longest),
      space = cut.lastIndexOf(' ');
    kept = (space > longest / 2 ? cut.slice(0, space) : cut).replace(/[,;:\s]+$/, '') + '.';
  }
  return kept;
}

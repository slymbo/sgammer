/**
 * Clean-language filter — no adult words, slurs or swearing anywhere in SGAMMER:
 * generated coin names and tickers, AI trader names, bundle/dev wallet names, player display
 * names and round chat.
 *
 * Text is normalised first (lower case, leetspeak 0→o 1→i 3→e 4→a 5→s 7→t @→a $→s, accents
 * removed), so "D1ck" or "F.U.C.K" are caught too.
 *   STRONG terms are blocked anywhere inside the text (no normal word contains them).
 *   WORD terms are blocked only as a whole word ("ass" yes, "class" or "Bass" no).
 * Known trade-off: a few innocent words that contain a strong term ("Scunthorpe", "Hitchcock") are blocked too.
 * Used on the server (authoritative) and in tests; keep the lists lower case.
 */

const STRONG = [
  // English
  'fuck', 'fuk', 'fck', 'shit', 'dick', 'cock', 'cunt', 'cuni', 'pussy', 'porn', 'penis', 'vagina', 'rapist', 'nigg',
  'nigga', 'fagg', 'whore', 'slut', 'bitch', 'boob', 'titty', 'titties', 'sexy', 'nude', 'nsfw', 'horny', 'milf', 'hentai',
  'dildo', 'blowjob', 'handjob', 'orgasm', 'erotic', 'bastard', 'wank', 'jizz', 'twat', 'retard', 'butthole',
  'motherf', 'xxx', 'onlyfans', 'pedophil', 'nazi', 'hitler',
  // German
  'fick', 'scheiss', 'scheiß', 'fotze', 'hure', 'wichs', 'arschloch', 'schlampe', 'hurensohn',
  // Spanish / Portuguese
  'puta', 'mierda', 'pendej', 'verga', 'polla', 'caralho', 'porra', 'buceta', 'foder',
  // French
  'merde', 'putain', 'salope', 'encul', 'connard',
  // Russian (Cyrillic and transliterated)
  'хуй', 'хуе', 'пизд', 'ебат', 'ебан', 'блять', 'бляд', 'сука', 'khuy', 'pizd', 'blyat', 'suka',
  // Hindi / Urdu (transliterated)
  'chutiya', 'madarchod', 'bhenchod', 'behenchod', 'gandu',
];
/** Only as whole words — these letters also appear inside ordinary words. */
const WORD = [
  'ass', 'arse', 'sex', 'cum', 'tit', 'tits', 'hoe', 'hoes', 'fap', 'jap', 'kys', 'stfu', 'arsch', 'anal', 'anus', 'rape', 'raped',
  'pedo', 'randi', 'bite', 'coño', 'cono',
];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD').replace(/\p{M}/gu, '') // é → e (keeps ß, Cyrillic)
    .replace(/[013457@$!]/g, (c) => LEET[c] ?? c);
}

// The lists go through the same normalisation as the text (e.g. Cyrillic й → и, ñ → n).
const STRONG_N = STRONG.map(normalise);
const WORD_N = new Set(WORD.map(normalise));

/**
 * The pieces to check for strong terms: every word as written ("MobyDick" → "mobydick"), plus runs of
 * single letters joined up ("F.U.C.K" / "f u c k" → "fuck"). Words are never glued to their neighbours,
 * so a sentence like "but watch" is not read as one word.
 */
function pieces(text: string): string[] {
  const tokens = normalise(text).split(/[^\p{L}]+/u).filter(Boolean);
  const out = [...tokens];
  let run = '';
  for (const t of tokens) {
    if ([...t].length === 1) run += t;
    else { if (run.length > 1) out.push(run); run = ''; }
  }
  if (run.length > 1) out.push(run);
  return out;
}
/** Words for whole-word terms, also split on camelCase ("BigAss" → big, ass). */
function words(text: string): string[] {
  const split = text.replace(/([\p{Ll}])([\p{Lu}])/gu, '$1 $2');
  return normalise(split).split(/[^\p{L}]+/u).filter(Boolean);
}

/** True when the text contains no blocked word. */
export function isClean(text: string): boolean {
  if (pieces(text).some((p) => STRONG_N.some((w) => p.includes(w)))) return false;
  return !words(text).some((w) => WORD_N.has(w));
}

/** Chat: replace every word that contains a blocked term with ★ (the message still goes through). */
export function maskText(text: string): string {
  return text.replace(/[\p{L}\p{N}@$!.'’-]+/gu, (token) => (isClean(token) ? token : '★'.repeat(Math.min(6, [...token].length))));
}

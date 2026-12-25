/**
 * A basic profanity filter for nicknames, chat and custom words.
 *
 * Matching is done per word so that innocent words containing a bad one
 * ("class", "assess", "Scunthorpe") are left alone. Common disguises are
 * handled: capitals and accents, look-alike characters ("sh1t", "a$$"),
 * stretched letters ("fuuuck"), simple endings ("bitches") and letters
 * separated by spaces or dots ("f u c k").
 *
 * No list-based filter is complete; this one aims to stop casual abuse
 * without blocking normal words.
 */

/** Matched as whole words, also with common endings. */
const WORDS = [
  // English
  "ass", "asshole", "bastard", "bitch", "bollocks", "bullshit", "cock", "cunt", "dick", "dickhead",
  "douche", "fuck", "fucker", "motherfucker", "piss", "prick", "pussy", "retard", "shit", "slut",
  "twat", "wanker", "whore",
  // Hindi / Hinglish
  "behenchod", "bhenchod", "bhosdike", "bsdk", "chutiya", "chutiye", "gaandu", "gandu", "lund",
  "madarchod", "randi",
  // Malayalam
  "myre", "thayoli",
];

/** Matched anywhere inside a word ("fuckface"). Only roots that almost never occur in innocent words. */
const ROOTS = ["fuck", "shit", "bitch"];

const ENDINGS = ["", "s", "es", "ed", "er", "ers", "ing", "in", "y"];

const LOOKALIKES: Record<string, string> = {
  "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s", "!": "i",
};

const VARIANTS = new Set(WORDS.flatMap((word) => ENDINGS.map((ending) => word + ending)));

/** Each variant with repeated letters collapsed ("asshole" → "ashole"), for catching stretched spellings. */
const COLLAPSED = new Set([...VARIANTS].map(collapse));

function collapse(word: string): string {
  return word.replace(/(.)\1+/g, "$1");
}

/** Lower-cases, removes accents, maps look-alike characters and drops everything that is not a letter. */
function normalize(token: string): string {
  return token
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[0134578@$!]/g, (char) => LOOKALIKES[char] ?? char)
    .replace(/[^a-z]/g, "");
}

function isProfaneWord(word: string): boolean {
  if (!word) return false;
  if (VARIANTS.has(word)) return true;
  if (ROOTS.some((root) => word.includes(root))) return true;

  // Stretched spellings ("asss", "shiiit") are only considered when a letter is
  // repeated three or more times. Normal words have at most doubles, so
  // "assess" and "shiitake" are not mistaken for stretched bad words.
  if (!/(.)\1\1/.test(word)) return false;
  const collapsed = collapse(word);
  return COLLAPSED.has(collapsed) || ROOTS.some((root) => collapsed.includes(root));
}

/** Words in the text with their positions. Look-alike symbols count as part of a word. */
function tokens(text: string): { start: number; end: number; word: string }[] {
  return [...text.matchAll(/[\p{L}\p{N}@$!]+/gu)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    word: normalize(match[0]),
  }));
}

/** Positions [start, end) of every profane part of the text. */
function findProfanity(text: string): [number, number][] {
  const found: [number, number][] = [];
  const words = tokens(text);

  for (const token of words) {
    if (isProfaneWord(token.word)) found.push([token.start, token.end]);
  }

  // Letters spelled out one by one: "f u c k", "f.u.c.k".
  let run: typeof words = [];
  const checkRun = () => {
    if (run.length >= 3 && isProfaneWord(run.map((t) => t.word).join(""))) {
      for (const t of run) found.push([t.start, t.end]);
    }
    run = [];
  };
  for (const token of words) {
    if (token.word.length === 1) run.push(token);
    else checkRun();
  }
  checkRun();

  return found;
}

export function containsProfanity(text: string): boolean {
  return findProfanity(text).length > 0;
}

/** Replaces each profane word with asterisks of the same length. */
export function censorProfanity(text: string): string {
  const spans = findProfanity(text);
  if (spans.length === 0) return text;
  // Indices are UTF-16 positions, the same units String.prototype.split("") uses.
  const chars = text.split("");
  for (const [start, end] of spans) for (let i = start; i < end; i++) chars[i] = "*";
  return chars.join("");
}

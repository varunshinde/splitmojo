// Avatar initials: the ONE place initials are computed. Every avatar in
// the app renders through components/Avatar.tsx, which calls this.
//
// Rules:
// - Parenthetical/bracketed suffixes are ignored: "Priya Nair (demo)"
//   is Priya Nair, not "P(".
// - Tokens without a letter (numbers, punctuation) are ignored.
// - Two letters max: first letter of the first name word + first letter
//   of the last name word. A single word gives one letter ("You" -> "Y",
//   "Leo" -> "L"); a single hyphenated word gives both sides
//   ("Mary-Jane" -> "MJ").
// - Email addresses (invite placeholders) use the local part split on
//   separators: "priya.nair@example.com" -> "PN".
// - Non-Latin scripts keep their first letter grapheme intact.
// - Empty or letter-free input -> "?".

const LETTER = /\p{L}[\p{M}]*/u;

function firstLetter(token: string): string | null {
  const match = token.match(LETTER);
  return match ? match[0] : null;
}

export function initialsFor(name: string): string {
  let text = (name ?? "").trim();
  if (!text) return "?";

  // Email placeholder: initials from the local part's segments.
  if (!/\s/.test(text) && text.includes("@")) {
    text = text.slice(0, text.indexOf("@")).replace(/[._-]+/g, " ");
  }

  // Drop parenthetical/bracketed annotations like "(demo)".
  text = text.replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ");

  const words = text.split(/\s+/).filter(Boolean);
  const initialOf = words
    .map((word) => ({ word, letter: firstLetter(word) }))
    .filter((entry): entry is { word: string; letter: string } => entry.letter !== null);

  if (initialOf.length === 0) return "?";
  if (initialOf.length === 1) {
    const { word, letter } = initialOf[0];
    // Single hyphenated name: both sides, e.g. "Mary-Jane" -> "MJ".
    const sides = word.split("-").map(firstLetter).filter(Boolean) as string[];
    if (sides.length >= 2) return (sides[0] + sides[sides.length - 1]).toUpperCase();
    return letter.toUpperCase();
  }
  return (initialOf[0].letter + initialOf[initialOf.length - 1].letter).toUpperCase();
}

/**
 * Short display name for tight money surfaces (#130): full name when it
 * fits, otherwise first name + last initial ("Alexandria W."). Display
 * only — stored names and aria-labels keep the full name so the payee
 * stays unambiguous. Same parsing rules as initialsFor.
 */
export function shortNameFor(name: string, maxLength = 24): string {
  let text = (name ?? "").trim();
  if (!text) return text;
  if (!/\s/.test(text) && text.includes("@")) {
    text = text.slice(0, text.indexOf("@")).replace(/[._-]+/g, " ");
  }
  text = text.replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
  if (text.length <= maxLength) return text;
  const words = text.split(" ").filter(Boolean);
  if (words.length === 1) return text; // one long word: wrap, never mangle
  const lastLetter = firstLetter(words[words.length - 1]);
  const short = lastLetter ? `${words[0]} ${lastLetter.toUpperCase()}.` : words[0];
  return short.length < text.length ? short : text;
}

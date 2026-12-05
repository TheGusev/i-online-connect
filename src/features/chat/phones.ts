/**
 * Поиск телефонных номеров в тексте сообщения (без внешних библиотек).
 *
 * Правила:
 * - номер начинается с «+» и кода страны (любая страна, 8–15 цифр по E.164)
 *   или с «8» (российский и казахстанский формат «8 999 123-45-67», ровно 11 цифр);
 * - цифры и слова слева от номера в него не попадают: «123 +7 999 …» → номер «+7 999 …»;
 * - для стран с известной длиной (США и Канада, Россия и Казахстан, Франция, Испания, Польша,
 *   Турция, Индия, Беларусь, Украина, Узбекистан) номер обрезается ровно по длине,
 *   остальной текст остаётся текстом; у остальных стран — до 15 цифр;
 * - разделители: пробел, неразрывный пробел, дефис, тире, точка, скобки; подряд не больше двух;
 * - регулярные выражения с lookbehind не используются: в iOS Safari до 16.4 они ломают загрузку скрипта.
 */
export interface PhoneMatch {
  start: number;
  end: number;
  /** Номер в международном виде для tel:, например +79991234567. */
  tel: string;
}

const FIXED_LENGTH: Readonly<Record<string, number>> = {
  "1": 11,
  "7": 11,
  "33": 11,
  "34": 11,
  "48": 11,
  "90": 12,
  "91": 12,
  "375": 12,
  "380": 12,
  "998": 12,
};
const MIN_DIGITS = 8;
const MAX_DIGITS = 15;
const MAX_SEPARATOR_RUN = 2;
const SEPARATORS = new Set([" ", "\u00a0", "-", "\u2013", "\u2014", ".", "(", ")"]);
const DASHES = new Set(["-", "\u2013", "\u2014"]);
const WORD_CHAR = /[\p{L}\p{N}]/u;

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

/** Номер не может начинаться в середине слова, числа, даты или адреса. */
function startsAtBoundary(text: string, index: number): boolean {
  const prev = text[index - 1];
  if (prev === undefined) return true;
  if (WORD_CHAR.test(prev)) return false;
  if (prev === "+" || prev === "/" || prev === "@" || prev === "_" || DASHES.has(prev)) return false;
  if ((prev === "." || prev === ",") && isDigit(text[index - 2])) return false;
  return true;
}

/** Читает цифры с разделителями; ends[k] — позиция сразу после (k+1)-й цифры. */
function readDigits(text: string, from: number): { digits: string; ends: number[] } {
  let digits = "";
  const ends: number[] = [];
  let run = 0;
  let depth = 0;
  for (let j = from; j < text.length; j += 1) {
    const ch = text[j]!;
    if (isDigit(ch)) {
      if (digits.length >= MAX_DIGITS) break;
      digits += ch;
      ends.push(j + 1);
      run = 0;
      continue;
    }
    if (!SEPARATORS.has(ch)) break;
    if (ch === "(") depth += 1;
    if (ch === ")") {
      if (depth === 0) break;
      depth -= 1;
    }
    run += 1;
    if (run > MAX_SEPARATOR_RUN) break;
  }
  return { digits, ends };
}

function matchAt(text: string, index: number): PhoneMatch | null {
  if (!startsAtBoundary(text, index)) return null;
  const plus = text[index] === "+";
  const { digits, ends } = readDigits(text, plus ? index + 1 : index);

  let length: number;
  if (plus) {
    // Цифра кода страны идёт сразу после «+».
    if (ends[0] !== index + 2) return null;
    const code = [1, 2, 3].map((size) => digits.slice(0, size)).find((candidate) => FIXED_LENGTH[candidate] !== undefined);
    length = code ? FIXED_LENGTH[code]! : digits.length;
    if (code === "1" && !/^1[2-9]/.test(digits)) return null;
    if (code === "7" && !/^7[3-9]/.test(digits)) return null;
  } else {
    length = 11;
    if (!/^8[3-9]/.test(digits)) return null;
  }
  if (length < MIN_DIGITS || digits.length < length) return null;

  const end = ends[length - 1]!;
  const next = text[end];
  // Цифры вплотную к номеру (карта, длинный код) или «@» (e-mail) — это не телефон.
  if (isDigit(next) || next === "@") return null;
  if (next !== undefined && DASHES.has(next) && isDigit(text[end + 1])) return null;

  const value = text.slice(index, end);
  let depth = 0;
  for (const ch of value) {
    if (ch === "(") depth += 1;
    if (ch === ")") {
      depth -= 1;
      if (depth < 0) return null;
    }
  }
  if (depth !== 0) return null;

  const international = plus ? digits.slice(0, length) : `7${digits.slice(1, length)}`;
  return { start: index, end, tel: `+${international}` };
}

/** Находит телефонные номера; границы указаны в индексах строки, без ведущих цифр и заключительной пунктуации. */
export function findPhones(text: string): PhoneMatch[] {
  const found: PhoneMatch[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "+" || ch === "8") {
      const match = matchAt(text, i);
      if (match) {
        found.push(match);
        i = match.end;
        continue;
      }
    }
    i += 1;
  }
  return found;
}

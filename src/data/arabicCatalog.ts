import type {
  ArabicJoiningClass,
  ArabicPosition,
  Glyph,
  GlyphRunItem,
  Guide,
} from '../types/project';

export interface ArabicCatalogEntry {
  id: string;
  char: string;
  unicode: number;
  nameAr: string;
  joining: ArabicJoiningClass;
  position: ArabicPosition;
  defaultAdvanceWidth: number;
  category: 'alphabet' | 'hamza' | 'ligature';
}

export const POSITION_LABELS_AR: Record<ArabicPosition, string> = {
  isolated: 'منفرد',
  initial: 'بداية',
  medial: 'وسط',
  final: 'نهاية',
  ligature: 'تركيب',
};

export const POSITION_SUFFIXES: Record<Exclude<ArabicPosition, 'isolated' | 'ligature'>, string> = {
  initial: '.init',
  medial: '.medi',
  final: '.fina',
};

export const STARTER_ARABIC_CATALOG: readonly ArabicCatalogEntry[] = [
  { id: 'alef-ar', char: 'ا', unicode: 0x0627, nameAr: 'ألف', joining: 'right', position: 'isolated', defaultAdvanceWidth: 480, category: 'alphabet' },
  { id: 'beh-ar', char: 'ب', unicode: 0x0628, nameAr: 'باء', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 740, category: 'alphabet' },
  { id: 'teh-ar', char: 'ت', unicode: 0x062a, nameAr: 'تاء', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 740, category: 'alphabet' },
  { id: 'theh-ar', char: 'ث', unicode: 0x062b, nameAr: 'ثاء', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 740, category: 'alphabet' },
  { id: 'jeem-ar', char: 'ج', unicode: 0x062c, nameAr: 'جيم', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 720, category: 'alphabet' },
  { id: 'hah-ar', char: 'ح', unicode: 0x062d, nameAr: 'حاء', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 720, category: 'alphabet' },
  { id: 'khah-ar', char: 'خ', unicode: 0x062e, nameAr: 'خاء', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 720, category: 'alphabet' },
  { id: 'dal-ar', char: 'د', unicode: 0x062f, nameAr: 'دال', joining: 'right', position: 'isolated', defaultAdvanceWidth: 600, category: 'alphabet' },
  { id: 'thal-ar', char: 'ذ', unicode: 0x0630, nameAr: 'ذال', joining: 'right', position: 'isolated', defaultAdvanceWidth: 600, category: 'alphabet' },
  { id: 'reh-ar', char: 'ر', unicode: 0x0631, nameAr: 'راء', joining: 'right', position: 'isolated', defaultAdvanceWidth: 560, category: 'alphabet' },
  { id: 'zain-ar', char: 'ز', unicode: 0x0632, nameAr: 'زاي', joining: 'right', position: 'isolated', defaultAdvanceWidth: 560, category: 'alphabet' },
  { id: 'seen-ar', char: 'س', unicode: 0x0633, nameAr: 'سين', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 880, category: 'alphabet' },
  { id: 'sheen-ar', char: 'ش', unicode: 0x0634, nameAr: 'شين', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 880, category: 'alphabet' },
  { id: 'sad-ar', char: 'ص', unicode: 0x0635, nameAr: 'صاد', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 880, category: 'alphabet' },
  { id: 'dad-ar', char: 'ض', unicode: 0x0636, nameAr: 'ضاد', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 880, category: 'alphabet' },
  { id: 'tah-ar', char: 'ط', unicode: 0x0637, nameAr: 'طاء', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 760, category: 'alphabet' },
  { id: 'zah-ar', char: 'ظ', unicode: 0x0638, nameAr: 'ظاء', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 760, category: 'alphabet' },
  { id: 'ain-ar', char: 'ع', unicode: 0x0639, nameAr: 'عين', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 720, category: 'alphabet' },
  { id: 'ghain-ar', char: 'غ', unicode: 0x063a, nameAr: 'غين', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 720, category: 'alphabet' },
  { id: 'feh-ar', char: 'ف', unicode: 0x0641, nameAr: 'فاء', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 740, category: 'alphabet' },
  { id: 'qaf-ar', char: 'ق', unicode: 0x0642, nameAr: 'قاف', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 740, category: 'alphabet' },
  { id: 'kaf-ar', char: 'ك', unicode: 0x0643, nameAr: 'كاف', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 760, category: 'alphabet' },
  { id: 'lam-ar', char: 'ل', unicode: 0x0644, nameAr: 'لام', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 680, category: 'alphabet' },
  { id: 'meem-ar', char: 'م', unicode: 0x0645, nameAr: 'ميم', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 680, category: 'alphabet' },
  { id: 'noon-ar', char: 'ن', unicode: 0x0646, nameAr: 'نون', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 700, category: 'alphabet' },
  { id: 'heh-ar', char: 'ه', unicode: 0x0647, nameAr: 'هاء', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 640, category: 'alphabet' },
  { id: 'waw-ar', char: 'و', unicode: 0x0648, nameAr: 'واو', joining: 'right', position: 'isolated', defaultAdvanceWidth: 640, category: 'alphabet' },
  { id: 'yeh-ar', char: 'ي', unicode: 0x064a, nameAr: 'ياء', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 740, category: 'alphabet' },
  // 9 additional essential Arabic characters & ligature (37 total)
  { id: 'tehMarbuta-ar', char: 'ة', unicode: 0x0629, nameAr: 'تاء مربوطة', joining: 'right', position: 'isolated', defaultAdvanceWidth: 620, category: 'hamza' },
  { id: 'alefMaksura-ar', char: 'ى', unicode: 0x0649, nameAr: 'ألف مقصورة', joining: 'right', position: 'isolated', defaultAdvanceWidth: 720, category: 'hamza' },
  { id: 'hamza-ar', char: 'ء', unicode: 0x0621, nameAr: 'همزة منفردة', joining: 'non', position: 'isolated', defaultAdvanceWidth: 460, category: 'hamza' },
  { id: 'alefHamzaAbove-ar', char: 'أ', unicode: 0x0623, nameAr: 'ألف بهمزة فوق', joining: 'right', position: 'isolated', defaultAdvanceWidth: 500, category: 'hamza' },
  { id: 'alefHamzaBelow-ar', char: 'إ', unicode: 0x0625, nameAr: 'ألف بهمزة تحت', joining: 'right', position: 'isolated', defaultAdvanceWidth: 500, category: 'hamza' },
  { id: 'alefMadda-ar', char: 'آ', unicode: 0x0622, nameAr: 'ألف مدة', joining: 'right', position: 'isolated', defaultAdvanceWidth: 520, category: 'hamza' },
  { id: 'yehHamza-ar', char: 'ئ', unicode: 0x0626, nameAr: 'ياء بهمزة', joining: 'dual', position: 'isolated', defaultAdvanceWidth: 740, category: 'hamza' },
  { id: 'wawHamza-ar', char: 'ؤ', unicode: 0x0624, nameAr: 'واو بهمزة', joining: 'right', position: 'isolated', defaultAdvanceWidth: 640, category: 'hamza' },
  { id: 'lam_alef-ar', char: 'لا', unicode: 0xfefb, nameAr: 'لام ألف', joining: 'right', position: 'ligature', defaultAdvanceWidth: 760, category: 'ligature' },
];

const RIGHT_JOINING_CHARS = new Set([
  'ا', 'د', 'ذ', 'ر', 'ز', 'و', 'ة', 'ى', 'أ', 'إ', 'آ', 'ؤ', 'لا', '\uFEFB', '\uFEFC',
]);

const DUAL_JOINING_CHARS = new Set([
  'ب', 'ت', 'ث', 'ج', 'ح', 'خ', 'س', 'ش', 'ص', 'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق', 'ك', 'ل', 'م', 'ن', 'ه', 'ي', 'ئ',
]);

const CHAR_TO_CATALOG = new Map<string, ArabicCatalogEntry>(
  STARTER_ARABIC_CATALOG.map((entry) => [entry.char, entry]),
);

const ID_TO_CATALOG = new Map<string, ArabicCatalogEntry>(
  STARTER_ARABIC_CATALOG.map((entry) => [entry.id, entry]),
);

export function getBaseGlyphId(glyphId: string): string {
  return glyphId.replace(/\.(init|medi|fina)$/, '');
}

export function getPositionalGlyphId(baseId: string, position: ArabicPosition): string {
  const cleanBase = getBaseGlyphId(baseId);
  if (position === 'isolated' || position === 'ligature') {
    return cleanBase;
  }
  return `${cleanBase}${POSITION_SUFFIXES[position]}`;
}

export function getCatalogEntryForChar(char: string): ArabicCatalogEntry | undefined {
  if (char === '\uFEFB' || char === '\uFEFC') {
    return CHAR_TO_CATALOG.get('لا');
  }
  return CHAR_TO_CATALOG.get(char);
}

export function getCatalogEntryForGlyphId(glyphId: string): ArabicCatalogEntry | undefined {
  return ID_TO_CATALOG.get(getBaseGlyphId(glyphId));
}

export function getJoiningClass(char: string): ArabicJoiningClass {
  if (RIGHT_JOINING_CHARS.has(char)) {
    return 'right';
  }
  if (DUAL_JOINING_CHARS.has(char)) {
    return 'dual';
  }
  return 'non';
}

export function isArabicDiacritic(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code >= 0x064b && code <= 0x065f) || code === 0x0670 || (code >= 0x06d6 && code <= 0x06ed);
}

export function glyphHasContours(glyph: Glyph | null | undefined): boolean {
  if (!glyph) return false;
  return glyph.layers.letterforms.contours.length > 0 || glyph.layers.nuqat.contours.length > 0;
}

export interface CreateEmptyGlyphOptions {
  id: string;
  nameAr: string;
  char: string;
  unicode: number | null;
  position?: ArabicPosition;
  advanceWidth?: number;
  guides?: Guide[];
}

export function createEmptyGlyph(options: CreateEmptyGlyphOptions): Glyph {
  const now = new Date().toISOString();
  return {
    id: options.id,
    nameAr: options.nameAr,
    char: options.char,
    unicode: options.unicode,
    position: options.position ?? 'isolated',
    advanceWidth: options.advanceWidth ?? 700,
    leftSideBearing: 40,
    rightSideBearing: 40,
    layers: {
      letterforms: {
        id: 'thuluth-letterforms',
        nameAr: 'جسم الحرف',
        visible: true,
        locked: false,
        contours: [],
      },
      nuqat: {
        id: 'nuqat-diamonds',
        nameAr: 'النقاط المعينة',
        visible: true,
        locked: false,
        contours: [],
      },
    },
    guides: options.guides ? options.guides.map((g) => ({ ...g })) : [],
    ghostLayers: [],
    updatedAt: now,
  };
}

export function createStarterGlyphs(): { glyphs: Record<string, Glyph>; glyphOrder: string[] } {
  const glyphs: Record<string, Glyph> = {};
  const glyphOrder: string[] = [];

  for (const entry of STARTER_ARABIC_CATALOG) {
    const posLabel = entry.position === 'ligature' ? 'تركيب' : 'منفردة';
    glyphs[entry.id] = createEmptyGlyph({
      id: entry.id,
      nameAr: `${entry.nameAr} (${posLabel})`,
      char: entry.char,
      unicode: entry.unicode,
      position: entry.position,
      advanceWidth: entry.defaultAdvanceWidth,
    });
    glyphOrder.push(entry.id);
  }

  return { glyphs, glyphOrder };
}

export function createPositionalGlyph(baseGlyph: Glyph, position: ArabicPosition): Glyph {
  const baseId = getBaseGlyphId(baseGlyph.id);
  const targetId = getPositionalGlyphId(baseId, position);
  const catalog = getCatalogEntryForGlyphId(baseId);
  const baseLabel = catalog?.nameAr ?? baseGlyph.nameAr.replace(/\s*\([^)]*\)$/, '');
  const posLabel = POSITION_LABELS_AR[position];

  return createEmptyGlyph({
    id: targetId,
    nameAr: `${baseLabel} (${posLabel})`,
    char: baseGlyph.char,
    unicode: position === 'isolated' || position === 'ligature' ? baseGlyph.unicode : null,
    position,
    advanceWidth: baseGlyph.advanceWidth,
  });
}

interface PreviewToken {
  char: string;
  joining: ArabicJoiningClass;
  isWhitespace: boolean;
  isLamAlef: boolean;
  forcedFinal?: boolean;
}

function tokenizeArabicPreviewText(
  text: string,
  allowLamAlefLigature: boolean,
): PreviewToken[] {
  const chars = Array.from(text).filter((ch) => !isArabicDiacritic(ch));
  const tokens: PreviewToken[] = [];

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];

    // Ligature pre-pass for ل + ا (\u0644\u0627) when lam_alef-ar has contours,
    // and explicit Unicode presentation forms U+FEFB / U+FEFC
    if (allowLamAlefLigature && ch === '\u0644' && chars[i + 1] === '\u0627') {
      tokens.push({
        char: 'لا',
        joining: 'right',
        isWhitespace: false,
        isLamAlef: true,
      });
      i++;
      continue;
    }

    if (ch === '\uFEFB' || ch === '\uFEFC') {
      tokens.push({
        char: 'لا',
        joining: 'right',
        isWhitespace: false,
        isLamAlef: true,
        forcedFinal: ch === '\uFEFC',
      });
      continue;
    }

    tokens.push({
      char: ch,
      joining: getJoiningClass(ch),
      isWhitespace: /\s/.test(ch),
      isLamAlef: false,
    });
  }

  return tokens;
}

/**
 * Resolves Arabic text into positioned GlyphRunItems with:
 * - لا (\u0644\u0627 when lam_alef-ar has contours, or U+FEFB/U+FEFC) ligature pre-pass
 * - Right-joining & dual-joining positional shaping
 * - Fallback chain: positional glyph (if non-empty) -> base isolated glyph (if non-empty) -> placeholder
 * - RTL horizontal cursorX progression starting from totalWidth down to 0
 */
export function resolveArabicTextToGlyphRuns(
  text: string,
  glyphs: Record<string, Glyph>,
): { runs: GlyphRunItem[]; totalWidth: number } {
  const allowLamAlefLigature = glyphHasContours(glyphs['lam_alef-ar']);
  const tokens = tokenizeArabicPreviewText(text, allowLamAlefLigature);
  const allGlyphList = Object.values(glyphs);
  const runs: GlyphRunItem[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.isWhitespace) {
      runs.push({
        index: i,
        char: token.char,
        resolvedPosition: 'isolated',
        glyph: null,
        isPlaceholder: false,
        advanceWidth: 260,
        cursorX: 0,
      });
      continue;
    }

    const prevToken = i > 0 ? tokens[i - 1] : null;
    const nextToken = i < tokens.length - 1 ? tokens[i + 1] : null;
    const prevConnectsLeft = prevToken?.joining === 'dual';
    const nextConnectsRight = nextToken ? nextToken.joining === 'right' || nextToken.joining === 'dual' : false;

    let resolvedPosition: ArabicPosition = 'isolated';
    if (token.isLamAlef) {
      resolvedPosition = token.forcedFinal || prevConnectsLeft ? 'final' : 'ligature';
    } else if (token.joining === 'right') {
      resolvedPosition = prevConnectsLeft ? 'final' : 'isolated';
    } else if (token.joining === 'dual') {
      if (prevConnectsLeft && nextConnectsRight) {
        resolvedPosition = 'medial';
      } else if (prevConnectsLeft) {
        resolvedPosition = 'final';
      } else if (nextConnectsRight) {
        resolvedPosition = 'initial';
      } else {
        resolvedPosition = 'isolated';
      }
    }

    const catalogEntry = getCatalogEntryForChar(token.char);
    const baseGlyph =
      (catalogEntry ? glyphs[catalogEntry.id] : undefined) ??
      allGlyphList.find((g) => g.char === token.char && (g.position === 'isolated' || g.position === 'ligature')) ??
      allGlyphList.find((g) => g.char === token.char);

    let chosenGlyph: Glyph | null = null;
    if (baseGlyph) {
      const baseId = getBaseGlyphId(baseGlyph.id);
      const positionalId =
        resolvedPosition === 'isolated' || resolvedPosition === 'ligature'
          ? baseId
          : getPositionalGlyphId(baseId, resolvedPosition);

      const positionalGlyph = glyphs[positionalId];
      if (glyphHasContours(positionalGlyph)) {
        chosenGlyph = positionalGlyph;
      } else if (glyphHasContours(baseGlyph)) {
        chosenGlyph = baseGlyph;
      }
    }

    const isPlaceholder = !chosenGlyph;
    const advanceWidth = chosenGlyph ? chosenGlyph.advanceWidth : (baseGlyph?.advanceWidth ?? 420);

    runs.push({
      index: i,
      char: token.char,
      resolvedPosition,
      glyph: chosenGlyph,
      isPlaceholder,
      advanceWidth,
      cursorX: 0,
    });
  }

  const totalWidth = runs.reduce((acc, run) => acc + run.advanceWidth, 0);
  let cursorX = totalWidth;
  for (const run of runs) {
    cursorX -= run.advanceWidth;
    run.cursorX = cursorX;
  }

  return { runs, totalWidth };
}

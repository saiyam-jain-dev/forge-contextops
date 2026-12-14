const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'by', 'for', 'from',
  'has', 'have', 'in', 'into', 'is', 'it', 'its', 'of', 'on', 'or', 'that',
  'the', 'their', 'then', 'there', 'these', 'this', 'to', 'was', 'were',
  'will', 'with', 'we', 'our', 'you', 'your', 'they', 'should', 'must',
  'can', 'could', 'would', 'also', 'when', 'where', 'which', 'while',
  'use', 'using', 'used', 'set', 'sets', 'all', 'any', 'each', 'only'
]);

const CHANGE_CUES = [
  'breaking',
  'deprecated',
  'deprecate',
  'replaced',
  'replace',
  'renamed',
  'rename',
  'removed',
  'remove',
  'migrated',
  'migrate',
  'moved to',
  'superseded',
  'changed from',
  'no longer'
];

const UNIT_PATTERN = /\b([a-zA-Z_][a-zA-Z0-9_-]{1,30})?\s*(?:=|:|to|at|of|is|are|was|were)?\s*(\d+(?:\.\d+)?)\s*(ms|s|sec|secs|seconds|min|mins|minutes|h|hr|hrs|hours|kb|mb|gb|req\/min|req\/s|rps|%|days)(?![a-z0-9_])/gi;
const ENDPOINT_PATTERN = /(?:^|[\s(`'"])(\/[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9.{}:_-]+)*)/g;
const CONST_IDENT_PATTERN = /\b[A-Z][A-Z0-9]{1,}(?:_[A-Z0-9]+)+\b/g;
const CAMEL_IDENT_PATTERN = /\b[a-z]+[A-Z][a-zA-Z0-9]{2,}\b/g;
const SEMVER_PATTERN = /\bv?\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?\b/g;
const FLAG_PATTERN = /(?:^|\s)(--[a-zA-Z0-9][a-zA-Z0-9-]{1,})/g;

/**
 * Strip common Jira wiki, Markdown, and HTML tags from raw text.
 */
export function stripMarkup(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/```[\s\S]*?```/g, (block) => ` ${block.replace(/```[a-zA-Z]*\n?/g, '')} `)
    .replace(/\{code(?::[^}]*)?\}([\s\S]*?)\{code\}/gi, ' $1 ')
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, '$1 $2')
    .replace(/(^|[\s(])_+|_+([\s).,;!?]|$)/g, '$1 $2')
    .replace(/[*~`#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Light suffix normalization to group common inflections without external NLP deps.
 */
export function normalizeWord(word) {
  const w = word.toLowerCase();
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ing') && w.length > 5) return w.slice(0, -3);
  if (w.endsWith('ed') && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 4) return w.slice(0, -1);
  return w;
}

/**
 * Extract normalized weighted term frequencies and technical signals from text.
 */
export function tokenizeText(rawText, weight = 1) {
  const clean = stripMarkup(rawText);
  const terms = new Map();
  if (!clean) return terms;

  const words = clean.toLowerCase().match(/[a-z][a-z0-9_-]{1,}/g) || [];
  for (const raw of words) {
    const parts = raw.split(/[_-]+/).filter(Boolean);
    for (const part of parts) {
      if (part.length < 2 || STOPWORDS.has(part)) continue;
      const norm = normalizeWord(part);
      if (norm.length < 2 || STOPWORDS.has(norm)) continue;
      terms.set(norm, (terms.get(norm) || 0) + weight);
    }
  }
  return terms;
}

/**
 * Merge two term frequency maps into a new map.
 */
export function mergeTermMaps(...maps) {
  const merged = new Map();
  for (const m of maps) {
    if (!m) continue;
    for (const [term, count] of m.entries()) {
      merged.set(term, (merged.get(term) || 0) + count);
    }
  }
  return merged;
}

/**
 * Extract structured technical identifiers (API paths, env/config keys, flags, semvers).
 */
export function extractTechnicalIdentifiers(rawText) {
  const clean = stripMarkup(rawText);
  const found = new Set();
  if (!clean) return found;

  for (const match of clean.matchAll(ENDPOINT_PATTERN)) {
    const endpoint = match[1].replace(/[.,;:'")\]}]+$/, '');
    if (endpoint.length > 2 && !endpoint.startsWith('//')) {
      found.add(endpoint);
    }
  }
  for (const match of clean.matchAll(CONST_IDENT_PATTERN)) {
    found.add(match[0]);
  }
  for (const match of clean.matchAll(CAMEL_IDENT_PATTERN)) {
    found.add(match[0]);
  }
  for (const match of clean.matchAll(SEMVER_PATTERN)) {
    found.add(match[0]);
  }
  for (const match of clean.matchAll(FLAG_PATTERN)) {
    found.add(match[1]);
  }

  return found;
}

function normalizeUnit(unit) {
  const u = unit.toLowerCase();
  if (u === 'sec' || u === 'secs' || u === 'seconds') return 's';
  if (u === 'min' || u === 'mins' || u === 'minutes') return 'min';
  if (u === 'hr' || u === 'hrs' || u === 'hours') return 'h';
  return u;
}

/**
 * Extract numeric parameter claims with units and optional nearby context label.
 */
const CONTEXT_SKIP = new Set([
  'to', 'at', 'of', 'is', 'are', 'was', 'were', 'set', 'before', 'after',
  'with', 'under', 'over', 'per', 'now', 'than', 'about', 'around', 'least',
  'most', 'across', 'between', 'within', 'during', 'every', 'each'
]);

export function extractNumericClaims(rawText) {
  const clean = stripMarkup(rawText);
  const claims = [];
  if (!clean) return claims;

  for (const match of clean.matchAll(UNIT_PATTERN)) {
    const rawContext = (match[1] || '').toLowerCase();
    let context = rawContext.length >= 3 && !STOPWORDS.has(rawContext) && !CONTEXT_SKIP.has(rawContext)
      ? normalizeWord(rawContext)
      : 'value';

    if (context === 'value') {
      const tail = clean.slice(match.index + match[0].length);
      const afterMatch = tail.match(/^\s+([a-zA-Z][a-zA-Z0-9_-]{2,25})\b/);
      if (afterMatch) {
        const afterWord = afterMatch[1].toLowerCase();
        if (!STOPWORDS.has(afterWord) && !CONTEXT_SKIP.has(afterWord)) {
          context = normalizeWord(afterWord);
        }
      }
    }

    const value = Number(match[2]);
    const unit = normalizeUnit(match[3]);
    if (!Number.isFinite(value)) continue;
    claims.push({
      context,
      value,
      unit,
      raw: `${match[2]}${unit}`
    });
  }

  return claims;
}

/**
 * Detect explicit breaking-change or deprecation phrasing in text.
 */
export function extractChangeCues(rawText) {
  const lower = stripMarkup(rawText).toLowerCase();
  if (!lower) return [];
  return CHANGE_CUES.filter(cue => new RegExp(`\\b${cue}\\b`).test(lower));
}

import {
  tokenizeText,
  mergeTermMaps,
  extractTechnicalIdentifiers,
  extractNumericClaims,
  extractChangeCues
} from './tokenizer.js';

const MAX_DF_TERMS = 4000;

/**
 * Incremental TF-IDF corpus tracker bounded to fit inside a single Forge KVS item.
 */
export class IncrementalCorpusStats {
  constructor(snapshot = null) {
    this.docCount = snapshot?.docCount || 0;
    this.df = new Map(Object.entries(snapshot?.df || {}));
    this.docTerms = new Map();
    if (snapshot?.docTerms) {
      for (const [docId, terms] of Object.entries(snapshot.docTerms)) {
        this.docTerms.set(docId, new Set(terms));
      }
    }
  }

  updateDocument(docId, termMap) {
    const nextSet = new Set(termMap.keys());
    const prevSet = this.docTerms.get(docId);

    if (prevSet) {
      for (const term of prevSet) {
        if (!nextSet.has(term)) {
          const nextDf = (this.df.get(term) || 1) - 1;
          if (nextDf <= 0) this.df.delete(term);
          else this.df.set(term, nextDf);
        }
      }
      for (const term of nextSet) {
        if (!prevSet.has(term)) {
          this.df.set(term, (this.df.get(term) || 0) + 1);
        }
      }
    } else {
      this.docCount += 1;
      for (const term of nextSet) {
        this.df.set(term, (this.df.get(term) || 0) + 1);
      }
    }

    this.docTerms.set(docId, nextSet);
    this.pruneIfNeeded();
  }

  removeDocument(docId) {
    const prevSet = this.docTerms.get(docId);
    if (!prevSet) return;
    this.docCount = Math.max(0, this.docCount - 1);
    for (const term of prevSet) {
      const nextDf = (this.df.get(term) || 1) - 1;
      if (nextDf <= 0) this.df.delete(term);
      else this.df.set(term, nextDf);
    }
    this.docTerms.delete(docId);
  }

  pruneIfNeeded() {
    if (this.df.size <= MAX_DF_TERMS) return;
    const sorted = Array.from(this.df.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_DF_TERMS);
    this.df = new Map(sorted);
  }

  idf(term) {
    const n = Math.max(1, this.docCount);
    const dfVal = this.df.get(term) || 0;
    return Math.log((n + 1) / (dfVal + 1)) + 1;
  }

  toJSON() {
    const docTermsObj = {};
    for (const [docId, set] of this.docTerms.entries()) {
      docTermsObj[docId] = Array.from(set);
    }
    return {
      docCount: this.docCount,
      df: Object.fromEntries(this.df.entries()),
      docTerms: docTermsObj
    };
  }
}

/**
 * Build combined weighted term frequencies for a Jira issue (summary, description, comments).
 */
export function buildIssueTermMap(issue) {
  const summaryTerms = tokenizeText(issue.summary || issue.title || '', 2.5);
  const descTerms = tokenizeText(issue.description || '', 1.0);
  const commentText = Array.isArray(issue.comments)
    ? issue.comments.map((c) => (typeof c === 'string' ? c : c.body || '')).join(' ')
    : '';
  const commentTerms = tokenizeText(commentText, 1.3);
  return mergeTermMaps(summaryTerms, descTerms, commentTerms);
}

/**
 * Build combined weighted term frequencies for a Confluence page.
 */
export function buildPageTermMap(page) {
  const titleTerms = tokenizeText(page.title || '', 2.0);
  const bodyTerms = tokenizeText(page.body || '', 1.0);
  return mergeTermMaps(titleTerms, bodyTerms);
}

/**
 * Compute TF-IDF weighted cosine similarity between two term frequency maps.
 */
export function computeTfIdfCosine(mapA, mapB, corpusStats) {
  if (!mapA.size || !mapB.size) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (const [term, tfA] of mapA.entries()) {
    const wA = (1 + Math.log(tfA)) * corpusStats.idf(term);
    normA += wA * wA;
    if (mapB.has(term)) {
      const tfB = mapB.get(term);
      const wB = (1 + Math.log(tfB)) * corpusStats.idf(term);
      dot += wA * wB;
    }
  }

  for (const [term, tfB] of mapB.entries()) {
    const wB = (1 + Math.log(tfB)) * corpusStats.idf(term);
    normB += wB * wB;
  }

  if (normA === 0 || normB === 0) return 0;
  return Number((dot / (Math.sqrt(normA) * Math.sqrt(normB))).toFixed(4));
}

function findNumericConflicts(issueClaims, pageClaims) {
  const byPair = new Map();

  for (const ic of issueClaims) {
    for (const pc of pageClaims) {
      if (ic.unit !== pc.unit) continue;
      const sameContext = ic.context === pc.context || ic.context === 'value' || pc.context === 'value';
      if (!sameContext) continue;
      if (ic.value !== pc.value) {
        const label = ic.context !== 'value' ? ic.context : (pc.context !== 'value' ? pc.context : ic.unit);
        const pairKey = `${ic.raw}:${pc.raw}`;
        const existing = byPair.get(pairKey);
        if (!existing || (existing.context === ic.unit && label !== ic.unit)) {
          byPair.set(pairKey, {
            context: label,
            issueValue: ic.raw,
            pageValue: pc.raw
          });
        }
      }
    }
  }
  return Array.from(byPair.values());
}

export function classifySeverity(score) {
  if (score >= 75) return 'CRITICAL';
  if (score >= 50) return 'DRIFTING';
  if (score >= 25) return 'WATCH';
  return 'ALIGNED';
}

function buildSuggestedPatch(issue, page, missingIdentifiers, numericConflicts, changeCues) {
  if (!missingIdentifiers.length && !numericConflicts.length && !changeCues.length) {
    return null;
  }
  const lines = [
    `Sync update from ${issue.key || issue.id} (${issue.summary || issue.title}) to "${page.title}":`
  ];
  if (missingIdentifiers.length) {
    lines.push(`- Add or update references for: ${missingIdentifiers.join(', ')}`);
  }
  for (const c of numericConflicts) {
    lines.push(`- Update ${c.context} from ${c.pageValue} to ${c.issueValue}`);
  }
  if (changeCues.length) {
    lines.push(`- Document breaking/migration behavior (${changeCues.join(', ')})`);
  }
  return lines.join('\n');
}

/**
 * Evaluate specification drift between a Jira issue and a linked Confluence page.
 */
export function evaluateDrift(issue, page, corpusStats = new IncrementalCorpusStats()) {
  const issueMap = buildIssueTermMap(issue);
  const pageMap = buildPageTermMap(page);
  const cosineSimilarity = computeTfIdfCosine(issueMap, pageMap, corpusStats);

  const commentText = Array.isArray(issue.comments)
    ? issue.comments.map((c) => (typeof c === 'string' ? c : c.body || '')).join('\n')
    : '';
  const issueFullText = `${issue.summary || issue.title || ''}\n${issue.description || ''}\n${commentText}`;
  const pageFullText = `${page.title || ''}\n${page.body || ''}`;

  const issueIdents = extractTechnicalIdentifiers(issueFullText);
  const pageIdents = extractTechnicalIdentifiers(pageFullText);
  const missingIdentifiers = Array.from(issueIdents).filter((id) => !pageIdents.has(id)).sort();

  const missingRatio = issueIdents.size > 0
    ? missingIdentifiers.length / issueIdents.size
    : 0;

  const issueClaims = extractNumericClaims(issueFullText);
  const pageClaims = extractNumericClaims(pageFullText);
  const numericConflicts = findNumericConflicts(issueClaims, pageClaims);
  const numericRatio = Math.min(1, numericConflicts.length / Math.max(1, Math.min(3, issueClaims.length || 1)));

  const issueMs = Date.parse(issue.updatedAt || 0);
  const pageMs = Date.parse(page.updatedAt || 0);
  const lagHours = Number.isFinite(issueMs) && Number.isFinite(pageMs) && issueMs > pageMs
    ? (issueMs - pageMs) / (1000 * 60 * 60)
    : 0;
  const lagDays = Number((lagHours / 24).toFixed(1));
  const lagFactor = lagHours > 0 ? 1 - Math.exp(-lagHours / 168) : 0;

  const issueCues = extractChangeCues(issueFullText);
  const pageCues = new Set(extractChangeCues(pageFullText));
  const unmatchedCues = issueCues.filter((cue) => !pageCues.has(cue));
  const cueBoost = Math.min(12, unmatchedCues.length * 4);

  const rawScore =
    100 * (
      0.32 * (1 - cosineSimilarity) +
      0.30 * missingRatio +
      0.22 * numericRatio +
      0.16 * lagFactor
    ) + cueBoost;

  const score = Math.max(0, Math.min(100, Math.round(rawScore)));
  const severity = classifySeverity(score);

  return {
    issueKey: issue.key || issue.id,
    pageId: page.id,
    pageTitle: page.title,
    pageSpace: page.spaceKey || page.spaceOrProject || '',
    score,
    severity,
    cosineSimilarity,
    lagDays,
    missingIdentifiers,
    numericConflicts,
    changeCues: unmatchedCues,
    suggestedPatch: buildSuggestedPatch(issue, page, missingIdentifiers, numericConflicts, unmatchedCues)
  };
}

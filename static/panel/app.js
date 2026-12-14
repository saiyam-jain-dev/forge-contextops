const issueSelect = document.getElementById('issue-select');
const syncBtn = document.getElementById('sync-btn');
const rovoForm = document.getElementById('rovo-form');
const rovoInput = document.getElementById('rovo-input');
const rovoOutput = document.getElementById('rovo-output');

let currentIssueKey = 'PLAT-104';

function setBadge(el, label) {
  el.textContent = label;
  el.className = `severity-badge sev-${label}`;
}

function escapeHtml(text) {
  return String(text || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function apiFetch(url, options) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok && data.error) {
    throw new Error(data.error);
  }
  return data;
}

async function loadOverview() {
  const data = await apiFetch('/api/overview');
  issueSelect.innerHTML = '';
  for (const item of data.issues || []) {
    const opt = document.createElement('option');
    opt.value = item.issueKey;
    opt.textContent = `${item.issueKey} (${item.driftSeverity} / Risk ${item.combinedRisk})`;
    issueSelect.appendChild(opt);
  }
  if (data.issues?.length && !data.issues.some((i) => i.issueKey === currentIssueKey)) {
    currentIssueKey = data.issues[0].issueKey;
  }
  issueSelect.value = currentIssueKey;
}

function renderDrift(drift) {
  const list = document.getElementById('drift-list');
  const countLabel = document.getElementById('drift-count-label');
  const reports = drift?.reports || [];
  countLabel.textContent = `${reports.length} linked page${reports.length === 1 ? '' : 's'}`;

  if (reports.length === 0) {
    list.innerHTML = '<p class="meta-text">No linked Confluence pages found for this issue.</p>';
    return;
  }

  list.innerHTML = reports.map((r) => {
    const missingHtml = r.missingIdentifiers.length
      ? `<div class="token-list">${r.missingIdentifiers.map((t) => `<span class="token">${escapeHtml(t)}</span>`).join('')}</div>`
      : '<span class="meta-text">No missing technical identifiers.</span>';

    const conflictHtml = r.numericConflicts.length
      ? `<div class="meta-text">Numeric conflicts: ${r.numericConflicts.map((c) => `${escapeHtml(c.context)}: doc ${escapeHtml(c.pageValue)} vs issue ${escapeHtml(c.issueValue)}`).join('; ')}</div>`
      : '';

    const patchHtml = r.suggestedPatch
      ? `<pre class="patch-pre">${escapeHtml(r.suggestedPatch)}</pre>
         <div style="margin-top:8px;">
           <button class="btn btn-secondary stage-patch-btn" data-page-id="${escapeHtml(r.pageId)}" type="button">Stage Confluence Patch</button>
         </div>`
      : '';

    return `
      <div class="item-box">
        <div class="item-top">
          <strong>${escapeHtml(r.pageTitle)}</strong>
          <span class="severity-badge sev-${escapeHtml(r.severity)}">${escapeHtml(r.severity)} (${r.score}/100)</span>
        </div>
        <div class="meta-text">Cosine similarity: ${r.cosineSimilarity} | Doc lag: ${r.lagDays} days</div>
        ${missingHtml}
        ${conflictHtml}
        ${patchHtml}
      </div>
    `;
  }).join('');

  for (const btn of list.querySelectorAll('.stage-patch-btn')) {
    btn.addEventListener('click', async () => {
      const pageId = btn.getAttribute('data-page-id');
      const result = await apiFetch('/api/rovo/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actionKey: 'propose-doc-patch',
          inputs: { issueKey: currentIssueKey, pageId }
        })
      });
      rovoOutput.textContent = JSON.stringify(result, null, 2);
    });
  }
}

function renderBlast(blast) {
  const list = document.getElementById('blast-list');
  const pathLabel = document.getElementById('critical-path-label');
  pathLabel.textContent = `Critical path: ${(blast?.criticalPath || []).join(' -> ')}`;

  const nodes = blast?.impactedNodes || [];
  if (nodes.length === 0) {
    list.innerHTML = '<p class="meta-text">No downstream blockers detected within 4 hops.</p>';
    return;
  }

  list.innerHTML = nodes.map((n) => `
    <div class="item-box">
      <div class="item-top">
        <strong>${escapeHtml(n.id)} (${escapeHtml(n.type)})</strong>
        <span class="meta-text">Hop ${n.depth} | Weight ${n.impactWeight}</span>
      </div>
      <div>${escapeHtml(n.title)}</div>
      <div class="meta-text">Status: ${escapeHtml(n.status)} | Priority: ${escapeHtml(n.priority)} | Path: ${escapeHtml(n.path.join(' -> '))}</div>
    </div>
  `).join('');
}

async function loadIssue(issueKey) {
  currentIssueKey = issueKey;
  const data = await apiFetch(`/api/issues/${encodeURIComponent(issueKey)}`);

  document.getElementById('issue-key-pill').textContent = data.issue.id;
  document.getElementById('issue-status-pill').textContent = data.issue.status;
  document.getElementById('issue-priority').textContent = `Priority: ${data.issue.priority}`;
  document.getElementById('issue-title').textContent = data.issue.title;

  document.getElementById('drift-score').textContent = `${data.drift.maxScore}/100`;
  setBadge(document.getElementById('drift-severity'), data.drift.severity);

  document.getElementById('blast-score').textContent = `${data.blastRadius.score}/100`;
  setBadge(document.getElementById('blast-severity'), data.blastRadius.severity);

  document.getElementById('impact-count').textContent = String(data.blastRadius.impactedCount);
  document.getElementById('cross-project-text').textContent = `${data.blastRadius.crossProjectCount} other projects`;

  renderDrift(data.drift);
  renderBlast(data.blastRadius);
}

issueSelect.addEventListener('change', () => {
  loadIssue(issueSelect.value).catch((err) => {
    rovoOutput.textContent = `Error: ${err.message}`;
  });
});

syncBtn.addEventListener('click', async () => {
  await apiFetch('/api/sync', { method: 'POST' });
  await loadOverview();
  await loadIssue(currentIssueKey);
});

rovoForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const prompt = rovoInput.value.trim();
  if (!prompt) return;
  const result = await apiFetch('/api/rovo/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt, issueKey: currentIssueKey })
  });
  rovoOutput.textContent = JSON.stringify(result, null, 2);
});

for (const chip of document.querySelectorAll('.chip')) {
  chip.addEventListener('click', () => {
    const template = chip.getAttribute('data-prompt') || '';
    rovoInput.value = template.replace('{ISSUE}', currentIssueKey);
    rovoForm.requestSubmit();
  });
}

(async () => {
  try {
    await loadOverview();
    await loadIssue(currentIssueKey);
  } catch (err) {
    rovoOutput.textContent = `Failed to initialize panel: ${err.message}`;
  }
})();

const byId = id => document.getElementById(id);
const plural = (n, label) => `${n} ${label}${n === 1 ? '' : 's'}`;

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function button(text, onClick, className = '') {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', async () => {
    node.disabled = true;
    try {
      await onClick(node);
    } catch (error) {
      showNotice(error.message);
    } finally {
      node.disabled = false;
    }
  });
  return node;
}

function showNotice(text) {
  byId('notice').textContent = text;
  byId('notice').hidden = !text;
}

function score(prefix, number, severity) {
  const value = byId(prefix + '-score');
  value.textContent = severity === 'UNCHECKED' ? 'N/A' : number;
  if (severity !== 'UNCHECKED') value.append(element('small', '/100'));
  const badge = byId(prefix + '-severity');
  badge.className = 'badge ' + severity;
  badge.textContent = severity.toLowerCase();
}

function formatAnswer(result) {
  const data = result.data;
  if (data.reason || data.error) return data.reason || data.error;
  if (data.patch) return 'Draft saved for ' + data.patch.pageTitle + '.\n' + data.patch.summary;
  const blast = data.blastRadius || (data.impactedNodes ? data : null);
  const reports = data.drift?.reports || data.reports;
  const lines = [];
  if (blast) {
    lines.push(`${blast.rootId} affects ${plural(blast.impactedCount, 'issue')} across ${plural(blast.crossProjectCount, 'other project')}. Impact score ${blast.score}/100.`);
    if (blast.impactedCount) lines.push('Review first  ' + blast.criticalPath.join(' → '));
  }
  if (reports?.length === 0) lines.push('No linked page was available for comparison.');
  for (const report of reports || []) {
    lines.push(`${report.pageTitle} scored ${report.score}/100 for drift.`);
    if (report.suggestedPatch) lines.push(report.suggestedPatch);
  }
  return lines.join('\n');
}

export function startPanel(transport) {
  const select = byId('issue-select');
  const depth = byId('depth');
  const refresh = byId('sync-btn');
  let currentKey;
  let fixture = false;
  let revision = 0;
  let displayedReport;

  async function loadOverview() {
    const data = await transport.overview();
    fixture = data.mode === 'local-mock';
    byId('mode').textContent = fixture ? 'Local sample' : 'Local REST preview';
    select.hidden = false;
    select.replaceChildren(...data.issues.map(item => new Option(item.issueKey + ' · ' + item.driftSeverity.toLowerCase(), item.issueKey)));
    if (!data.issues.some(item => item.issueKey === currentKey)) currentKey = data.issues[0]?.issueKey;
    if (!currentKey) throw new Error('No recent Jira issues are visible. Check your site and access.');
    select.value = currentKey;
  }

  function editSample(report) {
    const details = document.createElement('details');
    details.append(element('summary', 'Try a different page revision'));
    const page = displayedReport.linkedPages.find(item => item.id === report.pageId);
    const field = document.createElement('textarea');
    field.setAttribute('aria-label', 'Sample page text');
    field.rows = 5;
    field.value = page.body.replace(/<[^>]*>/g, ' ').trim();
    const apply = button('Recheck sample', async () => {
      if (!field.value.trim()) throw new Error('Enter the revised page text.');
      const key = currentKey;
      await transport.simulate(report.pageId, field.value);
      if (key === currentKey) await load(key, true);
    });
    details.append(field, apply);
    return details;
  }

  function renderReview(data) {
    const list = byId('drift-list');
    list.replaceChildren();
    const reports = data.drift.reports;
    byId('drift-count-label').textContent = plural(reports.length, 'page') + ' checked';
    if (!reports.length) {
      list.append(element('p', 'Add a same-site Confluence page as a Jira web link, then refresh. Use a full page URL that includes the page ID.'));
    }
    for (const report of reports) {
      const article = element('article');
      const title = transport.openPage
        ? button(report.pageTitle, () => transport.openPage(report.pageId), 'link')
        : element('strong', report.pageTitle);
      article.append(title, element('p', `${report.score}/100 drift · ${report.lagDays} days behind Jira`, 'meta'));
      for (const conflict of report.numericConflicts) {
        const row = element('div', '', 'difference');
        row.append(element('strong', conflict.context), element('span', 'Confluence ' + conflict.pageValue),
          element('span', '→'), element('b', 'Jira ' + conflict.issueValue));
        article.append(row);
      }
      if (report.missingIdentifiers.length) {
        const tokens = element('div', '', 'tokens');
        tokens.append(...report.missingIdentifiers.map(token => element('code', token)));
        article.append(element('p', 'Missing from this page', 'meta'), tokens);
      }
      if (report.suggestedPatch) {
        const staged = data.stagedPatches.some(p => p.pageId === report.pageId);
        const draft = element('div', '', 'draft');
        const text = element('p', report.suggestedPatch);
        const state = element('span', staged ? 'Saved for review' : '', 'saved');
        const save = button('Save draft', async node => {
          const result = await transport.stage(data.issue.id, report.pageId, report.suggestedPatch);
          if (!result.staged) throw new Error(result.reason);
          state.textContent = 'Saved for review';
          node.hidden = true;
        }, 'primary stage-patch-btn');
        save.hidden = staged;
        const copy = button('Copy text', async node => {
          try {
            await navigator.clipboard.writeText(report.suggestedPatch);
            node.textContent = 'Copied';
          } catch {
            const selection = window.getSelection();
            selection.selectAllChildren(text);
            node.textContent = 'Press Ctrl+C';
          }
        });
        const actions = element('div', '', 'actions');
        actions.append(save, state, copy);
        draft.append(element('strong', 'Suggested correction'), text, actions, element('small', 'Saving a draft leaves Confluence unchanged.'));
        article.append(draft);
      } else {
        article.append(element('p', 'No conflicting values or missing references to review.', 'saved'));
      }
      if (fixture) article.append(editSample(report));
      list.append(article);
    }
  }

  function renderBlast(blast) {
    const list = byId('blast-list');
    list.replaceChildren();
    if (!blast.impactedCount) list.append(element('p', 'No downstream tickets found within the selected depth.'));
    if (blast.truncated) list.append(element('p', 'The graph reached the issue limit. More links may exist.'));
    for (const node of blast.impactedNodes) {
      const row = element('article', '', 'dependency');
      const key = transport.openIssue
        ? button(node.id, () => transport.openIssue(node.id), 'link')
        : button(node.id, () => load(node.id), 'link');
      const heading = element('div', '', 'heading');
      heading.append(key, element('span', node.status + ' · ' + node.priority + ' priority'));
      row.append(heading, element('p', node.title), element('small', node.path.join(' → ')));
      list.append(row);
    }
  }

  async function load(key, refreshList = false) {
    const request = ++revision;
    currentKey = key;
    byId('report').hidden = true;
    refresh.disabled = true;
    showNotice('Reading issue links...');
    try {
      if (transport.overview && refreshList) await loadOverview();
      if (request !== revision) return;
      if (transport.overview) select.value = currentKey;
      const data = await transport.analyze(currentKey, Number(depth.value));
      if (request !== revision) return;
      if (!data.found) throw new Error(data.error || 'This issue could not be read.');
      displayedReport = data;
      currentKey = data.issue.id;
      byId('issue-key-pill').textContent = currentKey;
      byId('issue-status-pill').textContent = data.issue.status;
      byId('issue-priority').textContent = data.issue.priority + ' priority';
      byId('issue-title').textContent = data.issue.title;
      score('drift', data.drift.maxScore, data.drift.severity);
      score('blast', data.blastRadius.score, data.blastRadius.severity);
      byId('impact-count').textContent = data.blastRadius.impactedCount;
      byId('cross-project-text').textContent = plural(data.blastRadius.crossProjectCount, 'other project');
      renderReview(data);
      renderBlast(data.blastRadius);
      showNotice((data.warnings || []).join(' '));
      byId('report').hidden = false;
    } catch (error) {
      if (request === revision) showNotice(error.message);
    } finally {
      if (request === revision) refresh.disabled = false;
    }
  }

  depth.addEventListener('change', () => load(currentKey));
  refresh.addEventListener('click', async () => {
    try {
      if (transport.sync) await transport.sync();
      await load(currentKey, true);
    } catch (error) {
      showNotice(error.message);
    }
  });

  if (transport.action) {
    const form = byId('rovo-form');
    const input = byId('rovo-input');
    const output = byId('rovo-output');
    byId('rovo').hidden = false;
    select.addEventListener('change', () => load(select.value));
    form.addEventListener('submit', async event => {
      event.preventDefault();
      try {
        const response = await transport.action(currentKey, input.value.trim());
        output.textContent = formatAnswer(response);
        if (response.data.staged) await load(currentKey);
      } catch (error) {
        output.textContent = error.message;
      }
    });
    for (const chip of document.querySelectorAll('[data-prompt]')) {
      chip.addEventListener('click', () => {
        input.value = chip.dataset.prompt + ' ' + currentKey;
        form.requestSubmit();
      });
    }
  } else {
    byId('mode').textContent = 'Jira';
  }
  load(undefined, true);
}

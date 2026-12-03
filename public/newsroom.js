'use strict';

(() => {
  const root = document.querySelector('[data-sport-page="newsroom"]');
  if (!root) return;
  const content = root.querySelector('#sport-content');
  const status = root.querySelector('#sport-status');
  const endpoint = '/api/admin/newsroom';
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
  const date = (stamp) => stamp ? escape(new Date(stamp).toLocaleString()) : '—';
  const button = (label, extra = '') => `<button type="submit" class="button button-outline" ${extra}>${label}</button>`;
  const field = (label, name, options = '') => `<label>${label}<input name="${name}" ${options}></label>`;
  const checked = (value) => value ? 'checked' : '';
  function localDateTime(value) {
    if (!value) return '';
    const timestamp = new Date(value);
    return new Date(timestamp.getTime() - timestamp.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }
  const titles = { daily_story: 'Daily Stories', preview: 'Previews', match_report: 'Match reports',
    predicted_lineup: 'Predicted lineups', analysis: 'Tactical analyses', roundup: 'Roundups', community: 'Community submissions' };
  const stageLabels = { before: 'Before kickoff', midway: 'Midway roundup', after: 'Full-time roundup' };
  let roundupDate = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Indian/Mauritius' }).format(new Date());
  let roundupVersion = 0;

  async function request(path, method = 'GET', body) {
    const response = await fetch(path, { method, ...(body !== undefined ? {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : {}) });
    if (response.status === 204) return null;
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'This newsroom action could not be completed.');
    return result;
  }

  function competitionForm(competition) {
    const adding = !competition;
    const values = competition || {};
    return `<form class="sport-community-form" data-newsroom="competition" data-id="${escape(values.id)}">
      ${field('Competition name', 'name', `value="${escape(values.name)}" maxlength="140" required`)}
      ${field('Season starting year', 'season', `type="number" min="1800" max="2200" value="${values.season ?? new Date().getUTCFullYear()}" required`)}
      ${field('Priority', 'priority', `type="number" min="-1000" max="1000" value="${values.priority ?? 0}" required`)}
      <label class="sport-check"><input name="enabled" type="checkbox" ${checked(values.enabled)}> Enabled</label>
      ${button(adding ? 'Add competition' : 'Save competition')}</form>`;
  }

  function fixtureForm(fixture, competitions) {
    const adding = !fixture;
    const values = fixture || {};
    return `<form class="sport-community-form" data-newsroom="${adding ? 'createFixture' : 'fixture'}" data-id="${escape(values.id)}">
      ${adding ? `<label>Competition<select name="competitionId" required><option value="">Choose a competition</option>
        ${competitions.filter((entry) => entry.enabled).map((entry) => `<option value="${escape(entry.id)}">${escape(entry.name)}</option>`).join('')}</select></label>
        ${field('Home club', 'home', 'maxlength="100" required')}${field('Away club', 'away', 'maxlength="100" required')}`
        : `<label>Publication status<select name="status" required>${Object.entries({
          scheduled: 'Scheduled', postponed: 'Postponed', cancelled: 'Cancelled', completed: 'Full-time result',
        }).map(([key, label]) => `<option value="${key}" ${values.status === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`}
      ${field('Local kickoff time', 'kickoff', `type="datetime-local" value="${localDateTime(values.kickoffAt)}" required`)}
      ${field('Venue', 'venue', `maxlength="120" value="${escape(values.venue)}"`)}
      ${field('Round', 'round', `maxlength="120" value="${escape(values.round)}"`)}
      ${field('Fixture source URL', 'fixtureSource', `type="url" maxlength="1000" value="${escape(values.fixtureSource)}" required`)}
      ${adding ? '' : `${field('Home score', 'homeScore', `type="number" min="0" max="100" value="${values.homeScore ?? ''}"`)}
        ${field('Away score', 'awayScore', `type="number" min="0" max="100" value="${values.awayScore ?? ''}"`)}
        ${field('Result source URL', 'resultSource', `type="url" maxlength="1000" value="${escape(values.resultSource)}"`)}
        <label>Verified result summary<textarea name="resultNote" maxlength="500">${escape(values.resultNote)}</textarea></label>`}
      <label class="sport-check"><input name="featured" type="checkbox" ${checked(values.featured)}> Featured match</label>
      ${button(adding ? 'Publish fixture' : 'Save fixture or result')}</form>`;
  }

  function coverageForm(fixture) {
    return `<details><summary>Link a preview or match report</summary><form class="sport-community-form" data-newsroom="linkCoverage"
      data-id="${escape(fixture.id)}">${field('Story ID or slug', 'story', 'maxlength="180" required')}
      <label>Coverage type<select name="kind" required><option value="preview">Preview</option>
      ${fixture.status === 'completed' ? '<option value="match_report">Match report</option><option value="analysis">Analysis</option>' : ''}</select></label>
      ${button('Link story')}</form></details>`;
  }

  function teamNewsForm(fixture) {
    return `<details><summary>Add sourced team news</summary><form data-newsroom="teamNews" data-id="${escape(fixture.id)}" class="sport-community-form">
      <label>Club<select name="teamId" required><option value="${escape(fixture.homeId)}">${escape(fixture.home)}</option><option value="${escape(fixture.awayId)}">${escape(fixture.away)}</option></select></label>
      <label>Verification<select name="confidence" required><option value="reported">Reported</option><option value="confirmed">Confirmed</option><option value="unverified">Unverified</option></select></label>
      ${field('Headline', 'headline', 'minlength="5" maxlength="160" required')}
      ${field('Source URL', 'sourceUrl', 'type="url" maxlength="1000" required')}
      ${field('Reported at', 'reportedAt', 'type="datetime-local" required')}
      <label>Details<textarea name="detail" minlength="5" maxlength="1000" required></textarea></label>
      ${button('Publish sourced report')}</form></details>`;
  }

  function midwayForm(fixture) {
    const note = fixture.midway || {};
    return `<form class="sport-community-form" data-newsroom="midway" data-id="${escape(fixture.id)}">
      ${field('Half-time home score', 'homeScore', `type="number" min="0" max="100" value="${note.homeScore ?? ''}" required`)}
      ${field('Half-time away score', 'awayScore', `type="number" min="0" max="100" value="${note.awayScore ?? ''}" required`)}
      ${field('Local time of update', 'observedAt', `type="datetime-local" value="${localDateTime(note.observedAt)}" required`)}
      ${field('Source URL', 'sourceUrl', `type="url" maxlength="1000" value="${escape(note.url)}" required`)}
      <label>Key detail<textarea name="note" maxlength="500">${escape(note.note)}</textarea></label>
      ${button('Save half-time note')}</form>`;
  }

  async function loadRoundupDesk() {
    const target = content.querySelector('#newsroom-roundup-content');
    if (!target) return;
    const version = ++roundupVersion;
    const datePath = `${endpoint}/matchdays/${encodeURIComponent(roundupDate)}`;
    target.textContent = 'Loading roundup coverage…';
    try {
      const { edition, fixtures, coverage, images } = await request(datePath);
      if (version !== roundupVersion || !target.isConnected) return;
      if (!edition) {
        target.innerHTML = `<p>${fixtures.length} ${fixtures.length === 1 ? 'fixture' : 'fixtures'} on this date.</p>
          <form data-newsroom="createMatchday">${button('Mark as a big matchday')}</form>`;
        return;
      }
      target.innerHTML = `<ul class="sport-admin-list sport-roundup-progress">
        ${coverage.map(({ stage, ready, verified, total, story }) => `<li><strong>${stageLabels[stage]}</strong>
          <p>${verified} of ${total} fixtures sourced${story ? ` · ${escape(story.status.replaceAll('_', ' '))}` : ''}</p>
          ${story?.status === 'published' ? `<a href="/article/${encodeURIComponent(story.slug)}">Read roundup</a>` : ''}
          ${story?.status === 'pending_review' ? '<button class="button button-outline" data-review-queue>Review drafts</button>' : ''}
          ${ready && (!story || (story.status === 'pending_review' && story.canRefresh))
            ? `<form data-newsroom="roundup" data-id="${stage}">${button(story ? 'Refresh draft from sources' : 'Prepare draft')}</form>` : ''}</li>`).join('')}
        </ul>
        ${fixtures.length ? `<details><summary>Record sourced half-time notes</summary><ul class="sport-admin-list">
          ${fixtures.map((fixture) => `<li><strong>${escape(fixture.home)} v ${escape(fixture.away)}</strong>
            <p>${date(fixture.kickoffAt)} · ${escape(fixture.status)}${fixture.midway ? ' · Half-time note saved' : ''}</p>
            ${Date.parse(fixture.kickoffAt) <= Date.now() && !['cancelled','postponed','completed'].includes(fixture.status)
              ? midwayForm(fixture) : ''}</li>`).join('')}</ul></details>` : ''}
        <div class="sport-roundup-cover-setup">
          <h3>Shared Matchday still</h3>
          ${edition.asset ? `<p>${escape(edition.asset.title)}</p>` : edition.mediaRequestId
            ? '<p>Higgsfield brief queued in the <a href="#newsroom-media">still-image library</a>.</p>'
            : '<form data-newsroom="coverBrief">' + button('Queue Higgsfield still brief') + '</form>'}
          ${images.length ? `<form data-newsroom="matchdayCover" class="sport-community-form">
            <label>Reuse a library still<select name="assetId" required><option value="">Choose a still image</option>
              ${images.map((image) => `<option value="${escape(image.id)}" ${edition.asset?.id === image.id ? 'selected' : ''}>${escape(image.title)}</option>`).join('')}
            </select></label>${button('Save shared cover')}</form>` : ''}
        </div>`;
    } catch (error) { if (version === roundupVersion && target.isConnected) target.textContent = error.message; }
  }

  function mediaRequest(row) {
    const estimate = row.estimate == null ? 'Cost pending' : `${row.estimate} estimated credits`;
    const actions = row.status === 'pending'
      ? `<form data-newsroom="mediaRequest" data-id="${row.id}" class="sport-community-form">
          ${field('Credit estimate', 'estimate', `type="number" min="0" max="100" step=".01" value="${row.estimate ?? ''}"`)}
          ${button('Save estimate', 'value="estimate"')}${button('Approve and reserve', 'value="approve"')}${button('Reject', 'value="reject"')}</form>`
      : row.status === 'approved' ? `<form data-newsroom="mediaRequest" data-id="${row.id}" class="sport-community-form">
          ${field('Actual credits', 'actual', `type="number" min="0" max="${row.estimate}" step=".01" required`)}
          ${field('Hosted image URL', 'url', 'type="url" maxlength="1000"')}${field('Alt text', 'alt', 'maxlength="250"')}
          ${field('Attribution', 'attribution', 'maxlength="300"')}${field('License', 'license', 'maxlength="300"')}
          ${button('Import completed still', 'value="completed"')}${button('Record failed generation', 'value="failed"')}</form>` : '';
    return `<li><strong>${escape(row.title)}</strong><p>${escape(row.status)} · ${estimate}${row.actual != null ? ` · ${row.actual} spent` : ''}${row.model ? ` · ${escape(row.model)}` : ''}</p>
      <details><summary>Image brief</summary><p>${escape(row.prompt)}</p></details>${actions}</li>`;
  }

  function mediaBlock(media) {
    const budget = media.budget;
    return `<section class="sport-admin-section" id="newsroom-media"><h2>Still-image library</h2>
      <p>Recorded subscription usage. Generation takes place outside the Gazette.</p>
      ${budget ? `<p>${budget.spent} spent · ${budget.reserved} reserved · ${Math.round((budget.limit - budget.spent - budget.reserved) * 100) / 100} available of ${budget.limit} credits</p>`
        : `<form class="sport-community-form" data-newsroom="cycle">
          ${field('Billing cycle start', 'startsOn', 'type="date" required')}
          ${field('Next billing date', 'endsOn', 'type="date" required')}
          ${field('Credit limit', 'limit', 'type="number" min="0" max="100" step=".01" value="100" required')}
          ${button('Create billing cycle')}</form>`}
      <details><summary>New still-image brief</summary><form class="sport-community-form" data-newsroom="mediaCreate">
        ${field('Title', 'title', 'maxlength="160" required')}${field('Model', 'model', 'maxlength="120"')}
        ${field('Estimated credits', 'estimate', 'type="number" min="0" max="100" step=".01"')}
        <label>Still-image brief<textarea name="prompt" maxlength="4000" required></textarea></label>
        ${button('Queue image brief')}</form></details>
      <ul class="sport-admin-list">${media.requests.map(mediaRequest).join('')}</ul>
      ${media.assets.length ? `<h3>Imported stills</h3><label>Search library<input id="media-asset-search" type="search"></label>
        <ul class="sport-admin-list">${media.assets.map((asset) => `<li data-media-asset><a href="${escape(asset.url)}" rel="noopener noreferrer">${escape(asset.title)}</a>
          <p>${escape(asset.attribution)} · ${escape(asset.license)}${asset.aiGenerated ? ' · AI-generated illustration' : ''}</p>
          <button type="button" class="button button-outline" data-copy-asset="${escape(asset.url)}">Copy image URL</button></li>`).join('')}</ul>` : ''}
    </section>`;
  }

  let version = 0;
  async function refresh(message = '') {
    const requestVersion = ++version;
    try {
      const [desk, media] = await Promise.all([request(endpoint), request(`${endpoint}/media`)]);
      if (version !== requestVersion) return;
      status.textContent = message;
      const { queue, competitions, fixtures, reports, automation, generation, teamNews, published } = desk;
      content.innerHTML = `<section class="sport-admin-section"><h2>Editorial queue</h2>
        <p>${queue.length ? queue.map(({ kind, count }) => `${count} ${escape(titles[kind] || kind)}`).join(' · ') : 'No stories are awaiting review.'}</p>
        <button class="button button-lime" data-review-queue>Open review queue</button>
        ${published.length ? `<details><summary>Recently published newsroom stories</summary><ul class="sport-admin-list">
          ${published.map((story) => `<li><a href="/article/${encodeURIComponent(story.slug)}">${escape(story.title)}</a>
            <form data-newsroom="reopenStory" data-id="${escape(story.id)}" data-revision="${escape(story.revision)}">${button('Unpublish for correction')}</form></li>`).join('')}
          </ul></details>` : ''}</section>
        <section class="sport-admin-section"><h2>Competition coverage</h2>
          ${competitions.map((entry) => `<details><summary>${escape(entry.name)} · ${entry.enabled ? 'Enabled' : 'Paused'}</summary>${competitionForm(entry)}</details>`).join('')}
          <details><summary>Add competition</summary>${competitionForm()}</details></section>
        <section class="sport-admin-section"><h2>Editorial automation</h2>
          <form class="sport-community-form" data-newsroom="automation">
            <label class="sport-check"><input name="dailyEnabled" type="checkbox" ${checked(automation.dailyEnabled)}> Generate Daily Stories drafts</label>
            <label class="sport-check"><input name="fixtureEnabled" type="checkbox" ${checked(automation.fixtureEnabled)}> Generate match drafts</label>
            ${field('Match drafts per UTC day', 'dailyLimit', `type="number" min="0" max="8" value="${automation.dailyLimit}" required`)}
            ${button('Save editorial automation')}</form>
          ${generation.length ? `<ul class="sport-admin-list">${generation.map((job) => `<li>
            <strong>${escape(titles[job.kind] || job.kind)} · ${escape(job.state)}</strong>
            <p>${date(job.startedAt)}${job.inputTokens != null ? ` · ${job.inputTokens} input tokens` : ''}${job.outputTokens != null ? ` · ${job.outputTokens} output tokens` : ''}</p>
            ${job.failure ? `<p>${escape(job.failure)}</p>` : ''}</li>`).join('')}</ul>` : '<p>No generation attempts are recorded yet.</p>'}</section>
        <section class="sport-admin-section"><h2>Matchday roundups</h2>
          <p>Prepare one story per stage once sourced coverage reaches more than half the fixtures in the enabled competitions.</p>
          <label for="newsroom-roundup-date">Matchday date (Mauritius)</label>
          <input type="date" id="newsroom-roundup-date" value="${escape(roundupDate)}">
          <div id="newsroom-roundup-content" aria-live="polite"></div></section>
        <section class="sport-admin-section"><h2>Fixture desk</h2>
          <details><summary>Add a sourced fixture</summary>${fixtureForm(null, competitions)}</details>
          ${fixtures.length ? `<ul class="sport-admin-list">${fixtures.map((fixture) => `<li><strong>${escape(fixture.home)} v ${escape(fixture.away)}</strong>
            <p>${date(fixture.kickoffAt)} · ${escape(fixture.status.replaceAll('_', ' '))}</p>
            <details><summary>Edit fixture or record result</summary>${fixtureForm(fixture, competitions)}</details>
            ${coverageForm(fixture)}${teamNewsForm(fixture)}</li>`).join('')}</ul>` : '<p>No fixtures have been added.</p>'}
          ${teamNews.length ? `<h3>Published team news</h3><ul class="sport-admin-list">${teamNews.map((item) => `<li>
            <a href="/matchday/fixture/${encodeURIComponent(item.fixtureId)}">${escape(item.headline)}</a> · ${escape(item.confidence)}
            <form data-newsroom="withdrawNews" data-id="${escape(item.id)}">${button('Withdraw report')}</form></li>`).join('')}</ul>` : ''}</section>
        <section class="sport-admin-section"><h2>Reported match comments</h2>
          ${reports.length ? `<ul class="sport-admin-list">${reports.map((report) => `<li><p>${escape(report.body)} · ${report.reports} reports</p>
          <form data-newsroom="hideComment" data-id="${escape(report.id)}">${button('Hide comment')}</form></li>`).join('')}</ul>` : '<p>No reported comments await moderation.</p>'}</section>
        ${mediaBlock(media)}`;
      loadRoundupDesk();
    } catch (error) {
      if (version !== requestVersion) return;
      status.textContent = error.message;
      if (!document.documentElement.dataset.gazetteAccount) content.innerHTML = '<button class="button button-outline" data-action="account">Sign in</button>';
      else content.replaceChildren();
    }
  }

  root.addEventListener('input', (event) => {
    if (event.target.id !== 'media-asset-search') return;
    const search = event.target.value.trim().toLowerCase();
    root.querySelectorAll('[data-media-asset]').forEach((item) => { item.hidden = !item.textContent.toLowerCase().includes(search); });
  });
  root.addEventListener('change', (event) => {
    if (event.target.id !== 'newsroom-roundup-date' || !event.target.value) return;
    roundupDate = event.target.value;
    loadRoundupDesk();
  });
  root.addEventListener('click', async (event) => {
    const target = event.target.closest('[data-copy-asset]');
    if (!target) return;
    try { await navigator.clipboard.writeText(target.dataset.copyAsset); status.textContent = 'Image URL copied.'; }
    catch { status.textContent = 'Copy the image URL from the asset link.'; }
  });
  root.addEventListener('submit', async (event) => {
    const form = event.target;
    const action = form.dataset.newsroom;
    if (!action) return;
    event.preventDefault();
    const submitter = event.submitter || form.querySelector('button[type="submit"]');
    if (!submitter) return;
    const data = Object.fromEntries(new FormData(form));
    const id = encodeURIComponent(form.dataset.id || '');
    const datePath = `${endpoint}/matchdays/${encodeURIComponent(roundupDate)}`;
    const number = (key) => data[key] === '' || data[key] === undefined ? null : Number(data[key]);
    const controls = {
      automation: ['PUT', `${endpoint}/automation`, { dailyEnabled: Boolean(data.dailyEnabled),
        fixtureEnabled: Boolean(data.fixtureEnabled), dailyLimit: number('dailyLimit') }],
      competition: ['PUT', `${endpoint}/competition`, { ...data, id: form.dataset.id || null, season: number('season'), priority: number('priority'), enabled: Boolean(data.enabled) }],
      createFixture: ['POST', `${endpoint}/fixtures`, { ...data, kickoff: data.kickoff ? new Date(data.kickoff).toISOString() : null, featured: Boolean(data.featured) }],
      fixture: ['PUT', `${endpoint}/fixture/${id}`, { ...data, kickoff: data.kickoff ? new Date(data.kickoff).toISOString() : null,
        homeScore: number('homeScore'), awayScore: number('awayScore'), featured: Boolean(data.featured) }],
      createMatchday: ['POST', datePath, {}],
      roundup: ['POST', `${datePath}/roundups/${id}`, {}],
      midway: ['PUT', `${datePath}/midway/${id}`, { ...data, homeScore: number('homeScore'), awayScore: number('awayScore'),
        observedAt: data.observedAt ? new Date(data.observedAt).toISOString() : null }],
      coverBrief: ['POST', `${datePath}/cover-brief`, {}],
      matchdayCover: ['PUT', `${datePath}/cover`, data],
      linkCoverage: ['PUT', `${endpoint}/fixture/${id}/story`, data],
      teamNews: ['POST', `${endpoint}/team-news`, { ...data, fixtureId: form.dataset.id,
        reportedAt: data.reportedAt ? new Date(data.reportedAt).toISOString() : null }],
      withdrawNews: ['DELETE', `${endpoint}/team-news/${id}`],
      reopenStory: ['POST', `/api/admin/story-submissions/${id}/decision`, { decision: 'reopen', revision: form.dataset.revision }],
      hideComment: ['DELETE', `/api/admin/matchday/comments/${id}`],
      cycle: ['POST', `${endpoint}/media/cycle`, { ...data, limit: number('limit') }],
      mediaCreate: ['POST', `${endpoint}/media/requests`, { ...data, estimate: number('estimate') }],
      mediaRequest: ['POST', `${endpoint}/media/requests/${id}`, { ...data, decision: submitter.value, actual: number('actual'), estimate: number('estimate') }],
    };
    submitter.disabled = true;
    try {
      const [method, url, body] = controls[action];
      await request(url, method, body);
      await refresh('Saved.');
    } catch (error) { status.textContent = error.message; }
    finally { submitter.disabled = false; }
  });
  document.addEventListener('gazette:session', () => refresh());
  refresh();
})();

'use strict';

(() => {
  const page = document.querySelector('[data-sport-page]');
  const strip = document.getElementById('home-matchday');
  if (!page && !strip) return;

  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
  const urlId = (value) => encodeURIComponent(value);
  const formatTime = (value) => new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const formatDay = (value) => new Date(value).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const dayValue = (date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
  const startOf = (day) => new Date(`${day}T00:00:00`);
  const shiftDate = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const query = new URLSearchParams(location.search);
  const itemId = location.pathname.split('/').filter(Boolean).at(-1) || '';
  const content = document.getElementById('sport-content');
  const status = document.getElementById('sport-status');
  const demo = document.getElementById('sport-demo');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const dateChoice = query.get('date');
  const labels = {
    scheduled: 'Scheduled', unconfirmed: 'Kick-off TBC', delayed: 'Delayed', postponed: 'Postponed',
    cancelled: 'Cancelled', completed: 'Full-time', awarded: 'Awarded',
  };
  const tally = (match) => match.homeScore != null && match.awayScore != null ? `${match.homeScore}–${match.awayScore}` : 'v';
  const matchStatus = (match) => match.status === 'scheduled' && Date.parse(match.kickoffAt) <= Date.now()
    ? 'Result pending' : labels[match.status] || 'Status unavailable';
  const matchUrl = (id) => `/matchday/fixture/${urlId(id)}`;
  const clubUrl = (id) => `/matchday/club/${urlId(id)}`;
  const competitionUrl = (id) => `/matchday/competition/${urlId(id)}`;
  const motion = (element, keyframes, duration = 380) => {
    if (!reducedMotion.matches && element?.animate) element.animate(keyframes, { duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  };

  async function api(path, options) {
    const response = await fetch(path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'The Gazette could not load this page.');
    return data;
  }
  const writeOptions = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const signedIn = () => Boolean(document.documentElement.dataset.gazetteAccount);
  let cloudClubs = [];
  async function loadCloudClubs() {
    try { cloudClubs = signedIn() ? (await api('/api/matchday/favourites')).items : []; }
    catch { cloudClubs = []; }
  }

  function leagueLink(competition) {
    return `<a href="${competitionUrl(competition.id)}">${escape(competition.name)}</a>`;
  }

  function flag(match) {
    return `<span class="sport-state">${escape(matchStatus(match))}</span>`;
  }

  function matchRow(match, showDate = false) {
    return `<li><a class="sport-match-row" href="${matchUrl(match.id)}">
      <span class="sport-club home">${escape(match.home.name)}</span><strong class="sport-score">${tally(match)}</strong>
      <span class="sport-club away">${escape(match.away.name)}</span>
      <span class="sport-match-meta">${flag(match)} <time datetime="${escape(match.kickoffAt)}">${escape(showDate ? `${formatDay(match.kickoffAt)} · ${formatTime(match.kickoffAt)}` : formatTime(match.kickoffAt))}</time></span>
    </a></li>`;
  }

  function tableRows(matches, showDate = false) {
    const groups = new Map();
    for (const match of matches) {
      if (!groups.has(match.competition.id)) groups.set(match.competition.id, { competition: match.competition, items: [] });
      groups.get(match.competition.id).items.push(match);
    }
    return [...groups.values()].map(({ competition, items }) => `<section class="sport-league">
      <h2>${leagueLink(competition)}</h2><ul class="sport-match-list">${items.map((match) => matchRow(match, showDate)).join('')}</ul>
    </section>`).join('');
  }

  function featuredMatch(match) {
    return `<section class="sport-feature" aria-label="Featured match">
      <div class="sport-feature-copy"><p class="sport-feature-kicker">${escape(match.competition.name)} ${flag(match)}</p>
        <h2><a href="${matchUrl(match.id)}">${escape(match.home.name)} <span>${tally(match)}</span> ${escape(match.away.name)}</a></h2>
        <p>${match.venue ? `${escape(match.venue)} · ` : ''}${escape(formatTime(match.kickoffAt))}</p>
        <a class="button button-lime" href="${matchUrl(match.id)}">Open match coverage</a></div>
      <div class="sport-field-art" aria-hidden="true"><span></span></div>
    </section>`;
  }

  function renderRoundups(payload) {
    if (!payload.items?.length) return '';
    const stages = { before: 'Before kickoff', midway: 'Midway roundup', after: 'Full-time roundup' };
    const asset = payload.cover;
    const cover = asset && (/^https:\/\//.test(asset.url || '') || asset.url === '/public/matchday-higgsfield-cover.webp')
      ? `<figure class="sport-roundup-cover"><img src="${escape(asset.url)}" alt="${escape(asset.alt)}" width="${asset.width || 1280}" height="${asset.height || 720}" loading="lazy">
          <figcaption>${asset.aiGenerated ? 'AI-generated illustration · ' : ''}${/^https:\/\//.test(asset.sourceUrl || '') ? `<a href="${escape(asset.sourceUrl)}">${escape(asset.attribution)}</a>` : escape(asset.attribution)}
            ${/^https:\/\//.test(asset.licenseUrl || '') ? ` · <a href="${escape(asset.licenseUrl)}">${escape(asset.license)}</a>` : ''}</figcaption></figure>` : '';
    return `<section class="sport-roundups" aria-labelledby="sport-roundups-title">
      <h2 id="sport-roundups-title">Matchday roundups</h2>
      <div class="sport-roundup-layout">${cover}<ol class="sport-roundup-list">${payload.items.map((story) => `<li>
        <p class="sport-roundup-stage">${stages[story.stage] || 'Matchday'}${story.total ? ` · ${escape(story.verified)} of ${escape(story.total)} fixtures` : ''}</p>
        <h3>${story.slug ? `<a href="/article/${urlId(story.slug)}">${escape(story.title)}</a>` : escape(story.title)}</h3>
        <p>${escape(story.excerpt)}</p></li>`).join('')}</ol></div></section>`;
  }

  const featured = (matches) => matches.find((match) => match.featured) || matches[0];

  async function loadStrip() {
    try {
      const today = startOf(dayValue(new Date()));
      const params = new URLSearchParams({ from: today.toISOString(), to: shiftDate(today, 1).toISOString() });
      const data = await api(`/api/matchday?${params}`);
      if (data.demo) strip.querySelector('.sport-notice').hidden = false;
      const match = featured(data.items || []);
      if (match) strip.querySelector('.home-matchday-body').innerHTML = matchRow(match);
    } catch {
      // Keep the editorial homepage useful while match data is unavailable.
    }
  }

  function navState() {
    const section = { daily: '/daily-stories', tactical: '/tactical-room' }[page.dataset.sportPage] || '/matchday';
    document.querySelectorAll('.main-nav a,.mobile-nav a').forEach((link) => {
      if (link.getAttribute('href') === section && page.dataset.sportPage !== 'newsroom') {
        link.setAttribute('aria-current', 'page');
        link.classList.add('is-current');
      }
    });
  }

  function initializeList() {
    const selectedDate = /^\d{4}-\d{2}-\d{2}$/.test(dateChoice || '') && !Number.isNaN(startOf(dateChoice).getTime())
      ? dateChoice : dayValue(new Date());
    content.innerHTML = `<div class="sport-filters">
      <div class="sport-date"><button type="button" data-date-step="-1" aria-label="Previous day">‹</button>
        <label class="sr-only" for="sport-date">Fixture date</label><input id="sport-date" type="date" value="${selectedDate}">
        <button type="button" data-date-step="1" aria-label="Next day">›</button><button type="button" data-today>Today</button></div>
      <div class="sport-filters-fields">
        <label>Competition<select id="sport-competition"><option value="">All competitions</option></select></label>
        <label>Match status<select id="sport-filter-status"><option value="">All matches</option><option value="upcoming">Upcoming</option><option value="finished">Results</option></select></label>
        <label>Search matches<input id="sport-search" type="search" placeholder="Club or competition" maxlength="100"></label>
        <label class="sport-favourite-filter" hidden><input id="sport-favourites" type="checkbox"> Favourite clubs</label>
      </div></div><p class="sport-local-time">Kick-offs in ${escape(timeZone.replaceAll('_', ' '))}</p>
      <div id="sport-roundups"></div><div id="sport-featured"></div><div id="sport-fixtures"></div>`;

    const date = content.querySelector('#sport-date');
    const competition = content.querySelector('#sport-competition');
    const statusFilter = content.querySelector('#sport-filter-status');
    const search = content.querySelector('#sport-search');
    const favourites = content.querySelector('#sport-favourites');
    const listing = content.querySelector('#sport-fixtures');
    const feature = content.querySelector('#sport-featured');
    const roundups = content.querySelector('#sport-roundups');
    let competitionId = query.get('competition') || '';
    statusFilter.value = ['upcoming', 'finished'].includes(query.get('status')) ? query.get('status') : '';
    search.value = query.get('q') || '';
    let version = 0;
    let delay;
    let signature = '';
    let lastFeatured = '';
    let roundupDate;

    async function loadRoundups(day) {
      if (roundupDate === day) return;
      roundupDate = day;
      roundups.replaceChildren();
      try {
        const payload = await api(`/api/matchday/roundups?date=${urlId(day)}`);
        if (roundupDate === day) roundups.innerHTML = renderRoundups(payload);
      } catch {
        if (roundupDate === day) roundupDate = undefined;
      }
    }

    async function refresh(change = false) {
      const previous = ++version;
      if (!date.value) return;
      loadRoundups(date.value);
      const from = startOf(date.value);
      const to = shiftDate(from, 1);
      const params = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() });
      if (competitionId) params.set('competition', competitionId);
      if (statusFilter.value) params.set('status', statusFilter.value);
      if (search.value.trim()) params.set('q', search.value.trim());
      if (change) {
        const url = new URL(location.href);
        url.search = new URLSearchParams([...params].filter(([name]) => name !== 'from' && name !== 'to'));
        url.searchParams.set('date', date.value);
        history.replaceState(null, '', url);
        status.textContent = 'Loading matches…';
      }
      try {
        const payload = await api(`/api/matchday?${params}`);
        if (previous !== version) return;
        demo.hidden = !payload.demo;
        if (competition.options.length !== payload.competitions.length + 1 || competition.value !== competitionId) {
          competition.innerHTML = '<option value="">All competitions</option>' + payload.competitions.map((entry) =>
            `<option value="${escape(entry.id)}">${escape(entry.name)}</option>`).join('');
          competition.value = competitionId;
        }
        const clubs = allFavourites();
        favourites.parentElement.hidden = !clubs.length;
        const items = favourites.checked ? payload.items.filter((match) => clubs.includes(match.home.id) || clubs.includes(match.away.id)) : payload.items;
        const next = JSON.stringify(items.map(({ updatedAt, detailsAt, ...match }) => match));
        if (next !== signature) {
          const previousFocus = document.activeElement?.getAttribute('href');
          const inList = listing.contains(document.activeElement);
          signature = next;
          const match = featured(items);
          feature.innerHTML = match ? featuredMatch(match) : '';
          if (match?.id && lastFeatured !== match.id) motion(feature.firstElementChild, [{ opacity: .55, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }]);
          lastFeatured = match?.id;
          listing.innerHTML = items.length ? tableRows(items) : `<p class="sport-empty">No matches match these filters for ${escape(formatDay(from))}.</p>`;
          if (inList && previousFocus) [...listing.querySelectorAll('a')].find((link) => link.getAttribute('href') === previousFocus)?.focus({ preventScroll: true });
        }
        status.textContent = payload.truncated ? 'Refine the filters to see more matches.' : '';
      } catch (error) {
        if (previous !== version) return;
        status.textContent = error.message;
        if (!signature || change) {
          signature = '';
          feature.replaceChildren();
          listing.innerHTML = '<p class="sport-empty">Fixtures will appear here when the editor adds them.</p>';
        }
      }
    }

    content.querySelectorAll('[data-date-step],[data-today]').forEach((button) => button.addEventListener('click', () => {
      date.value = dayValue(button.hasAttribute('data-today') ? new Date() : shiftDate(startOf(date.value || selectedDate), Number(button.dataset.dateStep)));
      refresh(true);
    }));
    [date, competition, statusFilter, favourites].forEach((field) => field.addEventListener('change', () => {
      competitionId = competition.value;
      refresh(true);
    }));
    search.addEventListener('input', () => { clearTimeout(delay); delay = setTimeout(() => refresh(true), 240); });
    refresh();
    const refreshFavourites = async () => { await loadCloudClubs(); refresh(); };
    document.addEventListener('gazette:session', refreshFavourites);
    if (signedIn()) refreshFavourites();
  }

  function favouriteClubs() {
    try {
      const clubs = JSON.parse(localStorage.getItem('gg-matchday-clubs') || '[]');
      return Array.isArray(clubs) ? clubs.filter((id) => typeof id === 'string') : [];
    }
    catch { return []; }
  }

  const allFavourites = () => [...new Set([...favouriteClubs(), ...cloudClubs])];

  async function toggleFavourite(button, id, demoMode) {
    const wasFavourite = allFavourites().includes(id);
    const clubs = new Set(favouriteClubs());
    try {
      button.disabled = true;
      if (signedIn() && !demoMode) {
        await api(`/api/matchday/favourites/${urlId(id)}`, writeOptions('PUT', { favourite: !wasFavourite }));
        cloudClubs = wasFavourite ? cloudClubs.filter((club) => club !== id) : [...cloudClubs, id];
        clubs.delete(id);
      } else if (wasFavourite) clubs.delete(id);
      else clubs.add(id);
      localStorage.setItem('gg-matchday-clubs', JSON.stringify([...clubs]));
      button.setAttribute('aria-pressed', String(!wasFavourite));
      button.textContent = wasFavourite ? 'Favourite club' : 'Remove favourite';
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
  }

  function lineupGrid(lineup) {
    const rows = new Map();
    if (lineup.players.every((player) => player.grid)) {
      for (const player of lineup.players) {
        const [row, column] = player.grid.split(':').map(Number);
        if (!rows.has(row)) rows.set(row, []);
        rows.get(row).push({ ...player, column });
      }
      return [...rows].sort(([a], [b]) => b - a).map(([, players]) => players.sort((a, b) => a.column - b.column));
    }
    const formation = lineup.formation?.split('-').map(Number);
    if (!formation || formation.reduce((total, count) => total + count, 1) !== lineup.players.length) return null;
    let index = 0;
    return [1, ...formation].map((count) => { const line = lineup.players.slice(index, index + count); index += count; return line; }).reverse();
  }

  function lineupsPanel(match, selectedTeam) {
    if (!match.lineups?.length) return '<p class="sport-empty">Confirmed lineups are unavailable.</p>';
    const lineup = match.lineups.find((entry) => entry.teamId === selectedTeam) || match.lineups[0];
    const rows = lineupGrid(lineup);
    const teams = new Map([[match.home.id, match.home.name], [match.away.id, match.away.name]]);
    const player = (person, index) => `<li><button type="button" class="sport-player" data-player="${escape(person.id)}" style="--player-index:${index}" aria-expanded="false"><span>${person.shirt ?? '–'}</span>${escape(person.name)}</button></li>`;
    return `<div class="sport-lineup-bar"><div class="sport-switch" aria-label="Lineup team">${match.lineups.map((entry) =>
      `<button type="button" data-lineup-team="${escape(entry.teamId)}" aria-pressed="${entry === lineup}">${escape(teams.get(entry.teamId))}</button>`).join('')}</div>
      <span>Confirmed${lineup.formation ? ` · ${escape(lineup.formation)}` : ''}</span></div>
      ${rows ? `<div class="sport-pitch" aria-label="Starting formation">${rows.map((row, index) => `<ul>${row.map((person, i) => player(person, index + i)).join('')}</ul>`).join('')}</div>`
        : `<ul class="sport-lineup-list">${lineup.players.map(player).join('')}</ul>`}
      <p class="sport-player-detail" aria-live="polite">Select a player to see available match information.</p>`;
  }

  function timelinePanel(match) {
    if (!match.events?.length) return '<p class="sport-empty">Match events are unavailable.</p>';
    return `<ol class="sport-timeline">${match.events.map((event) => {
      const club = event.teamId === match.home.id ? match.home : match.away;
      const detail = [event.player?.name, event.related?.name, club.name].filter(Boolean).map(escape).join(' · ');
      return `<li data-event="${escape(event.id)}"><span class="sport-event-time">${event.minute}${event.stoppage ? `+${event.stoppage}` : ''}′</span>
        <div><strong>${escape(event.detail || event.type)}</strong><span>${detail}</span></div></li>`;
    }).join('')}</ol>`;
  }

  function statisticsPanel(match) {
    const entries = (teamId) => new Map((match.teamStats?.find((entry) => entry.teamId === teamId)?.values || []).map((stat) => [stat.label, stat]));
    const home = entries(match.home.id);
    const away = entries(match.away.id);
    const stats = [...new Set([...home.keys(), ...away.keys()])];
    const rated = (match.playerStats || []).filter((player) => player.rating != null).sort((a, b) => b.rating - a.rating).slice(0, 5);
    const ratings = rated.length ? `<section class="sport-player-ratings"><h3>Highest provider ratings</h3><ol>
      ${rated.map((player) => `<li>${escape(player.name)} · <strong>${player.rating.toFixed(1)}</strong></li>`).join('')}</ol></section>` : '';
    if (!stats.length) return '<p class="sport-empty">Team statistics are unavailable.</p>' + ratings;
    const value = (stat) => stat ? escape(`${stat.value}${stat.unit}`) : '<span aria-label="Unavailable">—</span>';
    return `<div class="sport-statistics"><div class="sport-stat-head"><span>${escape(match.home.name)}</span><span>${escape(match.away.name)}</span></div>
      ${stats.map((label) => {
        const first = home.get(label);
        const second = away.get(label);
        const total = (first?.value || 0) + (second?.value || 0);
        const comparable = first && second && first.unit === second.unit && total > 0;
        const share = comparable ? 100 * first.value / total : 0;
        return `<div class="sport-stat"><div><span>${value(first)}</span><strong>${escape(label)}</strong><span>${value(second)}</span></div>
          ${comparable ? `<div class="sport-stat-bars" aria-hidden="true" style="--home-share:${share}%"><i></i><i></i></div>` : ''}</div>`;
      }).join('')}</div>` + ratings;
  }

  function contextPanel(match) {
    const previous = match.previous;
    if (!previous) return '<p class="sport-empty">Historical match context is unavailable.</p>';
    const results = (title, items) => items.length ? `<section class="sport-context-results"><h3>${escape(title)}</h3>
      <ul class="sport-match-list">${items.map((fixture) => matchRow(fixture, true)).join('')}</ul></section>` : '';
    const positions = previous.standings.length ? `<section class="sport-context-results"><h3>Competition standings</h3>
      <ul>${previous.standings.map((item) => `<li>${escape(item.team.name)} · ${item.rank}${item.points != null ? ` · ${item.points} points` : ''}</li>`).join('')}</ul></section>` : '';
    const teamNews = match.teamNews?.length ? `<section class="sport-context-results"><h3>Team news</h3><ul class="sport-story-list">
      ${match.teamNews.map((item) => `<li><p>${escape(item.team)} · ${escape(item.confidence)} · ${escape(formatDay(item.reportedAt))} at ${escape(formatTime(item.reportedAt))}</p>
      <h4>${escape(item.headline)}</h4><p>${escape(item.detail)}</p><a href="${escape(item.sourceUrl)}" rel="noopener noreferrer">Source report</a></li>`).join('')}</ul></section>` : '';
    return teamNews + positions + results(`Recent results · ${match.home.name}`, previous.home)
      + results(`Recent results · ${match.away.name}`, previous.away) + results('Recent meetings', previous.meetings)
      || '<p class="sport-empty">Recent results and standings are unavailable.</p>';
  }

  function matchOverview(match) {
    const hasPenalties = match.homePenalties != null && match.awayPenalties != null;
    const details = [match.round, match.venue, match.referee ? `Referee ${match.referee}` : null].filter(Boolean).map(escape);
    const source = match.resultSource || match.fixtureSource;
    return `<div class="sport-match-header"><p>${leagueLink(match.competition)} ${flag(match)}</p>
      <div class="sport-detail-score"><a href="${clubUrl(match.home.id)}">${escape(match.home.name)}</a>
        <strong id="sport-detail-score" aria-live="polite">${tally(match)}</strong><a href="${clubUrl(match.away.id)}">${escape(match.away.name)}</a></div>
      ${hasPenalties ? `<p>Shootout ${match.homePenalties}–${match.awayPenalties}</p>` : ''}
      <p><time datetime="${escape(match.kickoffAt)}">${escape(formatDay(match.kickoffAt))} · ${escape(formatTime(match.kickoffAt))}</time>${details.length ? ` · ${details.join(' · ')}` : ''}</p>
      ${/^https:\/\//.test(source || '') ? `<p><a href="${escape(source)}" rel="noopener noreferrer">${match.resultSource ? 'Result source' : 'Fixture source'}</a></p>` : ''}
      <p id="sport-countdown" hidden></p></div>`;
  }

  function updateCountdown(match) {
    const target = document.getElementById('sport-countdown');
    if (!target || match.status !== 'scheduled') return;
    const minutes = Math.ceil((Date.parse(match.kickoffAt) - Date.now()) / 60000);
    target.hidden = minutes < 1;
    if (minutes < 1) return;
    const hours = Math.floor(minutes / 60);
    target.textContent = `Kick-off in ${hours ? `${hours}h ` : ''}${minutes % 60}m`;
  }

  async function initializeFixture() {
    let match;
    let activePanel = 'context';
    let selectedTeam;
    const panels = { timeline: timelinePanel, lineups: lineupsPanel, statistics: statisticsPanel, context: contextPanel };
    const names = { timeline: 'Timeline', lineups: 'Lineups', statistics: 'Statistics', context: 'Match context' };
    content.innerHTML = `<div id="sport-match-head"></div><div class="sport-switch sport-detail-switch" aria-label="Match information">
      ${Object.entries(names).map(([key, label]) => `<button type="button" data-sport-panel="${key}" aria-pressed="${key === activePanel}">${label}</button>`).join('')}
      </div><section id="sport-match-panel" class="sport-match-panel"></section><section id="sport-match-stories"></section>
      <section id="sport-engagement" class="sport-engagement" hidden></section>`;
    const head = content.querySelector('#sport-match-head');
    const panel = content.querySelector('#sport-match-panel');
    const stories = content.querySelector('#sport-match-stories');
    const switcher = content.querySelector('.sport-detail-switch');
    switcher.hidden = true;
    let panelHtml = '';
    function renderPanel() {
      const html = panels[activePanel](match, selectedTeam);
      if (html === panelHtml) return;
      const focused = panel.contains(document.activeElement) ? document.activeElement : null;
      const playerId = focused?.dataset.player;
      const teamId = focused?.dataset.lineupTeam;
      panelHtml = html;
      panel.innerHTML = html;
      if (focused) [...panel.querySelectorAll('button')].find((button) =>
        playerId ? button.dataset.player === playerId : teamId && button.dataset.lineupTeam === teamId)?.focus({ preventScroll: true });
    }
    async function loadFixture() {
      try {
        match = await api(`/api/matchday/fixtures/${urlId(itemId)}`);
        demo.hidden = !match.demo;
        switcher.hidden = false;
        head.innerHTML = matchOverview(match);
        for (const [tab, records] of [['timeline', match.events], ['lineups', match.lineups], ['statistics', [...(match.teamStats || []), ...(match.playerStats || [])]]]) {
          switcher.querySelector(`[data-sport-panel="${tab}"]`).hidden = !records?.length;
        }
        const last = match.detailsAt || match.updatedAt;
        status.textContent = last ? `Updated ${formatDay(last)} at ${formatTime(last)}` : '';
        updateCountdown(match);
        renderPanel();
        const linked = match.publishedStories || [];
        stories.innerHTML = linked.length ? `<h2>Match coverage</h2>${storyLinks(linked)}` : '';
      } catch (error) {
        status.textContent = error.message;
      }
    }
    content.addEventListener('click', (event) => {
      if (!match) return;
      const tab = event.target.closest('[data-sport-panel]');
      const team = event.target.closest('[data-lineup-team]');
      const player = event.target.closest('[data-player]');
      if (tab) {
        activePanel = tab.dataset.sportPanel;
        content.querySelectorAll('[data-sport-panel]').forEach((button) => button.setAttribute('aria-pressed', String(button === tab)));
        renderPanel();
      }
      if (team) { selectedTeam = team.dataset.lineupTeam; renderPanel(); }
      if (player) {
        const id = player.dataset.player;
        const person = match.lineups.flatMap((lineup) => lineup.players).find((entry) => entry.id === id);
        const stats = match.playerStats?.find((entry) => entry.id === id);
        const pieces = [person?.name, person?.shirt != null ? `#${person.shirt}` : '', stats?.captain ? 'Captain' : '',
          stats?.rating ? `Rating ${stats.rating}` : '', stats?.minutes != null ? `${stats.minutes} minutes` : '',
          stats?.goals != null ? `${stats.goals} goals` : '', stats?.assists != null ? `${stats.assists} assists` : '',
          stats?.yellow ? `${stats.yellow} yellow card` : '', stats?.red ? `${stats.red} red card` : ''].filter(Boolean);
        panel.querySelectorAll('[data-player]').forEach((button) => button.setAttribute('aria-expanded', String(button === player)));
        panel.querySelector('.sport-player-detail').textContent = pieces.join(' · ');
      }
    });
    await loadFixture();
    if (match && !match.demo) {
      initializeEngagement(() => match);
    }
    setInterval(() => { if (match && !document.hidden) updateCountdown(match); }, 15000);
  }

  function initializeEngagement(currentMatch) {
    const container = content.querySelector('#sport-engagement');
    const endpoint = `/api/matchday/engagement/${urlId(itemId)}`;
    container.innerHTML = '<h2>From the stands</h2><p role="status" class="sport-engagement-status"></p><div class="sport-engagement-body"></div>';
    const notice = container.querySelector('[role="status"]');
    const body = container.querySelector('.sport-engagement-body');
    async function refresh() {
      try {
        const data = await api(endpoint);
        const mine = signedIn() ? await api(`${endpoint}/mine`) : {};
        const match = currentMatch();
        const players = new Map(match.playerStats?.map((player) => [player.id, player.name]));
        const total = data.homePicks + data.drawPicks + data.awayPicks;
        const votes = data.votes.filter((vote) => players.has(vote.playerId));
        container.hidden = false;
        const login = '<button type="button" class="button button-outline" data-action="account">Sign in to take part</button>';
        const scoreField = (name, team, value) => `<label>${escape(team.name)}<input name="${name}" type="number" min="0" max="30" required value="${value ?? ''}"></label>`;
        const prediction = signedIn() && data.predictionOpen ? `<form data-community="prediction" class="sport-community-form">
          ${scoreField('homeScore', match.home, mine.homeScore)}${scoreField('awayScore', match.away, mine.awayScore)}
          <button class="button button-outline" type="submit">Save score</button></form>` : '';
        const picks = total ? `<p>${escape(match.home.name)} ${data.homePicks} · Draw ${data.drawPicks} · ${escape(match.away.name)} ${data.awayPicks}</p>` : '';
        const personal = !data.predictionOpen && mine.homeScore != null ? `<p>Your prediction: ${mine.homeScore}–${mine.awayScore}${mine.exact === true ? ' · Exact score' : mine.exact === false ? ' · Score differed' : ''}</p>` : '';
        const voting = (data.votingOpen || votes.length) && players.size ? `<h3>Community player vote</h3>
          ${votes.length ? `<ul>${votes.map((vote) => `<li>${escape(players.get(vote.playerId))} · ${vote.votes} ${vote.votes === 1 ? 'vote' : 'votes'}</li>`).join('')}</ul>` : ''}
          ${mine.playerId ? '<p>Your vote is recorded.</p>' : ''}
          ${signedIn() && data.votingOpen && !mine.playerId ? `<form data-community="vote" class="sport-community-form"><label>Standout player
          <select name="playerId" required><option value="">Choose a player</option>${[...players].map(([id, name]) => `<option value="${escape(id)}">${escape(name)}</option>`).join('')}</select></label>
          <button class="button button-outline" type="submit">Cast vote</button></form>` : ''}` : '';
        body.innerHTML = `<h3>Score predictions</h3>${picks}${prediction}${personal}
          ${!data.predictionOpen && !personal ? '<p>Predictions are closed.</p>' : ''}
          ${voting}<h3>Match discussion</h3>
          <ol class="sport-comments">${data.comments.map((comment) => `<li><strong>${escape(comment.author)}</strong>
            <p>${escape(comment.body)}</p>${signedIn() ? `<button type="button" class="button button-outline" data-report="${escape(comment.id)}">Report</button>` : ''}</li>`).join('')}</ol>
          ${signedIn() ? '<form data-community="comments" class="sport-community-form"><label>Comment<textarea name="body" minlength="2" maxlength="2000" required></textarea></label><button class="button button-outline" type="submit">Post comment</button></form>' : login}`;
      } catch (error) {
        if (!container.hidden) notice.textContent = error.message;
      }
    }
    container.addEventListener('submit', async (event) => {
      const form = event.target;
      const action = form.dataset.community;
      if (!action) return;
      event.preventDefault();
      const fields = Object.fromEntries(new FormData(form));
      if (action === 'prediction') {
        fields.homeScore = Number(fields.homeScore);
        fields.awayScore = Number(fields.awayScore);
      }
      event.submitter.disabled = true;
      try {
        await api(`${endpoint}/${action}`, writeOptions(action === 'prediction' ? 'PUT' : 'POST', fields));
        notice.textContent = { prediction: 'Prediction saved.', vote: 'Vote recorded.', comments: 'Comment posted.' }[action];
        await refresh();
      } catch (error) { notice.textContent = error.message; }
      finally { event.submitter.disabled = false; }
    });
    container.addEventListener('click', async (event) => {
      const report = event.target.closest('[data-report]');
      if (!report) return;
      report.disabled = true;
      try {
        await api(`/api/matchday/comments/${urlId(report.dataset.report)}/report`, writeOptions('POST', {}));
        report.textContent = 'Reported';
        notice.textContent = 'Report submitted.';
      } catch (error) { notice.textContent = error.message; report.disabled = false; }
    });
    document.addEventListener('gazette:session', refresh);
    refresh();
  }

  function storyLinks(items) {
    return `<ul class="sport-story-list">${items.map((item) => `<li><p>${escape(item.category || 'Football')}${item.sourceKind === 'ai' ? ' · AI-assisted' : ''}</p>
      <h2><a href="/article/${urlId(item.slug || item.id)}">${escape(item.title)}</a></h2>
      ${item.excerpt ? `<p>${escape(item.excerpt)}</p>` : ''}</li>`).join('')}</ul>`;
  }

  async function initializeStories(section) {
    const more = document.createElement('button');
    more.className = 'button button-outline sport-more';
    more.textContent = 'Load more stories';
    more.hidden = true;
    content.after(more);
    let offset = 1;
    const stories = [];
    async function load() {
      more.disabled = true;
      try {
        const data = await api(`/api/articles?section=${section}&limit=12&page=${offset}`);
        stories.push(...data.items);
        status.textContent = '';
        content.innerHTML = stories.length ? storyLinks(stories) : '<p class="sport-empty">No stories have been published in this section yet.</p>';
        more.hidden = !data.hasMore;
        offset += 1;
      } catch (error) { status.textContent = error.message; }
      finally { more.disabled = false; }
    }
    more.addEventListener('click', load);
    await load();
  }

  function standingsTable(standings) {
    return standings.filter((group) => group.length).map((group) => `<div class="sport-standings"><table>
      <caption>${escape(group[0].group || 'Standings')}</caption>
      <thead><tr><th scope="col">Pos.</th><th scope="col">Club</th><th scope="col">P</th><th scope="col">GD</th><th scope="col">Pts</th></tr></thead>
      <tbody>${group.map((entry) => `<tr><td>${entry.rank}</td><th scope="row"><a href="${clubUrl(entry.team.id)}">${escape(entry.team.name)}</a></th>
        <td>${entry.played ?? '—'}</td><td>${entry.goalDifference ?? '—'}</td><td>${entry.points ?? '—'}</td></tr>`).join('')}</tbody></table></div>`).join('');
  }

  async function initializeEntity(kind) {
    try {
      const entity = await api(`/api/matchday/${kind === 'club' ? 'clubs' : 'competitions'}/${urlId(itemId)}`);
      const now = new Date();
      const filters = new URLSearchParams({
        from: shiftDate(now, -7).toISOString(), to: shiftDate(now, 14).toISOString(), [kind === 'club' ? 'team' : 'competition']: itemId,
      });
      const data = await api(`/api/matchday?${filters}`);
      demo.hidden = !entity.demo;
      status.textContent = '';
      if (kind === 'club' && signedIn() && !entity.demo) await loadCloudClubs();
      const favourite = allFavourites().includes(entity.id);
      content.innerHTML = `${kind === 'club' ? `<button type="button" class="button button-outline sport-more" data-favourite-club aria-pressed="${favourite}">${favourite ? 'Remove favourite' : 'Favourite club'}</button>` : ''}`
        + (entity.standings?.length ? standingsTable(entity.standings) : '')
        + (data.items.length ? tableRows(data.items, true) : '<p class="sport-empty">No fixtures are listed for this period.</p>');
      const button = content.querySelector('[data-favourite-club]');
      button?.addEventListener('click', (event) => toggleFavourite(event.currentTarget, entity.id, entity.demo));
      if (button && !entity.demo) document.addEventListener('gazette:session', async () => {
        await loadCloudClubs();
        const active = allFavourites().includes(entity.id);
        button.setAttribute('aria-pressed', String(active));
        button.textContent = active ? 'Remove favourite' : 'Favourite club';
      });
    } catch (error) { status.textContent = error.message; }
  }

  if (strip) {
    loadStrip();
    const ticker = document.querySelector('.ticker');
    const control = document.getElementById('ticker-motion');
    control?.addEventListener('click', () => {
      const paused = ticker.toggleAttribute('data-motion-paused');
      control.setAttribute('aria-pressed', String(paused));
    });
    if (ticker && 'IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => ticker.toggleAttribute('data-outside-viewport', !entry.isIntersecting)).observe(ticker);
    }
  }
  if (!page) return;
  navState();
  const view = page.dataset.sportPage;
  if (view === 'matchday') initializeList();
  else if (view === 'fixture') initializeFixture();
  else if (view === 'daily' || view === 'tactical') initializeStories(view);
  else if (view === 'club' || view === 'competition') initializeEntity(view);
})();

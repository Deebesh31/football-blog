'use strict';

const stages = { before: 'Preview', midway: 'Midway roundup', after: 'Full-time roundup' };
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const matchdayZone = 'Indian/Mauritius';
const sourcePrefix = 'Sources for review';

function validDate(date) {
  return typeof date === 'string' && datePattern.test(date) && Number.isFinite(Date.parse(date))
    && Number(date.slice(0, 4)) >= 1800 && Number(date.slice(0, 4)) <= 2200
    && new Date(date).toISOString().slice(0, 10) === date;
}

function timeLabel(date) {
  return new Intl.DateTimeFormat('en-MU', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: matchdayZone }).format(new Date(date));
}

function sourceLink(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 1000 ? url.href : null;
  } catch { return null; }
}

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').replace(/\[(\d+)\]/g, '($1)').trim();
const canScore = (value) => Number.isInteger(value) && value >= 0;

function matchContext(fixture, stage, midwayCutoff) {
  const match = `${clean(fixture.home)} v ${clean(fixture.away)}`;
  const final = fixture.status === 'completed' && canScore(fixture.homeScore) && canScore(fixture.awayScore) && sourceLink(fixture.resultSource);
  const halftime = fixture.midway;
  const halftimeSource = sourceLink(halftime?.url);
  if (stage === 'midway' && midwayCutoff && halftimeSource && canScore(halftime.homeScore) && canScore(halftime.awayScore)) {
    const detail = clean(halftime.note);
    return { match, label: `Half-time: ${clean(fixture.home)} ${halftime.homeScore}–${halftime.awayScore} ${clean(fixture.away)}.`,
      notes: detail ? [{ label: detail }] : [], url: halftimeSource, verified: true };
  }
  if (final && (stage === 'after' || (stage === 'midway' && Date.parse(fixture.resultRecordedAt) <= midwayCutoff))) {
    const detail = clean(fixture.resultNote);
    return { match, label: `Full time: ${clean(fixture.home)} ${fixture.homeScore}–${fixture.awayScore} ${clean(fixture.away)}.`,
      notes: detail ? [{ label: detail }] : [], url: final, verified: true };
  }
  const scheduleSource = sourceLink(fixture.fixtureSource);
  if (stage === 'before' && scheduleSource) {
    const venue = clean(fixture.venue);
    const notes = (fixture.teamNews || []).filter((news) => sourceLink(news.url) && ['confirmed','reported'].includes(news.confidence))
      .map((news) => ({ label: `${clean(news.team)} (${news.confidence}): ${clean(news.detail)}`, url: sourceLink(news.url) }));
    return { match, label: `${match} kicks off at ${timeLabel(fixture.kickoffAt)}${venue ? ` at ${venue}` : ''}.`,
      notes, url: scheduleSource, verified: true };
  }
  const pending = stage === 'before' ? 'Fixture source pending' : stage === 'midway' ? 'Verified midway update pending' : 'Confirmed result pending';
  return { match, label: `${match}. ${pending}.`, notes: [], verified: false };
}

function buildRoundup(date, stage, fixtures, capturedAt = new Date()) {
  if (!validDate(date) || !Object.hasOwn(stages, stage)) throw new Error('Choose a valid date and Matchday stage.');
  const included = fixtures.filter((fixture) => !['cancelled','postponed'].includes(fixture.status));
  const midwayCutoff = stage === 'midway' ? included.reduce((latest, fixture) => {
    const observed = Date.parse(fixture.midway?.observedAt);
    return Number.isFinite(observed) && sourceLink(fixture.midway?.url) ? Math.max(latest, observed) : latest;
  }, 0) : 0;
  const covered = included.map((fixture) => ({ ...matchContext(fixture, stage, midwayCutoff), id: fixture.id, competition: clean(fixture.competition) }));
  const verified = covered.filter((fixture) => fixture.verified).length;
  const minimum = Math.floor(covered.length / 2) + 1;
  if (covered.length === 0 || verified < minimum) return { verified, total: covered.length, ready: false };
  const label = new Intl.DateTimeFormat('en-MU', { day: 'numeric', month: 'long', timeZone: matchdayZone }).format(new Date(`${date}T12:00:00Z`));
  const headline = `Matchday ${stages[stage].toLowerCase()} for ${label}`;
  const snapshot = midwayCutoff ? new Date(midwayCutoff) : capturedAt;
  const summary = `Source-backed coverage for ${verified} of ${covered.length} scheduled matches as of ${timeLabel(snapshot)} Mauritius time.`;
  const sources = new Map();
  const groups = new Map();
  function cite(url, title) {
    if (!url) return '';
    if (!sources.has(url)) sources.set(url, { number: sources.size + 1, title, url });
    return ` [${sources.get(url).number}]`;
  }
  for (const fixture of covered) {
    if (!groups.has(fixture.competition)) groups.set(fixture.competition, []);
    const line = fixture.label + cite(fixture.url, fixture.match);
    const notes = fixture.notes.map((item) => item.label + cite(item.url, `${fixture.match} team news`));
    groups.get(fixture.competition).push([line, ...notes].join('\n'));
  }
  const sections = [...groups].map(([name, lines]) => [name, ...lines].join('\n'));
  const scheduleChanges = fixtures.filter((fixture) => ['cancelled','postponed'].includes(fixture.status) && sourceLink(fixture.fixtureSource));
  if (scheduleChanges.length) {
    sections.push(['Schedule changes', ...scheduleChanges.map((fixture) =>
      `${clean(fixture.home)} v ${clean(fixture.away)} was ${fixture.status}.` + cite(sourceLink(fixture.fixtureSource), 'Fixture announcement'))].join('\n'));
  }
  const bibliography = [...sources.values()].map((item) => `[${item.number}] ${item.title} — ${item.url}`);
  return {
    ready: true, verified, total: covered.length, title: headline, excerpt: summary,
    content: [summary, ...sections, `${sourcePrefix}:\n${bibliography.join('\n')}`].join('\n\n'),
    evidence: { verified, total: covered.length, capturedAt: snapshot.toISOString(), coveredFixtures: covered.map(({ id, verified }) => ({ id, verified })),
      sources: [...sources.values()].map(({ title, url }) => ({ title, url })) },
  };
}

async function editionFixtures(db, date) {
  const { rows } = await db.query(`SELECT f.id,c.name AS competition,h.name AS home,a.name AS away,f.status,
    f.kickoff_at AS "kickoffAt",f.venue,f.fixture_source_url AS "fixtureSource",
    f.home_score AS "homeScore",f.away_score AS "awayScore",f.result_source_url AS "resultSource",f.result_note AS "resultNote",
    f.details_at AS "resultRecordedAt",
    CASE WHEN m.fixture_id IS NOT NULL THEN
      jsonb_build_object('homeScore',m.home_score,'awayScore',m.away_score,'observedAt',m.observed_at,'url',m.source_url,'note',m.note)
    END AS midway,
    coalesce((SELECT jsonb_agg(story ORDER BY story.reported_at DESC) FROM (
      SELECT t.name AS team,n.detail,n.confidence,n.source_url AS url,n.reported_at
      FROM public.newsroom_team_news n JOIN public.matchday_teams t ON t.id=n.team_id
      WHERE n.fixture_id=f.id AND n.withdrawn_at IS NULL AND n.confidence IN ('confirmed','reported')
      ORDER BY n.reported_at DESC,n.id LIMIT 3) story),'[]') AS "teamNews"
    FROM public.matchday_fixtures f JOIN public.matchday_competitions c ON c.id=f.competition_id AND c.enabled
    JOIN public.matchday_teams h ON h.id=f.home_id JOIN public.matchday_teams a ON a.id=f.away_id
    LEFT JOIN public.matchday_midway_notes m ON m.fixture_id=f.id
    WHERE f.provider='gazette' AND f.kickoff_at >= ($1::date::timestamp AT TIME ZONE 'Indian/Mauritius')
      AND f.kickoff_at < (($1::date+1)::timestamp AT TIME ZONE 'Indian/Mauritius')
    ORDER BY c.priority DESC,c.name,f.kickoff_at,f.id`, [date]);
  return rows;
}

module.exports = { buildRoundup, editionFixtures, sourceLink, stages, validDate };

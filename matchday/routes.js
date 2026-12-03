'use strict';

const { demoMatchday } = require('./demo');

const finishedStatuses = ['completed', 'awarded'];
const upcomingStatuses = ['scheduled', 'unconfirmed', 'delayed', 'postponed'];
const filterStatuses = { finished: finishedStatuses, upcoming: upcomingStatuses };
const publicMatch = "f.provider='gazette' AND f.status IN ('scheduled','unconfirmed','delayed','postponed','cancelled','completed','awarded')";
const idPattern = /^[a-z0-9-]{1,80}$/;
const fixtureFields = `f.id, jsonb_build_object('id', c.id, 'name', c.name) AS competition,
  jsonb_build_object('id', h.id, 'name', h.name) AS home, jsonb_build_object('id', a.id, 'name', a.name) AS away,
  f.kickoff_at AS "kickoffAt", f.status, f.minute, f.stoppage, f.home_score AS "homeScore",
  f.away_score AS "awayScore", f.home_penalties AS "homePenalties", f.away_penalties AS "awayPenalties",
  f.season, f.featured, f.round, f.venue, f.referee, jsonb_array_length(f.lineups) > 0 AS "lineupsAvailable",
  f.updated_at AS "updatedAt", f.details_at AS "detailsAt"`;
const fixtureJoins = `FROM public.matchday_fixtures f
  JOIN public.matchday_competitions c ON c.id = f.competition_id AND c.enabled
  JOIN public.matchday_teams h ON h.id = f.home_id JOIN public.matchday_teams a ON a.id = f.away_id`;

function instant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time) || !new Date(time).toISOString().startsWith(value.slice(0, 19))) return null;
  return time;
}

function listFilters(query) {
  const now = Date.now();
  const from = query.from === undefined ? now - 12 * 3600000 : instant(query.from);
  const to = query.to === undefined ? now + 24 * 3600000 : instant(query.to);
  if (from === null || to === null || to <= from || to - from > 32 * 86400000) return null;
  if (query.status && !Object.hasOwn(filterStatuses, query.status)) return null;
  if ([query.competition, query.team].some((value) => value !== undefined && (typeof value !== 'string' || !idPattern.test(value)))) return null;
  return {
    from, to, competition: query.competition || null, team: query.team || null,
    statuses: filterStatuses[query.status] || null,
    upcoming: query.status === 'upcoming',
    q: typeof query.q === 'string' ? query.q.trim().slice(0, 100).toLowerCase() : '',
  };
}

function summary(fixture) {
  const { events, lineups, teamStats, playerStats, publishedStories, ...fields } = fixture;
  return fields;
}

function isDemo() {
  return process.env.NODE_ENV !== 'production' && process.env.MATCHDAY_MODE === 'demo';
}

function registerMatchday(app, { db, asyncRoute }) {
  const unavailable = (res) => res.status(503).set('Cache-Control', 'no-store')
    .json({ error: 'Matchday data is not available yet.' });
  const read = (handler) => asyncRoute(async (req, res) => {
    const demo = isDemo() ? demoMatchday() : null;
    if (!demo && !db.isConnected()) return unavailable(res);
    try {
      res.set('Cache-Control', demo ? 'no-store' : 'public, max-age=15, stale-while-revalidate=30');
      if (demo) res.set('X-Robots-Tag', 'noindex');
      await handler(req, res, demo);
    } catch (error) {
      if (error.code === '42P01') return unavailable(res);
      throw error;
    }
  });

  app.get('/api/matchday', read(async (req, res, demo) => {
    const filters = listFilters(req.query);
    if (!filters) return res.status(400).json({ error: 'Choose valid match filters and a date range of up to 32 days.' });
    const { from, to, competition, team, statuses, upcoming, q } = filters;
    if (demo) {
      const items = demo.fixtures.filter((fixture) => {
        const date = Date.parse(fixture.kickoffAt);
        return date >= from && date < to && (!competition || fixture.competition.id === competition)
          && (!team || [fixture.home.id, fixture.away.id].includes(team))
          && (!statuses || statuses.includes(fixture.status)) && (!upcoming || date > Date.now())
          && [fixture.home.name, fixture.away.name, fixture.competition.name].join(' ').toLowerCase().includes(q);
      }).sort((a, b) => Date.parse(a.kickoffAt) - Date.parse(b.kickoffAt));
      return res.json({ demo: true, competitions: [demo.competition], items: items.map(summary), lastUpdated: demo.updatedAt });
    }
    const [fixtures, competitions] = await Promise.all([
      db.query(`SELECT ${fixtureFields} ${fixtureJoins}
        WHERE ${publicMatch} AND f.kickoff_at >= $1 AND f.kickoff_at < $2
          AND ($3::text IS NULL OR f.competition_id = $3)
          AND ($4::text IS NULL OR $4 IN (f.home_id, f.away_id))
          AND ($5::text[] IS NULL OR f.status = ANY($5))
          AND position($6 in lower(concat_ws(' ', h.name, a.name, c.name))) > 0
          AND (NOT $7::boolean OR f.kickoff_at > now())
        ORDER BY f.kickoff_at, c.priority DESC, f.id LIMIT 201`,
      [new Date(from), new Date(to), competition, team, statuses, q, upcoming]),
      db.query(`SELECT c.id,c.name,c.season FROM public.matchday_competitions c
        WHERE c.enabled AND c.provider='gazette' ORDER BY c.priority DESC,c.name`),
    ]);
    return res.json({ competitions: competitions.rows, items: fixtures.rows.slice(0, 200),
      truncated: fixtures.rowCount > 200 });
  }));

  app.get('/api/matchday/fixtures/:id', read(async (req, res, demo) => {
    const id = req.params.id;
    if (!idPattern.test(id)) return res.status(404).json({ error: 'Match not found.' });
    if (demo) {
      const fixture = demo.fixtures.find((match) => match.id === id);
      return fixture ? res.json({ demo: true, ...fixture }) : res.status(404).json({ error: 'Match not found.' });
    }
    const result = await db.query(`SELECT ${fixtureFields}, f.fixture_source_url AS "fixtureSource", f.result_source_url AS "resultSource", f.events, f.lineups,
      f.team_stats AS "teamStats", f.player_stats AS "playerStats",
      coalesce((SELECT jsonb_agg(story ORDER BY story."publishedAt" DESC) FROM
        (SELECT id,slug,title,category,editorial_kind AS kind,source_kind AS "sourceKind",published_at AS "publishedAt"
          FROM public.articles WHERE fixture_id=f.id AND status='published'
            AND (editorial_kind='preview' OR f.status IN ('completed','awarded'))
          ORDER BY published_at DESC LIMIT 8) AS story), '[]') AS "publishedStories"
      ${fixtureJoins} WHERE f.id = $1 AND ${publicMatch}`, [id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Match not found.' });
    const match = result.rows[0];
    const recent = (club, opponent = null) => db.query(`SELECT ${fixtureFields} ${fixtureJoins}
      WHERE ${publicMatch} AND f.kickoff_at < $1 AND f.status='completed' AND $2 IN (f.home_id,f.away_id)
        AND ($3::text IS NULL OR $3 IN (f.home_id,f.away_id)) ORDER BY f.kickoff_at DESC,f.id LIMIT 5`,
    [match.kickoffAt, club, opponent]);
    const [home, away, meetings, rankings, teamNews] = await Promise.all([
      recent(match.home.id), recent(match.away.id), recent(match.home.id, match.away.id),
      db.query('SELECT standings FROM public.matchday_seasons WHERE competition_id=$1 AND year=$2', [match.competition.id, match.season]),
      db.query(`SELECT n.headline,n.detail,n.confidence,n.source_url AS "sourceUrl",n.reported_at AS "reportedAt",t.name AS team
        FROM public.newsroom_team_news n JOIN public.matchday_teams t ON t.id=n.team_id
        WHERE n.fixture_id=$1 AND n.withdrawn_at IS NULL ORDER BY n.reported_at DESC,n.id LIMIT 12`, [match.id]),
    ]);
    const standings = (rankings.rows[0]?.standings || []).flat().filter((entry) => [match.home.id, match.away.id].includes(entry.team.id));
    res.json({ ...match, previous: { home: home.rows, away: away.rows, meetings: meetings.rows, standings }, teamNews: teamNews.rows });
  }));

  app.get('/api/matchday/competitions/:id', read(async (req, res, demo) => {
    const id = req.params.id;
    if (!idPattern.test(id)) return res.status(404).json({ error: 'Competition not found.' });
    if (demo) return id === demo.competition.id
      ? res.json({ demo: true, ...demo.competition, standings: demo.standings, updatedAt: demo.updatedAt })
      : res.status(404).json({ error: 'Competition not found.' });
    const result = await db.query(`SELECT c.id, c.name, c.season, coalesce(season.standings, '[]') AS standings,
      season.updated_at AS "updatedAt" FROM public.matchday_competitions c
      LEFT JOIN public.matchday_seasons season ON season.competition_id = c.id AND season.year = c.season
      WHERE c.id = $1 AND c.enabled AND c.provider='gazette'`, [id]);
    return result.rowCount ? res.json(result.rows[0])
      : res.status(404).json({ error: 'Competition not found.' });
  }));

  app.get('/api/matchday/clubs/:id', read(async (req, res, demo) => {
    const id = req.params.id;
    if (!idPattern.test(id)) return res.status(404).json({ error: 'Club not found.' });
    if (demo) {
      const team = demo.teams.find((club) => club.id === id);
      return team ? res.json({ ...team, demo: true }) : res.status(404).json({ error: 'Club not found.' });
    }
    const result = await db.query(`SELECT id, name FROM public.matchday_teams t WHERE id = $1
      AND EXISTS (SELECT 1 ${fixtureJoins} WHERE ${publicMatch} AND t.id IN (f.home_id, f.away_id))`, [id]);
    return result.rowCount ? res.json(result.rows[0]) : res.status(404).json({ error: 'Club not found.' });
  }));
}

module.exports = { registerMatchday, publicMatch };

'use strict';

const { randomUUID } = require('node:crypto');
const { registerRoundupDesk } = require('./roundup-routes');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const clip = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const isCredit = (value) => typeof value === 'number' && Number.isFinite(value)
  && value >= 0 && value <= 100 && Math.abs(value * 100 - Math.round(value * 100)) < 1e-8;
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

function safeHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function registerNewsroom(app, { db, asyncRoute, auth, sameOrigin, communityRateLimit, requireDb, requireAdmin }) {
  const restricted = [auth, requireAdmin, requireDb];
  const change = [...restricted, sameOrigin, communityRateLimit];
  const read = (handler) => asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { await handler(req, res); }
    catch (error) {
      if (['42P01','42883','42703'].includes(error.code)) return res.status(503).json({ error: 'The newsroom database migrations have not been applied.' });
      if (error.code === '23P01') return res.status(409).json({ error: 'A media credit cycle already overlaps these dates.' });
      if (error.code === '23505') return res.status(409).json({ error: 'This item is already recorded in the newsroom.' });
      throw error;
    }
  });
  registerRoundupDesk(app, { db, restricted, change, read });

  app.get('/api/admin/newsroom', ...restricted, read(async (req, res) => {
    const [competitions, fixtures, queue, reports, automation, generation, teamNews, published] = await Promise.all([
      db.query(`SELECT id,name,season,priority,enabled FROM public.matchday_competitions
        WHERE provider='gazette' ORDER BY priority DESC,name LIMIT 100`),
      db.query(`SELECT f.id,f.kickoff_at AS "kickoffAt",f.status,f.featured,
        f.home_score AS "homeScore",f.away_score AS "awayScore",f.venue,f.round,
        f.fixture_source_url AS "fixtureSource",f.result_source_url AS "resultSource",to_jsonb(f)->>'result_note' AS "resultNote",
        h.name AS home,a.name AS away,f.home_id AS "homeId",f.away_id AS "awayId" FROM public.matchday_fixtures f
        JOIN public.matchday_teams h ON h.id=f.home_id JOIN public.matchday_teams a ON a.id=f.away_id
        WHERE f.provider='gazette' ORDER BY f.updated_at DESC,f.id LIMIT 60`),
      db.query(`SELECT coalesce(editorial_kind,'community') AS kind,count(*)::int AS count FROM public.articles
        WHERE status='pending_review' GROUP BY editorial_kind ORDER BY kind`),
      db.query(`SELECT c.id,c.fixture_id AS "fixtureId",c.body,count(*)::int AS reports
        FROM public.matchday_comments c JOIN public.matchday_comment_reports r ON r.comment_id=c.id
        WHERE c.visible GROUP BY c.id ORDER BY reports DESC,c.created_at LIMIT 20`),
      db.query(`SELECT daily_enabled AS "dailyEnabled",fixture_enabled AS "fixtureEnabled",fixture_daily_limit AS "dailyLimit"
        FROM public.newsroom_automation WHERE singleton`),
      db.query(`SELECT kind,state,started_at AS "startedAt",completed_at AS "completedAt",failure,
        input_tokens AS "inputTokens",output_tokens AS "outputTokens"
        FROM public.newsroom_generation_attempts ORDER BY started_at DESC LIMIT 12`),
      db.query(`SELECT id,headline,fixture_id AS "fixtureId",confidence FROM public.newsroom_team_news
        WHERE withdrawn_at IS NULL ORDER BY added_at DESC LIMIT 24`),
      db.query(`SELECT id,slug,title,extract(epoch FROM updated_at)::text AS revision
        FROM public.articles a WHERE (source_kind='ai' OR to_jsonb(a)->>'matchday_stage' IS NOT NULL)
          AND status='published' ORDER BY published_at DESC LIMIT 20`),
    ]);
    res.json({ competitions: competitions.rows, fixtures: fixtures.rows, queue: queue.rows, reports: reports.rows,
      automation: automation.rows[0], generation: generation.rows, teamNews: teamNews.rows, published: published.rows });
  }));

  app.put('/api/admin/newsroom/automation', ...change, read(async (req, res) => {
    const { dailyEnabled, fixtureEnabled, dailyLimit } = req.body;
    if (typeof dailyEnabled !== 'boolean' || typeof fixtureEnabled !== 'boolean'
      || !Number.isInteger(dailyLimit) || dailyLimit < 0 || dailyLimit > 8) {
      return res.status(400).json({ error: 'Choose newsroom settings and a daily match draft limit from 0 to 8.' });
    }
    await db.query(`UPDATE public.newsroom_automation SET daily_enabled=$1, fixture_enabled=$2, fixture_daily_limit=$3 WHERE singleton`,
    [dailyEnabled, fixtureEnabled, dailyLimit]);
    res.json({ ok: true });
  }));

  app.put('/api/admin/newsroom/competition', ...change, read(async (req, res) => {
    const { id, season, priority, enabled } = req.body;
    const name = clip(req.body.name, 140);
    if (!name || (id && (typeof id !== 'string' || !/^gazette-\d+$/.test(id)))
      || !Number.isInteger(season) || season < 1800 || season > 2200
      || !Number.isInteger(priority) || Math.abs(priority) > 1000 || typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'Supply a competition name, season, priority and publication state.' });
    }
    const params = [name, season, priority, enabled];
    const result = id
      ? await db.query(`UPDATE public.matchday_competitions SET name=$1,season=$2,priority=$3,enabled=$4
          WHERE id=$5 AND provider='gazette' RETURNING id`, [...params, id])
      : await db.query(`INSERT INTO public.matchday_competitions (id,provider,provider_id,name,season,priority,enabled)
          SELECT 'gazette-' || seq, 'gazette',seq,$1,$2,$3,$4 FROM
            (SELECT nextval('public.matchday_editorial_id')::int AS seq) generated RETURNING id`, params);
    if (!result.rowCount) return res.status(404).json({ error: 'Competition not found.' });
    res.json({ id: result.rows[0].id });
  }));

  app.post('/api/admin/newsroom/fixtures', ...change, read(async (req, res) => {
    const { competitionId, featured } = req.body;
    const home = clip(req.body.home, 100);
    const away = clip(req.body.away, 100);
    const kickoff = Date.parse(req.body.kickoff);
    const source = safeHttpsUrl(clip(req.body.fixtureSource, 1000));
    if (typeof competitionId !== 'string' || !/^gazette-\d+$/.test(competitionId)
      || !home || !away || home.toLowerCase() === away.toLowerCase() || !Number.isFinite(kickoff)
      || !source || typeof featured !== 'boolean') {
      return res.status(400).json({ error: 'Enter a competition, two different clubs, a kickoff time, and a fixture source.' });
    }
    const fixtureId = await db.transaction(async (client) => {
      const { rows: [competition] } = await client.query(`SELECT id,season FROM public.matchday_competitions
        WHERE id=$1 AND provider='gazette' AND enabled FOR SHARE`, [competitionId]);
      if (!competition) return null;
      await client.query(`INSERT INTO public.matchday_seasons (competition_id,year) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [competition.id, competition.season]);
      // Inserting club names in a consistent order avoids lock inversions across concurrent editors.
      const ids = new Map();
      for (const name of [home, away].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))) {
        const { rows: [team] } = await client.query(`INSERT INTO public.matchday_teams (id,provider,provider_id,name)
          SELECT 'gazette-' || seq,'gazette',seq,$1 FROM (SELECT nextval('public.matchday_editorial_id')::int AS seq) generated
          ON CONFLICT (lower(name)) WHERE provider='gazette' DO UPDATE SET name=matchday_teams.name RETURNING id`, [name]);
        ids.set(name, team.id);
      }
      const { rows: [fixture] } = await client.query(`INSERT INTO public.matchday_fixtures
        (id,provider,provider_id,competition_id,season,home_id,away_id,kickoff_at,status,round,venue,featured,fixture_source_url,updated_at)
        SELECT 'gazette-' || seq,'gazette',seq,$1,$2,$3,$4,$5,'scheduled',$6,$7,$8,$9,now()
        FROM (SELECT nextval('public.matchday_editorial_id')::int AS seq) generated RETURNING id`,
      [competition.id, competition.season, ids.get(home), ids.get(away), new Date(kickoff),
        clip(req.body.round, 120) || null, clip(req.body.venue, 120) || null, featured, source.href]);
      return fixture.id;
    });
    if (!fixtureId) return res.status(404).json({ error: 'Choose an enabled competition.' });
    res.status(201).json({ id: fixtureId });
  }));

  app.put('/api/admin/newsroom/fixture/:id', ...change, read(async (req, res) => {
    const { featured, status, homeScore, awayScore } = req.body;
    const finished = status === 'completed';
    const kickoff = Date.parse(req.body.kickoff);
    const fixtureSource = safeHttpsUrl(clip(req.body.fixtureSource, 1000));
    const resultSource = safeHttpsUrl(clip(req.body.resultSource, 1000));
    const validateScore = (score) => Number.isInteger(score) && score >= 0 && score <= 100;
    if (typeof featured !== 'boolean' || !['scheduled','postponed','cancelled','completed'].includes(status) || !Number.isFinite(kickoff)
      || !fixtureSource || (finished && (!validateScore(homeScore) || !validateScore(awayScore) || !resultSource || kickoff > Date.now()))) {
      return res.status(400).json({ error: 'Enter a verified fixture source, kickoff and status. A final result also needs both scores, a result source and a past kickoff.' });
    }
    const result = await db.query(`UPDATE public.matchday_fixtures SET featured=$2,status=$3,kickoff_at=$4,
      round=$5,venue=$6,fixture_source_url=$7,home_score=$8,away_score=$9,result_source_url=$10,result_note=$11,
      updated_at=statement_timestamp(),details_at=CASE WHEN $3='completed' THEN statement_timestamp() END
      WHERE id=$1 AND provider='gazette' RETURNING id`, [req.params.id, featured, status, new Date(kickoff),
      clip(req.body.round, 120) || null, clip(req.body.venue, 120) || null, fixtureSource.href,
      finished ? homeScore : null, finished ? awayScore : null, finished ? resultSource.href : null,
      finished ? clip(req.body.resultNote, 500) || null : null]);
    if (!result.rowCount) return res.status(404).json({ error: 'Match not found.' });
    res.json({ ok: true });
  }));

  app.put('/api/admin/newsroom/fixture/:id/story', ...change, read(async (req, res) => {
    const story = clip(req.body.story, 180);
    const kind = req.body.kind;
    if (!story || !['preview','match_report','analysis'].includes(kind)) {
      return res.status(400).json({ error: 'Enter a story ID or slug and choose its coverage type.' });
    }
    const result = await db.query(`UPDATE public.articles SET fixture_id=f.id,editorial_kind=$3,
      updated_at=statement_timestamp() FROM public.matchday_fixtures f
      WHERE f.id=$1 AND f.provider='gazette' AND ($3='preview' OR f.status='completed')
        AND public.articles.id=(SELECT id FROM public.articles WHERE id=$2 OR slug=$2 ORDER BY (id=$2) DESC LIMIT 1)
        AND (fixture_id IS NULL OR fixture_id=f.id)
        AND (source_kind<>'ai' OR editorial_kind IS NULL OR editorial_kind=$3) RETURNING public.articles.id`,
    [req.params.id, story, kind]);
    if (!result.rowCount) return res.status(404).json({ error: 'Choose an available story. A match report or analysis also needs a recorded final result.' });
    res.json({ linked: result.rows[0].id });
  }));

  app.post('/api/admin/newsroom/team-news', ...change, read(async (req, res) => {
    const { fixtureId, teamId, confidence } = req.body;
    const headline = clip(req.body.headline, 160);
    const detail = clip(req.body.detail, 1000);
    const source = safeHttpsUrl(clip(req.body.sourceUrl, 1000));
    const reportedAt = Date.parse(req.body.reportedAt);
    if (headline.length < 5 || detail.length < 5 || !['confirmed', 'reported', 'unverified'].includes(confidence)
      || !source || !Number.isFinite(reportedAt) || reportedAt > Date.now() + 300000
      || typeof fixtureId !== 'string' || typeof teamId !== 'string' || fixtureId.length > 80 || teamId.length > 80) {
      return res.status(400).json({ error: 'Add a team, headline, report, source link, recent timestamp, and verification label.' });
    }
    const result = await db.query(`INSERT INTO public.newsroom_team_news
        (id,fixture_id,team_id,editor_id,headline,detail,confidence,source_url,reported_at)
      SELECT $1,f.id,$3,$4,$5,$6,$7,$8,$9 FROM public.matchday_fixtures f WHERE id=$2 AND f.provider='gazette' AND $3 IN (home_id,away_id) RETURNING id`,
    [randomUUID(), fixtureId, teamId, req.authUserId, headline, detail, confidence, source.href, new Date(reportedAt)]);
    if (!result.rowCount) return res.status(404).json({ error: 'This club does not belong to the selected fixture.' });
    res.status(201).json({ id: result.rows[0].id });
  }));

  app.delete('/api/admin/newsroom/team-news/:id', ...change, read(async (req, res) => {
    if (!uuid.test(req.params.id)) return res.sendStatus(404);
    const result = await db.query('UPDATE public.newsroom_team_news SET withdrawn_at=now() WHERE id=$1 AND withdrawn_at IS NULL RETURNING id',
    [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'This report is no longer visible.' });
    res.sendStatus(204);
  }));

  app.get('/api/admin/newsroom/media', ...restricted, read(async (req, res) => {
    const [budget, requests, assets] = await Promise.all([
      db.query(`SELECT b.starts_on AS "startsOn",b.ends_on AS "endsOn",b.credit_limit::float AS "limit",
        coalesce(sum(r.estimated_credits) FILTER (WHERE r.status='approved'),0)::float AS reserved,
        (coalesce(sum(r.actual_credits),0)+coalesce((SELECT sum(ch.credits) FROM public.newsroom_subscription_charges ch
          WHERE ch.charged_on>=b.starts_on AND ch.charged_on<b.ends_on),0))::float AS spent
        FROM public.newsroom_media_cycles b LEFT JOIN public.newsroom_media_requests r ON r.cycle=b.starts_on
        WHERE (now() AT TIME ZONE 'UTC')::date>=b.starts_on AND (now() AT TIME ZONE 'UTC')::date<b.ends_on
        GROUP BY b.starts_on`),
      db.query(`SELECT id,title,prompt,model,estimated_credits::float AS "estimate",actual_credits::float AS "actual",status
        FROM public.newsroom_media_requests ORDER BY (status IN ('pending','approved')) DESC,created_at DESC LIMIT 30`),
      db.query(`SELECT id,title,url,alt,attribution,license,ai_generated AS "aiGenerated"
        FROM public.newsroom_media_assets ORDER BY created_at DESC LIMIT 30`),
    ]);
    res.json({ budget: budget.rows[0] || null, requests: requests.rows, assets: assets.rows });
  }));

  app.post('/api/admin/newsroom/media/cycle', ...change, read(async (req, res) => {
    const { startsOn, endsOn, limit } = req.body;
    if (!isDate(startsOn) || !isDate(endsOn) || startsOn >= endsOn || !isCredit(limit)) {
      return res.status(400).json({ error: 'Enter valid billing cycle dates and a limit from 0 to 100 credits.' });
    }
    await db.query('INSERT INTO public.newsroom_media_cycles (starts_on,ends_on,credit_limit) VALUES ($1,$2,$3)', [startsOn, endsOn, limit]);
    res.status(201).json({ ok: true });
  }));

  app.post('/api/admin/newsroom/media/requests', ...change, read(async (req, res) => {
    const title = clip(req.body.title, 160);
    const prompt = clip(req.body.prompt, 4000);
    const model = clip(req.body.model, 120);
    const estimate = req.body.estimate;
    if (!title || !prompt || (estimate != null && !isCredit(estimate))) {
      return res.status(400).json({ error: 'Add a title, still-image brief, and known cost in credits.' });
    }
    await db.query(`INSERT INTO public.newsroom_media_requests (id,created_by,title,prompt,model,estimated_credits)
      VALUES ($1,$2,$3,$4,$5,$6)`, [randomUUID(), req.authUserId, title, prompt, model || null, estimate ?? null]);
    res.status(201).json({ ok: true });
  }));

  app.post('/api/admin/newsroom/media/requests/:id', ...change, read(async (req, res) => {
    const { decision, actual } = req.body;
    const id = req.params.id;
    if (!uuid.test(id)) return res.sendStatus(404);
    if (decision === 'approve') {
      const { rows } = await db.query('SELECT public.newsroom_approve_media($1,$2) AS decision', [id, req.authUserId]);
      if (rows[0].decision === 'approved') return res.json({ ok: true });
      const reasons = { no_cycle: 'Set the subscription billing cycle first.', not_pending: 'This request is no longer pending.',
        unknown_cost: 'Set an estimate before approving.', budget_exhausted: 'The credit budget has been reached.' };
      return res.status(409).json({ error: reasons[rows[0].decision] });
    }
    if (decision === 'reject') {
      const result = await db.query(`UPDATE public.newsroom_media_requests SET status='rejected',reviewed_by=$2,updated_at=now()
        WHERE id=$1 AND status='pending' RETURNING id`, [id, req.authUserId]);
      return result.rowCount ? res.json({ ok: true }) : res.status(409).json({ error: 'This request is no longer pending.' });
    }
    if (decision === 'estimate') {
      if (!isCredit(req.body.estimate)) return res.status(400).json({ error: 'Enter the confirmed credit estimate.' });
      const result = await db.query(`UPDATE public.newsroom_media_requests SET estimated_credits=$2,updated_at=now()
        WHERE id=$1 AND status='pending' RETURNING id`, [id, req.body.estimate]);
      return result.rowCount ? res.json({ ok: true }) : res.status(409).json({ error: 'This request is no longer pending.' });
    }
    if (!['completed', 'failed'].includes(decision) || !isCredit(actual)) return res.status(400).json({ error: 'Enter the actual cost and result.' });
    const metadata = {
      url: clip(req.body.url, 1000), alt: clip(req.body.alt, 250),
      attribution: clip(req.body.attribution, 300), license: clip(req.body.license, 300),
    };
    const image = safeHttpsUrl(metadata.url);
    if (decision === 'completed' && (!image || !/\.(?:avif|webp|png|jpe?g)$/i.test(image.pathname) || !metadata.alt || !metadata.attribution || !metadata.license)) {
      return res.status(400).json({ error: 'Import a still using its HTTPS image URL, alt text, attribution, and license.' });
    }
    const { rows } = await db.query(`WITH updated AS (
      UPDATE public.newsroom_media_requests SET status=$2,actual_credits=$3,reviewed_by=$4,updated_at=now()
      WHERE id=$1 AND status='approved' AND estimated_credits>=$3 RETURNING id,title,fixture_id
    ), imported AS (
      INSERT INTO public.newsroom_media_assets (id,request_id,fixture_id,url,title,alt,attribution,license,ai_generated)
      SELECT $5,id,fixture_id,$6,title,$7,$8,$9,true FROM updated WHERE $2='completed' RETURNING id
    ) SELECT count(*)::int AS changed FROM updated`,
    [id, decision, actual, req.authUserId, randomUUID(), metadata.url, metadata.alt, metadata.attribution, metadata.license]);
    return rows[0].changed ? res.json({ ok: true }) : res.status(409).json({ error: 'An approved reservation must cover the recorded cost.' });
  }));
}

module.exports = { registerNewsroom };

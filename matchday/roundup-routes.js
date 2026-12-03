'use strict';

const { randomUUID } = require('node:crypto');
const { buildRoundup, editionFixtures, sourceLink, stages, validDate } = require('./roundups');

const assetFields = `id,title,url,alt,attribution,license,ai_generated AS "aiGenerated"`;
const defaultRoundupCover = Object.freeze({
  url: '/public/matchday-higgsfield-cover.webp',
  title: 'Floodlit football ground at dusk',
  alt: 'An empty concrete tunnel opening onto a football pitch under floodlights at dusk',
  attribution: 'Higgsfield for Goalpost Gazette',
  aiGenerated: true,
  width: 1344,
  height: 752,
});

async function roundupCoverForDate(db, date) {
  const edition = await editionByDate(db, date);
  return edition?.asset || defaultRoundupCover;
}

async function editionByDate(db, date, lock = false) {
  const { rows: [edition] } = await db.query(`SELECT coverage_date::text AS date,
    e.media_request_id AS "mediaRequestId",e.cover_asset_id AS "selectedAssetId",
    cover.asset FROM public.matchday_editions e
    LEFT JOIN LATERAL (
      SELECT to_jsonb(image) AS asset FROM (SELECT ${assetFields} FROM public.newsroom_media_assets
        WHERE id=e.cover_asset_id OR request_id=e.media_request_id ORDER BY (id=e.cover_asset_id) DESC NULLS LAST LIMIT 1) image
    ) cover ON true WHERE e.coverage_date=$1${lock ? ' FOR UPDATE OF e' : ''}`, [date]);
  return edition;
}

async function publishedRoundups(db, date, includePending = false) {
  const { rows } = await db.query(`SELECT id,slug,title,excerpt,status,matchday_stage AS stage,
      evidence->>'verified' AS verified,evidence->>'total' AS total,published_at AS "publishedAt"
      ${includePending ? ', reviewed_by IS NULL AS "canRefresh"' : ''}
    FROM public.articles WHERE matchday_date=$1 AND ($2::boolean OR status='published')
    ORDER BY CASE matchday_stage WHEN 'before' THEN 1 WHEN 'midway' THEN 2 ELSE 3 END`, [date, includePending]);
  return rows;
}

function registerPublicRoundups(app, { db, asyncRoute }) {
  app.get('/api/matchday/roundups', asyncRoute(async (req, res) => {
    const date = req.query.date;
    if (!validDate(date)) return res.status(400).json({ error: 'Choose a Matchday roundup date.' });
    if (process.env.NODE_ENV !== 'production' && process.env.MATCHDAY_MODE === 'demo') {
      const today = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Indian/Mauritius' }).format(new Date());
      const items = date === today ? [
        { stage: 'before', title: 'The Gazette Demo League preview', excerpt: 'Harbour Athletic host Vale City, Northbank United take on Westfield Town, and Coast Rovers face Ridge Wanderers.' },
        { stage: 'midway', title: 'At the break in the Demo League', excerpt: 'Harbour Athletic and Vale City went into the break level. Northbank United and Westfield Town drew 0–0. Coast Rovers and Ridge Wanderers were due to kick off later.' },
        { stage: 'after', title: 'The Demo League results roundup', excerpt: 'Harbour Athletic beat Vale City 2–1. Northbank United and Westfield Town drew 0–0. The Coast Rovers result is pending.' },
      ] : [];
      return res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }).json({
        date, demo: true, cover: items.length ? defaultRoundupCover : null, items,
      });
    }
    if (!db.isConnected()) return res.status(503).json({ error: 'Matchday roundup data is unavailable.' });
    try {
      const [items, cover] = await Promise.all([publishedRoundups(db, date), roundupCoverForDate(db, date)]);
      res.set('Cache-Control', 'public, max-age=15').json({ date, items, cover: items.length ? cover : null });
    } catch (error) {
      if (error.code !== '42P01' && error.code !== '42703') throw error;
      res.json({ date, items: [], cover: null });
    }
  }));
}

function registerRoundupDesk(app, { db, restricted, change, read }) {
  const path = '/api/admin/newsroom/matchdays';
  app.get(`${path}/:date`, ...restricted, read(async (req, res) => {
    const date = req.params.date;
    if (!validDate(date)) return res.status(400).json({ error: 'Choose a valid Matchday roundup date.' });
    const [edition, fixtures, stories, images] = await Promise.all([
      editionByDate(db, date), editionFixtures(db, date), publishedRoundups(db, date, true),
      db.query('SELECT id,title,ai_generated AS "aiGenerated" FROM public.newsroom_media_assets ORDER BY created_at DESC LIMIT 50'),
    ]);
    const coverage = Object.keys(stages).map((stage) => {
      const { ready, verified, total } = buildRoundup(date, stage, fixtures);
      return { stage, ready, verified, total, story: stories.find((story) => story.stage === stage) || null };
    });
    res.json({ date, edition: edition || null, coverage, images: images.rows, fixtures: fixtures.map(({ teamNews, ...fixture }) => fixture) });
  }));

  app.post(`${path}/:date`, ...change, read(async (req, res) => {
    const date = req.params.date;
    if (!validDate(date)) return res.status(400).json({ error: 'Choose a valid Matchday roundup date.' });
    await db.query(`INSERT INTO public.matchday_editions (coverage_date,created_by) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [date, req.authUserId]);
    res.status(201).json({ date });
  }));

  app.put(`${path}/:date/midway/:id`, ...change, read(async (req, res) => {
    const { date, id } = req.params;
    const { homeScore, awayScore, observedAt } = req.body;
    const source = sourceLink(req.body.sourceUrl);
    const seen = Date.parse(observedAt);
    const note = typeof req.body.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
    if (!validDate(date) || !source || !Number.isFinite(seen) || seen > Date.now()
      || [homeScore, awayScore].some((value) => !Number.isInteger(value) || value < 0 || value > 100)) {
      return res.status(400).json({ error: 'Enter both half-time scores, the time of the update, and its source.' });
    }
    const result = await db.query(`INSERT INTO public.matchday_midway_notes
      (fixture_id,home_score,away_score,observed_at,source_url,note,editor_id)
      SELECT f.id,$3,$4,$5,$6,$7,$8 FROM public.matchday_fixtures f
      JOIN public.matchday_competitions c ON c.id=f.competition_id AND c.enabled
      JOIN public.matchday_editions d ON d.coverage_date=(f.kickoff_at AT TIME ZONE 'Indian/Mauritius')::date
      WHERE f.id=$1 AND d.coverage_date=$2 AND f.provider='gazette' AND $5>=f.kickoff_at
        AND f.status NOT IN ('cancelled','postponed')
        AND (f.status<>'completed' OR $5<=f.details_at)
      ON CONFLICT (fixture_id) DO UPDATE SET home_score=excluded.home_score,away_score=excluded.away_score,
        observed_at=excluded.observed_at,source_url=excluded.source_url,note=excluded.note,editor_id=excluded.editor_id,updated_at=now()
      RETURNING fixture_id`, [id, date, homeScore, awayScore, new Date(seen), source, note, req.authUserId]);
    if (!result.rowCount) return res.status(409).json({ error: 'The note must belong to an active fixture on the selected matchday and follow its kickoff.' });
    res.json({ ok: true });
  }));

  app.post(`${path}/:date/cover-brief`, ...change, read(async (req, res) => {
    const date = req.params.date;
    if (!validDate(date)) return res.status(400).json({ error: 'Choose a valid Matchday roundup date.' });
    const result = await db.transaction(async (client) => {
      const edition = await editionByDate(client, date, true);
      if (!edition) return { error: 'Create the big matchday first.', status: 404 };
      if (edition.mediaRequestId || edition.asset) return { error: 'This matchday already has a cover or cover brief.', status: 409 };
      const id = randomUUID();
      const prompt = 'Editorial still illustration for Goalpost Gazette, an independent football publication. A floodlit football ground from the tunnel, with a neutral grass pitch and dark olive shadows. Realistic sports editorial photography style, wide landscape composition with room for a headline. No people, real stadium identifiers, club crests, sponsors, text, or depictions of a specific match. Reuse the same image for a preview, midway roundup and full-time roundup.';
      await client.query(`INSERT INTO public.newsroom_media_requests (id,created_by,title,prompt)
        VALUES ($1,$2,$3,$4)`, [id, req.authUserId, `Higgsfield Matchday still · ${date}`, prompt]);
      await client.query('UPDATE public.matchday_editions SET media_request_id=$2 WHERE coverage_date=$1', [date, id]);
      return { id };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(201).json({ id: result.id });
  }));

  app.put(`${path}/:date/cover`, ...change, read(async (req, res) => {
    const date = req.params.date;
    const id = req.body.assetId;
    if (!validDate(date) || typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) {
      return res.status(400).json({ error: 'Select a still from the media library.' });
    }
    const result = await db.query(`UPDATE public.matchday_editions SET cover_asset_id=$2 WHERE coverage_date=$1
      AND EXISTS (SELECT 1 FROM public.newsroom_media_assets WHERE id=$2) RETURNING coverage_date`, [date, id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Matchday or still image not found.' });
    res.json({ ok: true });
  }));

  app.post(`${path}/:date/roundups/:stage`, ...change, read(async (req, res) => {
    const { date, stage } = req.params;
    if (!validDate(date) || !Object.hasOwn(stages, stage)) return res.status(400).json({ error: 'Choose a valid Matchday date and stage.' });
    const result = await db.transaction(async (client) => {
      const edition = await editionByDate(client, date, true);
      if (!edition) return { error: 'Create the big matchday first.', status: 404 };
      const fixtures = await editionFixtures(client, date);
      const story = buildRoundup(date, stage, fixtures);
      if (!story.ready) return {
        error: `This roundup needs sources for more than half of the fixtures. ${story.verified} of ${story.total} are verified.`,
        status: 409,
      };
      const { rows: [editor] } = await client.query(`SELECT coalesce(nullif(display_name,''),username) AS name
        FROM public.profiles WHERE id=$1`, [req.authUserId]);
      if (!editor) return { error: 'Confirm the editor profile first.', status: 403 };
      const asset = edition.asset || defaultRoundupCover;
      const id = `gazette-matchday-${date}-${stage}`;
      const write = await client.query(`INSERT INTO public.articles AS a
        (id,slug,title,excerpt,content,author,author_id,category,source_kind,editorial_kind,status,
          matchday_date,matchday_stage,evidence,image_url,image_alt,timestamp)
        VALUES ($1,$1,$2,$3,$4,$5,$6,'Matchday','staff','roundup','pending_review',$7,$8,$9,$10,$11,$12)
        ON CONFLICT (matchday_date,matchday_stage) DO UPDATE SET
          title=excluded.title,excerpt=excluded.excerpt,content=excluded.content,evidence=excluded.evidence,
          image_url=excluded.image_url,image_alt=excluded.image_alt,status='pending_review',reviewed_by=null,updated_at=statement_timestamp()
        WHERE a.status IN ('draft','pending_review') AND a.reviewed_by IS NULL RETURNING id,slug,status`,
      [id, story.title, story.excerpt, story.content, editor.name, req.authUserId, date, stage, JSON.stringify(story.evidence),
        asset.url, `${asset.aiGenerated ? 'AI-generated illustration. ' : ''}${asset.alt}`, new Date().toISOString()]);
      if (!write.rowCount) return { error: 'A reviewed roundup already exists. Open it in the editorial queue to make a correction.', status: 409 };
      return { article: write.rows[0], verified: story.verified, total: story.total };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(201).json(result);
  }));
}

module.exports = { defaultRoundupCover, registerPublicRoundups, registerRoundupDesk, roundupCoverForDate };

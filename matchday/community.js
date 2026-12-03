'use strict';

const { randomUUID } = require('node:crypto');
const { publicMatch } = require('./routes');

const available = `f.competition_id IN (SELECT id FROM public.matchday_competitions WHERE enabled)
  AND ${publicMatch}`;
const predictionOpen = `f.status='scheduled' AND f.kickoff_at>now() AND NOT EXISTS
  (SELECT 1 FROM public.matchday_status_history WHERE fixture_id=f.id
    AND status IN ('live','half_time','extra_time','penalties','suspended','abandoned','completed','awarded'))`;
const validId = (value) => typeof value === 'string' && /^[a-z0-9-]{1,80}$/.test(value);

function registerMatchdayCommunity(app, { db, asyncRoute, auth, sameOrigin, communityRateLimit, requireDb, requireAdmin }) {
  const privateRoute = [auth, requireDb];
  const mutate = [...privateRoute, sameOrigin, communityRateLimit];
  const votingHours = Math.min(72, Math.max(1, Number(process.env.MATCHDAY_VOTING_HOURS) || 24));
  const voteOpen = `f.status = 'completed' AND f.status_changed_at + make_interval(hours => ${Math.floor(votingHours)}) > now()`;
  const safe = (handler) => asyncRoute(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.params.id !== undefined && !validId(req.params.id)) return res.status(404).json({ error: 'Matchday item not found.' });
    try { await handler(req, res); }
    catch (error) {
      if (error.code !== '42P01') throw error;
      res.status(503).json({ error: 'Matchday community features are unavailable.' });
    }
  });

  app.get('/api/matchday/favourites', ...privateRoute, safe(async (req, res) => {
    const { rows } = await db.query('SELECT team_id FROM public.matchday_favourites WHERE user_id=$1', [req.authUserId]);
    res.json({ items: rows.map((row) => row.team_id) });
  }));

  app.put('/api/matchday/favourites/:id', ...mutate, safe(async (req, res) => {
    const { favourite } = req.body;
    if (typeof favourite !== 'boolean') return res.status(400).json({ error: 'Choose whether to favourite this club.' });
    if (!favourite) {
      await db.query('DELETE FROM public.matchday_favourites WHERE user_id=$1 AND team_id=$2', [req.authUserId, req.params.id]);
    } else {
      const result = await db.query(`INSERT INTO public.matchday_favourites (user_id,team_id)
        SELECT $1,$2 WHERE EXISTS (SELECT 1 FROM public.matchday_fixtures f WHERE $2 IN (f.home_id,f.away_id) AND ${available})
        ON CONFLICT (user_id,team_id) DO UPDATE SET team_id=excluded.team_id RETURNING team_id`, [req.authUserId, req.params.id]);
      if (!result.rowCount) return res.status(404).json({ error: 'Club not found.' });
    }
    res.json({ favourite });
  }));

  app.get('/api/matchday/engagement/:id', requireDb, safe(async (req, res) => {
    const { rows } = await db.query(`SELECT ${predictionOpen} AS "predictionOpen", ${voteOpen} AS "votingOpen",
      coalesce((SELECT jsonb_agg(result) FROM (SELECT player_id AS "playerId", count(*)::int AS votes
        FROM public.matchday_player_votes WHERE fixture_id=f.id GROUP BY player_id ORDER BY votes DESC, player_id) result),'[]') AS votes,
      coalesce((SELECT jsonb_agg(thread ORDER BY thread."createdAt") FROM (
        SELECT c.id,c.body,coalesce(nullif(p.display_name,''),p.username) AS author,c.created_at AS "createdAt"
        FROM public.matchday_comments c JOIN public.profiles p ON p.id=c.user_id
        WHERE c.fixture_id=f.id AND c.visible ORDER BY c.created_at DESC,c.id DESC LIMIT 70) thread),'[]') AS comments,
      (SELECT count(*)::int FROM public.matchday_predictions WHERE fixture_id=f.id AND home_score>away_score) AS "homePicks",
      (SELECT count(*)::int FROM public.matchday_predictions WHERE fixture_id=f.id AND home_score=away_score) AS "drawPicks",
      (SELECT count(*)::int FROM public.matchday_predictions WHERE fixture_id=f.id AND home_score<away_score) AS "awayPicks"
      FROM public.matchday_fixtures f WHERE f.id=$1 AND ${available}`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Match not found.' });
    res.json(rows[0]);
  }));

  app.get('/api/matchday/engagement/:id/mine', ...privateRoute, safe(async (req, res) => {
    const { rows } = await db.query(`SELECT prediction.home_score AS "homeScore", prediction.away_score AS "awayScore",
      CASE WHEN f.status='completed' AND f.home_score IS NOT NULL AND f.away_score IS NOT NULL AND prediction.user_id IS NOT NULL
        THEN f.home_score=prediction.home_score AND f.away_score=prediction.away_score END AS exact,
      ballot.player_id AS "playerId"
      FROM public.matchday_fixtures f LEFT JOIN public.matchday_predictions prediction ON prediction.fixture_id=f.id AND prediction.user_id=$2
      LEFT JOIN public.matchday_player_votes ballot ON ballot.fixture_id=f.id AND ballot.user_id=$2
      WHERE f.id=$1 AND ${available}`, [req.params.id, req.authUserId]);
    res.json(rows[0] || {});
  }));

  app.put('/api/matchday/engagement/:id/prediction', ...mutate, safe(async (req, res) => {
    const { homeScore, awayScore } = req.body;
    if ([homeScore, awayScore].some((score) => !Number.isInteger(score) || score < 0 || score > 30)) {
      return res.status(400).json({ error: 'Enter two whole-number scores from 0 to 30.' });
    }
    const result = await db.query(`WITH fixture AS MATERIALIZED (
      SELECT f.* FROM public.matchday_fixtures f WHERE f.id=$1 AND ${available} FOR UPDATE
    ) INSERT INTO public.matchday_predictions (fixture_id,user_id,home_score,away_score)
      SELECT id,$2,$3,$4 FROM fixture f WHERE ${predictionOpen}
      ON CONFLICT (fixture_id,user_id) DO UPDATE SET home_score=excluded.home_score,away_score=excluded.away_score,updated_at=now()
      RETURNING home_score AS "homeScore", away_score AS "awayScore"`, [req.params.id, req.authUserId, homeScore, awayScore]);
    if (!result.rowCount) return res.status(409).json({ error: 'Predictions are closed for this fixture.' });
    res.json(result.rows[0]);
  }));

  app.post('/api/matchday/engagement/:id/vote', ...mutate, safe(async (req, res) => {
    const { playerId } = req.body;
    if (!validId(playerId)) return res.status(400).json({ error: 'Choose a player from this match.' });
    const result = await db.query(`WITH fixture AS MATERIALIZED (
      SELECT f.* FROM public.matchday_fixtures f WHERE f.id=$1 AND ${available} FOR UPDATE
    ) INSERT INTO public.matchday_player_votes (fixture_id,user_id,player_id)
      SELECT id,$2,$3 FROM fixture f WHERE ${voteOpen}
        AND f.player_stats @> jsonb_build_array(jsonb_build_object('id',$3::text))
      ON CONFLICT (fixture_id,user_id) DO NOTHING RETURNING player_id AS "playerId"`, [req.params.id, req.authUserId, playerId]);
    if (!result.rowCount) return res.status(409).json({ error: 'Voting is closed, this player is unavailable, or you already voted.' });
    res.json(result.rows[0]);
  }));

  app.post('/api/matchday/engagement/:id/comments', ...mutate, safe(async (req, res) => {
    const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
    if (body.length < 2 || body.length > 2000) return res.status(400).json({ error: 'Write a comment of 2–2,000 characters.' });
    const result = await db.query(`INSERT INTO public.matchday_comments (id,fixture_id,user_id,body)
      SELECT $3,f.id,$2,$4 FROM public.matchday_fixtures f WHERE f.id=$1 AND ${available} RETURNING id`,
    [req.params.id, req.authUserId, randomUUID(), body]);
    if (!result.rowCount) return res.status(404).json({ error: 'Match not found.' });
    res.status(201).json({ id: result.rows[0].id });
  }));

  app.post('/api/matchday/comments/:id/report', ...mutate, safe(async (req, res) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(req.params.id)) return res.sendStatus(404);
    await db.query(`INSERT INTO public.matchday_comment_reports (comment_id,user_id)
      SELECT id,$2 FROM public.matchday_comments WHERE id=$1 AND visible AND user_id<>$2
      ON CONFLICT DO NOTHING`, [req.params.id, req.authUserId]);
    res.sendStatus(204);
  }));

  app.delete('/api/admin/matchday/comments/:id', ...mutate, requireAdmin, safe(async (req, res) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(req.params.id)) return res.sendStatus(404);
    await db.query('UPDATE public.matchday_comments SET visible=false WHERE id=$1', [req.params.id]);
    res.sendStatus(204);
  }));
}

module.exports = { registerMatchdayCommunity };

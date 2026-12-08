'use strict';

require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const db = require('../db');

const fixtureFields = `SELECT f.id, c.name AS competition, h.name AS home, a.name AS away,
    f.kickoff_at AS kickoff, f.status, f.home_score AS "homeScore", f.away_score AS "awayScore",
    f.fixture_source_url AS "fixtureSource", f.result_source_url AS "resultSource"
  FROM public.matchday_fixtures f
  JOIN public.matchday_competitions c ON c.id = f.competition_id AND c.enabled
  JOIN public.matchday_teams h ON h.id = f.home_id
  JOIN public.matchday_teams a ON a.id = f.away_id
  WHERE f.provider = 'gazette' AND f.kickoff_at <= now() - interval '3 hours'`;

function validResult(result) {
  if (!result || typeof result.id !== 'string' || !/^gazette-\d+$/.test(result.id)
    || ![result.competition, result.home, result.away, result.kickoff].every(value => typeof value === 'string' && value)
    || ![result.homeScore, result.awayScore].every(score => Number.isInteger(score) && score >= 0 && score <= 100)
    || typeof result.source !== 'string' || result.source.length > 1000) return false;
  try {
    const source = new URL(result.source);
    return source.protocol === 'https:' && !source.username && !source.password;
  } catch {
    return false;
  }
}

async function apply(results) {
  if (!Array.isArray(results) || !results.length || results.length > 100 || !results.every(validResult)
    || new Set(results.map(row => row.id)).size !== results.length) {
    throw new Error('Supply 1–100 distinct fixtures with full-time scores and verified HTTPS result links.');
  }
  return db.transaction(async client => {
    const ids = results.map(row => row.id).sort();
    const current = await client.query(fixtureFields + ' AND f.id = ANY($1::text[]) ORDER BY f.id FOR UPDATE OF f', [ids]);
    const byId = new Map(current.rows.map(row => [row.id, row]));
    const changes = [];
    for (const result of results) {
      const fixture = byId.get(result.id);
      if (!fixture || fixture.competition !== result.competition || fixture.home !== result.home || fixture.away !== result.away
        || fixture.kickoff.toISOString() !== result.kickoff) throw new Error('Fixture does not match the pending calendar record: ' + result.id);
      if (fixture.status === 'completed' && fixture.homeScore === result.homeScore && fixture.awayScore === result.awayScore) continue;
      if (fixture.status !== 'scheduled' || fixture.resultSource || fixture.homeScore !== null || fixture.awayScore !== null) {
        throw new Error('Fixture already has an editorial update: ' + result.id);
      }
      changes.push(result);
    }
    const published = await client.query(`UPDATE public.matchday_fixtures f SET status='completed', home_score=r."homeScore",
        away_score=r."awayScore", result_source_url=r.source, updated_at=statement_timestamp(), details_at=statement_timestamp()
      FROM jsonb_to_recordset($1::jsonb) AS r(id text,"homeScore" integer,"awayScore" integer,source text)
      WHERE f.id=r.id RETURNING f.id`, [JSON.stringify(changes)]);
    return { updated: published.rowCount, alreadyConfirmed: results.length - published.rowCount };
  });
}

async function main() {
  const [operation = 'list', path] = process.argv.slice(2);
  if (operation === 'list') {
    const result = await db.query(fixtureFields + " AND f.status='scheduled' AND f.home_score IS NULL AND f.away_score IS NULL ORDER BY f.kickoff_at,f.id LIMIT 100");
    return result.rows;
  }
  if (operation === 'apply' && path) return apply(JSON.parse(fs.readFileSync(path, 'utf8')));
  throw new Error('Use list or apply <verified-results.json>.');
}

main().then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => db.close());

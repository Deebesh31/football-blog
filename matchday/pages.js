'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { demoMatchday } = require('./demo');
const { publicMatch } = require('./routes');

const template = fs.readFileSync(path.join(__dirname, 'page.html'), 'utf8');
const pages = [
  ['/matchday', 'matchday', 'Before and after the whistle', 'Matchday Centre', 'Read previews, check upcoming fixtures, and find results and match reports.'],
  ['/matchday/fixture/:id', 'fixture', 'Matchday Centre', 'Match centre', 'Find team news, previews, and the Gazette’s coverage after full-time.'],
  ['/matchday/competition/:id', 'competition', 'Competitions', 'Competition', 'Fixtures, results and standings.'],
  ['/matchday/club/:id', 'club', 'Clubs', 'Club', 'Upcoming fixtures and recent results.'],
  ['/daily-stories', 'daily', 'The Gazette newsroom', 'Daily Stories', 'Football news and developments reviewed by the Gazette editor.'],
  ['/tactical-room', 'tactical', 'Analysis', 'Tactical Room', 'Match previews, reports and tactical analysis from the Gazette.'],
  ['/newsroom', 'newsroom', 'Editorial tools', 'Editorial Control Centre', 'Review submissions, match coverage and still-image requests.'],
];

function registerMatchdayPages(app, { db, escapeHtml, asyncRoute }) {
  for (const [route, page, kicker, defaultHeading, description] of pages) {
    app.get(route, asyncRoute(async (req, res) => {
      let heading = defaultHeading;
      const demo = process.env.NODE_ENV !== 'production' && process.env.MATCHDAY_MODE === 'demo' ? demoMatchday() : null;
      const id = req.params.id;
      let recognized = !id;
      if (id && /^[a-z0-9-]{1,80}$/.test(id)) {
        if (demo) {
          const match = demo.fixtures.find((fixture) => fixture.id === id);
          const entity = page === 'competition' ? demo.competition : demo.teams.find((team) => team.id === id);
          const name = page === 'fixture' ? match && `${match.home.name} v ${match.away.name}` : entity?.id === id && entity.name;
          if (name) { heading = name; recognized = true; }
        } else if (db.isConnected()) {
          try {
            const joins = 'JOIN public.matchday_competitions c ON c.id = f.competition_id AND c.enabled';
            const queries = {
              fixture: `SELECT h.name || ' v ' || a.name AS name FROM public.matchday_fixtures f ${joins}
                JOIN public.matchday_teams h ON h.id = f.home_id JOIN public.matchday_teams a ON a.id = f.away_id
                WHERE f.id = $1 AND ${publicMatch}`,
              competition: `SELECT c.name FROM public.matchday_competitions c
                WHERE c.id = $1 AND c.enabled AND c.provider='gazette'`,
              club: `SELECT t.name FROM public.matchday_teams t WHERE t.id = $1 AND EXISTS
                (SELECT 1 FROM public.matchday_fixtures f ${joins} WHERE ${publicMatch} AND t.id IN (f.home_id,f.away_id))`,
            };
            const result = await db.query(queries[page], [id]);
            if (result.rowCount) { heading = result.rows[0].name; recognized = true; }
          } catch (error) {
            if (error.code !== '42P01') throw error;
          }
        }
      }
      const canonical = escapeHtml(req.path);
      const title = `${escapeHtml(heading)} — Goalpost Gazette`;
      const metadata = `<title>${title}</title><link rel="canonical" href="${canonical}">
        <meta name="description" content="${escapeHtml(description)}"><meta property="og:title" content="${title}">
        <meta property="og:description" content="${escapeHtml(description)}"><meta property="og:type" content="website">`;
      if (demo || page === 'newsroom' || !recognized) res.set('X-Robots-Tag', 'noindex');
      res.status(recognized ? 200 : 404).type('html').send(template.replace(/\{\{(metadata|extras|page|heading|kicker|description)\}\}/g, (_match, key) => ({
        metadata, extras: page === 'newsroom' ? '<script src="/public/newsroom.js" defer></script>' : '', page,
        kicker: escapeHtml(kicker), heading: escapeHtml(heading), description: escapeHtml(description),
      })[key]));
    }));
  }
}

module.exports = { registerMatchdayPages };

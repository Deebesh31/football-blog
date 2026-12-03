'use strict';

// These fixtures are available only in explicit, non-production demo mode.
function demoMatchday(now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  const kickoff = new Date(`${day}T12:00:00Z`).getTime();
  const competition = { id: 'demo-division', name: 'Gazette Demo League', season: 2026 };
  const home = { id: 'demo-harbour', name: 'Harbour Athletic' };
  const away = { id: 'demo-vale', name: 'Vale City' };
  const ridge = { id: 'demo-ridge', name: 'Ridge Wanderers' };
  const coast = { id: 'demo-coast', name: 'Coast Rovers' };
  const northbank = { id: 'demo-northbank', name: 'Northbank United' };
  const westfield = { id: 'demo-westfield', name: 'Westfield Town' };
  const teams = [home, away, ridge, coast, northbank, westfield];
  const updatedAt = new Date(now).toISOString();
  const lineup = (club, initial) => ({
    teamId: club.id, formation: club === home ? '4-3-3' : '4-2-3-1',
    players: Array.from({ length: 11 }, (_, i) => ({
      id: `${club.id}-${i + 1}`, name: `${initial}. ${['Reed','Marsh','Bennett','Ross','Cole','Banks','Price','Evans','Grant','Shaw','Dale'][i]}`,
      shirt: i + 1, position: i === 0 ? 'G' : i < 5 ? 'D' : i < 8 ? 'M' : 'F', grid: null,
    })),
  });
  const lineups = [lineup(home, 'A'), lineup(away, 'J')];
  const finished = {
    id: 'demo-harbour-vale', competition, home, away, status: 'completed', featured: true,
    kickoffAt: new Date(now - 3 * 3600000).toISOString(), updatedAt, detailsAt: updatedAt, lineupsAvailable: true,
    round: 'Matchweek 12', season: 2026, venue: 'Harbour Ground', minute: null, stoppage: null,
    homeScore: 2, awayScore: 1, lineups, publishedStories: [],
    events: [
      { id: 'goal-1', teamId: home.id, type: 'Goal', detail: 'Normal Goal', minute: 19, player: lineups[0].players[8] },
      { id: 'goal-2', teamId: away.id, type: 'Goal', detail: 'Normal Goal', minute: 45, stoppage: 2, player: lineups[1].players[10] },
      { id: 'goal-3', teamId: home.id, type: 'Goal', detail: 'Normal Goal', minute: 61, player: lineups[0].players[9] },
    ],
    teamStats: [
      { teamId: home.id, values: [{ label: 'Ball Possession', value: 57, unit: '%' }, { label: 'Shots on Goal', value: 5, unit: '' }, { label: 'Red Cards', value: 0, unit: '' }] },
      { teamId: away.id, values: [{ label: 'Ball Possession', value: 43, unit: '%' }, { label: 'Shots on Goal', value: 3, unit: '' }] },
    ],
    playerStats: [{ ...lineups[0].players[8], teamId: home.id, rating: 8.2, minutes: 90, goals: 1, assists: 0 }],
  };
  const detail = (id, start, homeTeam, awayTeam, status, homeScore = null, awayScore = null) => ({
    id: `demo-${id}`, competition, home: homeTeam, away: awayTeam, status, homeScore, awayScore,
    featured: false, kickoffAt: new Date(kickoff + start * 3600000).toISOString(), updatedAt,
    detailsAt: null, lineupsAvailable: false, round: 'Matchweek 12', season: 2026, venue: `${homeTeam.name} Ground`,
    events: [], lineups: [], teamStats: [], playerStats: [], publishedStories: [],
  });
  const earlier = { ...detail('northbank-westfield', -4, northbank, westfield, 'completed', 0, 0),
    kickoffAt: new Date(now - 4 * 3600000).toISOString() };
  const fixtures = [finished, detail('coast-ridge', 5, coast, ridge, 'scheduled'), earlier,
    detail('ridge-vale', 29, ridge, away, 'postponed')];
  const standings = [teams.map((club, i) => ({ team: club, rank: i + 1, group: 'Gazette Demo League',
    played: 11, won: 7 - i, drawn: 2, lost: 2 + i, points: 23 - i * 3, goalDifference: 14 - i * 4 }))];
  return { competition, fixtures, teams, standings, updatedAt };
}

module.exports = { demoMatchday };

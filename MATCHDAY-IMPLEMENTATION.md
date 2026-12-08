# Goalpost Gazette matchday and newsroom

## Editorial scope

Matchday covers the build-up and the result. Before kickoff, the editor publishes a sourced fixture, team news, and a preview. After full-time, the editor records the confirmed score and links the match report or analysis. The fixture keeps the same URL throughout. On a designated big matchday, Matchday also publishes three separate roundups across the day’s covered competitions. Daily Stories keeps its three slots on those days.

Matchday stores editorial records in Supabase. Opening the website reads those records through Express. The feature requires no football data API account, live-score polling, scraper, or fixture synchronization worker. A fixture whose kickoff has passed stays marked **Result pending** until the editor records the result.

An editor can check a public site during the match when the publisher has posted an update. For example, UEFA publishes halftime reports for some fixtures. The Premier League publishes post-match reports. Read the original source and summarize in the Gazette's own words. A halftime note can be published as a separately sourced article if the editor chooses. The fixture page only publishes the final score. [UEFA halftime report example](https://www.uefa.com/newsfiles/UCL/2026/2045975_HR.pdf) · [Premier League report example](https://www.premierleague.com/en/news/4771127/match-report)

## Local preview

Set `MATCHDAY_MODE=demo` and run `npm start`. Open `http://localhost:5500/matchday` or the configured port. The calendar and sample fixture pages use clearly labeled fictional matches and need neither a database connection nor a football provider token. Production mode disables the demo.

## Real editorial coverage

1. Apply `supabase/schema.sql`, `supabase/admin-auth.sql`, and `supabase/story-review.sql` as needed. Then apply `supabase/matchday.sql`, `supabase/newsroom.sql`, `supabase/matchday-community.sql`, `supabase/media-library.sql`, and `supabase/matchday-roundups.sql`, in that order. Existing newsroom installations should reapply the updated `newsroom.sql` for version history on roundups.
2. Configure the normal Gazette database connection and Supabase Auth. In the signed-in editor's account menu, open **Editorial Control Centre**.
3. Under **Fixture desk**, add a fixture with the competition, kickoff, clubs, and a public source link. The list starts with the Premier League, LaLiga, Serie A, Bundesliga, Ligue 1, and UEFA Champions League. Add other competitions under **Competition coverage**.
4. Publish source-linked team news and link a preview by story slug. A linked draft stays private until the existing review workflow publishes it.
5. After full-time, open **Edit fixture or record result**, choose **Full-time result**, and enter both scores with a result source. Link the report or analysis. Corrections retain the fixture URL and appear on the next visit or page refresh.

For a batch of confirmed results, run `npm run results:matchday -- list` to get the pending fixture identities. Verify the full-time scores against public result reports. Save a JSON array with the fixture's `id`, `competition`, `home`, `away`, and unchanged ISO UTC `kickoff` from the listing, plus integer `homeScore`, `awayScore`, and the HTTPS `source` for each result. Run `npm run results:matchday -- apply PATH_TO_JSON` to update the batch. The command checks the exact fixture identity, allows at least three hours after kickoff, and preserves any previous editorial updates.

The database migration adds editorial IDs and source fields to the match tables. Previously stored data remains intact. Public match queries select Gazette-entered fixtures and supported editorial states. Community predictions lock at the entered kickoff, and discussion stays attached to the same match. Club and competition pages show results from the editorial calendar. Historical formations and statistics are displayed when the match record contains them, including in the local demonstration.

### Big matchdays

1. In the Editorial Control Centre, enter the fixtures from the enabled competitions and mark their Mauritius calendar date as a **big matchday**. The date uses the supplied fixtures as its coverage slate.
2. Prepare the **before kickoff** roundup from the fixture links and published confirmed or reported team news.
3. Enter a **sourced half-time note** for each fixture as reports become available. The **midway roundup** is a single snapshot at the latest verified half-time update. An earlier completed match can be included if its final score was recorded by that snapshot.
4. Enter final scores and optional verified result summaries with report links. Prepare the **full-time roundup** from the results.
5. Review each draft in the existing queue. Each stage has one stable article URL and appears on the Matchday Centre once approved. Every stage requires sources for more than half of the fixtures on its slate. Postponed and cancelled fixtures are listed as schedule changes when sourced.

**Roundup photos.** Add a licensed online photo to the Photo Library with its source, credit, and licence link. Choose it for the edition to use across all three stages. The newsroom can publish roundups without a cover.

## Optional editorial automation

Daily Stories is separate from Matchday. Its three scheduled slots automatically publish verified reporting when enabled. Follow the [Daily Stories setup](supabase/DAILY-DRAFTS-SETUP.md).

Optional AI-assisted match writing uses an editor's stored fixture and result evidence. `npm run draft:matchday` can prepare one private draft for an eligible featured fixture when the model, editor settings, and spending allowance are explicitly enabled. This is a writing aid. Editing fixtures and publishing manual previews and reports do not require it.

Transfer Wire uses OpenAI web search and the existing review queue. Its reporting schedule is independent from Matchday and Daily Stories.

## Verification checklist

- [x] Local Matchday preview with fictional upcoming and completed matches.
- [x] Source-linked fixture creation and result publication, plus a preview or report linked to the same fixture.
- [x] Editor-only writes, draft visibility checks, and rejection of in-play publication states.
- [x] No background match requests from the local homepage or fixture view.
- [x] Three review-only roundup stages, strict majority coverage, grouped competitions and a shared cover.
- [ ] Production rollout after authorization. Real fixtures and final scores are added by an editor using their source links.

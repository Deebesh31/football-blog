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
3. Under **Fixture desk**, add a fixture with the competition, kickoff, clubs, and a public source link. The list starts with Premier League and UEFA Champions League. Add other competitions under **Competition coverage**.
4. Publish source-linked team news and link a preview by story slug. A linked draft stays private until the existing review workflow publishes it.
5. After full-time, open **Edit fixture or record result**, choose **Full-time result**, and enter both scores with a result source. Link the report or analysis. Corrections retain the fixture URL and appear on the next visit or page refresh.

The database migration adds editorial IDs and source fields to the match tables. Previously stored data remains intact. Public match queries select Gazette-entered fixtures and supported editorial states. Community predictions lock at the entered kickoff, and discussion stays attached to the same match. Club and competition pages show results from the editorial calendar. Historical formations and statistics are displayed when the match record contains them, including in the local demonstration.

### Big matchdays

1. In the Editorial Control Centre, enter the fixtures from the enabled competitions and mark their Mauritius calendar date as a **big matchday**. The date uses the supplied fixtures as its coverage slate.
2. Prepare the **before kickoff** roundup from the fixture links and published confirmed or reported team news.
3. Enter a **sourced half-time note** for each fixture as reports become available. The **midway roundup** is a single snapshot at the latest verified half-time update. An earlier completed match can be included if its final score was recorded by that snapshot.
4. Enter final scores and optional verified result summaries with report links. Prepare the **full-time roundup** from the results.
5. Review each draft in the existing queue. Each stage has one stable article URL and appears on the Matchday Centre once approved. Every stage requires sources for more than half of the fixtures on its slate. Postponed and cancelled fixtures are listed as schedule changes when sourced.

**Higgsfield stills.** Use one still across all three stages. The editor can reuse a credited image from the library or queue a Higgsfield still brief with the edition. The library uses the existing subscription-assisted workflow. Confirm an estimate, reserve it against the billing cycle of at most 100 credits, and record the actual cost against the same request. The same imported image appears on the whole edition. Generation happens through the connected Higgsfield account, with zero separate developer API expenditure in this workflow. [Higgsfield app credits](https://higgsfield.ai/creator-hub/help-center/integrations/what-is-higgsfield-mcp)

The bundled `public/matchday-higgsfield-cover.webp` is the default cover, including in the preview. It cost **0.75 Higgsfield subscription credits** on 3 December 2026. The migration records this one-time charge against the cycle containing that date, so a 100-credit cycle has 99.25 credits left before additional Gazette reservations. The Gazette’s reservations measure work recorded in this library. Other activity on the Higgsfield account is reflected in its account balance.

## Optional editorial automation

Daily Stories is separate from Matchday. Its existing three slots can prepare up to three private drafts using web search when authorized and enabled. The editor approves each story before it appears. Follow the [Daily Stories setup](supabase/DAILY-DRAFTS-SETUP.md).

Optional AI-assisted match writing uses an editor's stored fixture and result evidence. `npm run draft:matchday` can prepare one private draft for an eligible featured fixture when the model, editor settings, and spending allowance are explicitly enabled. This is a writing aid. Editing fixtures and publishing manual previews and reports do not require it.

The earlier Transfer Wire integration is separate, optional, and still uses its existing configuration. The editorial Matchday feature does not use it. During an authorized rollout, the Matchday migrations and frontend can ship without enabling any external match automation. Changes to an already deployed job need their own rollout authorization.

## Verification checklist

- [x] Local Matchday preview with fictional upcoming and completed matches.
- [x] Source-linked fixture creation and result publication, plus a preview or report linked to the same fixture.
- [x] Editor-only writes, draft visibility checks, and rejection of in-play publication states.
- [x] No background match requests from the local homepage or fixture view.
- [x] Three review-only roundup stages, strict majority coverage, grouped competitions and a shared cover.
- [ ] Production rollout after authorization. Real fixtures and final scores are added by an editor using their source links.

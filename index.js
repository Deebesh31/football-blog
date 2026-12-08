'use strict';

require('dotenv').config();
const express = require('express');
const validator = require('validator');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const adminAuth = require('./admin-auth');
const { registerMatchday, publicMatch } = require('./matchday/routes');
const { registerMatchdayPages } = require('./matchday/pages');
const { registerMatchdayCommunity } = require('./matchday/community');
const { registerNewsroom } = require('./matchday/admin');
const { defaultRoundupCover, registerPublicRoundups, roundupCoverForDate } = require('./matchday/roundup-routes');

const app = express();
const PORT = Number(process.env.PORT) || 5500;
const isProduction = process.env.NODE_ENV === 'production';
const rateBuckets = new Map();

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  next();
});
app.use(express.json({ limit: '256kb' }));
app.get('/styles.css', (req, res) => res.sendFile(path.join(__dirname, 'styles.css')));
app.get('/script.js', (req, res) => res.sendFile(path.join(__dirname, 'script.js')));
app.use('/public', express.static(path.join(__dirname, 'public'), { maxAge: isProduction ? '1h' : 0, dotfiles: 'deny' }));

const ARTICLE_FIELDS = `a.id, a.title, a.subtitle, a.content, a.excerpt, a.image_url AS "imageUrl", a.image_alt AS "imageAlt", a.author, a.author_id AS "authorId", a.timestamp, a.category, a.tags, a.slug, a.status, a.created_at AS "createdAt", a.updated_at AS "updatedAt", a.published_at AS "publishedAt",
  to_jsonb(a)->>'source_kind' AS "sourceKind", to_jsonb(a)->>'fixture_id' AS "fixtureId",
  to_jsonb(a)->>'matchday_date' AS "matchdayDate",
  CASE WHEN jsonb_typeof(to_jsonb(a)->'cover_details') = 'object'
    THEN (to_jsonb(a)->'cover_details') - ARRAY['brief', 'key'] END AS "coverDetails",
  (SELECT count(*)::int FROM public.article_likes l WHERE l.article_id = a.id) AS "likeCount",
  (SELECT count(*)::int FROM public.comments c WHERE c.article_id = a.id AND c.status = 'visible') AS "commentCount"`;
const PUBLISHED = "a.status = 'published'";

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function renderArticleContent(content = '') {
  const sourceSection = String(content).match(/\n\nSources(?: for review)?:\n([\s\S]*)$/);
  const story = sourceSection ? String(content).slice(0, sourceSection.index) : String(content);
  const sources = new Map();
  for (const line of sourceSection?.[1].split('\n') || []) {
    const match = line.match(/^\[(\d+)\]\s*(.*?)\s+—\s+(https:\/\/\S+)$/);
    if (match) sources.set(match[1], { title: match[2], url: match[3] });
  }
  const paragraphs = escapeHtml(story).split(/\n\s*\n/).map((paragraph) => paragraph
    .replace(/\[(\d+)\]/g, (marker, number) => sources.has(number) ? `<a href="#source-${number}" aria-label="Source ${number}">${marker}</a>` : marker)
    .replace(/\n/g, '<br>')).map((paragraph) => `<p>${paragraph}</p>`).join('');
  const sourceList = [...sources.entries()].map(([number, source]) => `<li id="source-${number}"><a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">[${number}] ${escapeHtml(source.title)}</a></li>`).join('');
  return paragraphs + (sourceList ? `<aside class="article-sources"><h2>Sources</h2><ol>${sourceList}</ol></aside>` : '');
}
function slugify(value) {
  return value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100) || 'football-story';
}
function publicUser(user) {
  return { username: user.username, displayName: user.displayName || user.username, bio: user.bio || '', favouriteClub: user.favouriteClub || '', avatarUrl: user.avatarUrl || '', role: user.role };
}
function sameOrigin(req, res, next) {
  const origin = req.get('origin');
  if (origin && origin !== `${req.protocol}://${req.get('host')}`) return res.status(403).json({ error: 'Request origin could not be verified.' });
  next();
}
function rateLimit(bucketName, limit, durationMs) {
  return (req, res, next) => {
    const key = `${bucketName}:${req.ip}`;
    const now = Date.now();
    const record = rateBuckets.get(key) || { count: 0, until: now + durationMs };
    if (now >= record.until) { record.count = 0; record.until = now + durationMs; }
    record.count += 1;
    rateBuckets.set(key, record);
    if (rateBuckets.size > 5000) for (const [bucket, value] of rateBuckets) if (now >= value.until) rateBuckets.delete(bucket);
    if (record.count > limit) return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    next();
  };
}
const authRateLimit = rateLimit('auth', 30, 15 * 60 * 1000);
const communityRateLimit = rateLimit('community', 40, 10 * 60 * 1000);
const auth = asyncRoute(adminAuth.authorize);
function requireDb(req, res, next) {
  if (!db.isConnected()) return res.status(503).json({ error: 'The story desk is unavailable. Check the Supabase connection and try again.' });
  next();
}
function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}
async function articleByIdOrSlug(value, extra = '') {
  const result = await db.query(`SELECT ${ARTICLE_FIELDS} FROM public.articles a WHERE (a.id = $1 OR a.slug = $1) ${extra} LIMIT 1`, [value]);
  return result.rows[0] || null;
}
function articleUrl(article) { return `/article/${encodeURIComponent(article.slug || article.id)}`; }

app.get('/api/health', (req, res) => res.json({ status: 'ok', database: db.isConnected() ? 'connected' : 'disconnected' }));
registerMatchday(app, { db, asyncRoute });
registerPublicRoundups(app, { db, asyncRoute });
const newsroomAccess = { db, asyncRoute, auth, sameOrigin, communityRateLimit, requireDb, requireAdmin: adminAuth.requireAdmin };
registerMatchdayCommunity(app, newsroomAccess);
registerNewsroom(app, newsroomAccess);

const authEntry = [sameOrigin, authRateLimit, adminAuth.requireAuthConfig, requireDb];
const accountEmailLimit = rateLimit('account-email', 6, 15 * 60 * 1000);
app.post('/api/register', ...authEntry, accountEmailLimit, asyncRoute(adminAuth.register));
app.post('/api/account/confirm', ...authEntry, asyncRoute(adminAuth.confirmRegistration));
app.post('/api/account/resend', ...authEntry, accountEmailLimit, asyncRoute(adminAuth.resendConfirmation));
app.post('/api/login', ...authEntry, asyncRoute(adminAuth.login));
app.post(['/api/account/recover', '/api/admin/recover'], ...authEntry, accountEmailLimit, asyncRoute(adminAuth.recover));
app.post('/api/admin/verify', ...authEntry, asyncRoute(adminAuth.verifyEmail));
app.post('/api/admin/password', ...authEntry, asyncRoute(adminAuth.setPassword));
app.post('/api/logout', sameOrigin, adminAuth.requireAuthConfig, asyncRoute(adminAuth.logout));
app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.account) }));
app.put('/api/me', auth, sameOrigin, requireDb, asyncRoute(async (req, res) => {
  const displayName = req.body.displayName === undefined ? undefined : String(req.body.displayName).trim();
  if (displayName !== undefined && (displayName.length < 2 || displayName.length > 60)) return res.status(400).json({ error: 'Display name must be between 2 and 60 characters.' });
  const bio = req.body.bio === undefined ? undefined : String(req.body.bio).trim().slice(0, 500);
  const club = req.body.favouriteClub === undefined ? undefined : String(req.body.favouriteClub).trim().slice(0, 60);
  const avatar = req.body.avatarUrl === undefined ? undefined : String(req.body.avatarUrl).trim();
  if (avatar && !validator.isURL(avatar, { protocols: ['https'], require_protocol: true })) return res.status(400).json({ error: 'Profile image must use a valid HTTPS URL.' });
  const result = await db.query(`UPDATE public.profiles SET display_name = coalesce($2, display_name), bio = coalesce($3, bio), favourite_club = coalesce($4, favourite_club), avatar_url = coalesce($5, avatar_url) WHERE id = $1 RETURNING id, username, display_name AS "displayName", bio, favourite_club AS "favouriteClub", avatar_url AS "avatarUrl", role`, [req.authUserId, displayName ?? null, bio ?? null, club ?? null, avatar ?? null]);
  if (!result.rows[0]) return res.status(401).json({ error: 'Account not found.' });
  res.json({ user: publicUser(result.rows[0]) });
}));
app.get('/api/my/articles', auth, requireDb, asyncRoute(async (req, res) => {
  const result = await db.query(`SELECT id, title, subtitle, excerpt, content, image_url AS "imageUrl", image_alt AS "imageAlt", status, slug, updated_at AS "updatedAt", category,
    to_jsonb(a)->>'source_kind' AS "sourceKind", to_jsonb(a)->>'matchday_stage' AS "matchdayStage"
    FROM public.articles a WHERE author_id = $1 ORDER BY updated_at DESC LIMIT 50`, [req.authUserId]);
  res.json({ items: result.rows });
}));
app.get('/api/admin/story-submissions', auth, adminAuth.requireAdmin, requireDb, asyncRoute(async (req, res) => {
  const result = await db.query(`
    SELECT a.id, title, subtitle, category, content, author,
      CASE WHEN image_url LIKE '/media/story-covers/%' THEN '/api/admin/newsroom/story-covers/' || c.id::text ELSE image_url END AS "imageUrl",
      image_alt AS "imageAlt",
      to_jsonb(a)->>'source_kind' AS "sourceKind", to_jsonb(a)->>'editorial_kind' AS "editorialKind",
      to_jsonb(a)->>'fixture_id' AS "fixtureId", to_jsonb(a)->>'matchday_stage' AS "matchdayStage", to_jsonb(a)->'evidence' AS evidence,
      extract(epoch FROM updated_at)::text AS revision
    FROM public.articles a LEFT JOIN public.newsroom_story_covers c ON c.article_id=a.id
    WHERE status = 'pending_review' ORDER BY updated_at, a.id LIMIT 50
  `);
  res.json({ items: result.rows });
}));
app.post('/api/admin/story-submissions/:id/decision', auth, adminAuth.requireAdmin, sameOrigin, communityRateLimit, requireDb, asyncRoute(async (req, res) => {
  const { decision, revision, title: submittedTitle, content: submittedContent } = req.body ?? {};
  if (!['publish', 'return', 'edit', 'reopen'].includes(decision) || typeof revision !== 'string' || !/^\d{1,15}\.\d{6}$/.test(revision)) {
    return res.status(400).json({ error: 'Open the submission again before making a decision.' });
  }
  const title = typeof submittedTitle === 'string' ? submittedTitle.trim() : null;
  const content = typeof submittedContent === 'string' ? submittedContent.trim() : null;
  if (decision === 'edit' && (!title || title.length < 8 || title.length > 140 || !content || content.length < 50 || content.length > 100000)) {
    return res.status(400).json({ error: 'Use a headline of 8–140 characters and a story of 50–100,000 characters.' });
  }
  const status = { publish: 'published', return: 'draft', edit: 'pending_review', reopen: 'pending_review' }[decision];
  const expectedStatus = decision === 'reopen' ? 'published' : 'pending_review';
  const update = `status = $2, updated_at = statement_timestamp(),
      title = coalesce($4, title), content = coalesce($5, content),
      excerpt = CASE WHEN $5::text IS NULL OR $5::text = content THEN excerpt ELSE left($5,220) END,
      published_at = CASE WHEN $2 = 'published' THEN statement_timestamp() ELSE NULL END
    WHERE id = $1 AND status = $6 AND extract(epoch FROM updated_at)::text = $3
      AND ($6 <> 'published' OR to_jsonb(articles)->>'source_kind' = 'ai' OR to_jsonb(articles)->>'matchday_stage' IS NOT NULL)
    RETURNING id, slug, status`;
  const params = [req.params.id, status, revision, title, content, expectedStatus];
  let result;
  try {
    result = await db.query(`UPDATE public.articles SET reviewed_by = $7, ${update}`, [...params, req.authUserId]);
  } catch (error) {
    if (decision === 'reopen' || error.code !== '42703' || error.column && error.column !== 'reviewed_by') throw error;
    result = await db.query(`UPDATE public.articles SET ${update}`, params);
  }
  if (!result.rowCount) return res.status(409).json({ error: 'This submission has changed. Reopen it from the review queue.' });
  res.json({ article: result.rows[0] });
}));
app.get('/api/my/saved', auth, requireDb, asyncRoute(async (req, res) => {
  const result = await db.query(`SELECT a.id, a.title, a.excerpt, a.image_url AS "imageUrl", a.author, a.category, a.slug, a.published_at AS "publishedAt" FROM public.bookmarks b JOIN public.articles a ON a.id = b.article_id WHERE b.user_id = $1 AND a.status = 'published' ORDER BY b.created_at DESC LIMIT 50`, [req.authUserId]);
  res.json({ items: result.rows });
}));

app.get('/api/transfers', requireDb, asyncRoute(async (req, res) => {
  const items = await db.query(`SELECT id,title,slug,excerpt,image_url AS "imageUrl",image_alt AS "imageAlt",
    published_at AS "publishedAt" FROM public.articles a WHERE ${PUBLISHED} AND to_jsonb(a)->>'editorial_kind'='transfer_story'
    ORDER BY published_at DESC NULLS LAST, id DESC LIMIT 12`);
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ items: items.rows, lastUpdated: items.rows[0]?.publishedAt || null, source: 'Goalpost Gazette' });
}));

const storyCoverPath = /^\/media\/story-covers\/[a-f0-9-]{36}$/;
app.get('/media/story-covers/:id', requireDb, asyncRoute(async (req, res) => {
  if (!storyCoverPath.test(req.path) || !validator.isUUID(req.params.id)) return res.sendStatus(404);
  const result = await db.query(`SELECT c.image,c.mime FROM public.newsroom_story_covers c JOIN public.articles a ON a.id=c.article_id
    WHERE c.id=$1 AND c.state='completed' AND a.image_url=$2 AND ${PUBLISHED}`, [req.params.id, req.path]);
  const cover = result.rows[0];
  if (!cover?.image) return res.sendStatus(404);
  return res.set('Cache-Control', 'public, max-age=300').type(cover.mime).send(cover.image);
}));
app.get('/api/admin/newsroom/story-covers/:id', auth, adminAuth.requireAdmin, requireDb, asyncRoute(async (req, res) => {
  if (!validator.isUUID(req.params.id)) return res.sendStatus(404);
  const result = await db.query("SELECT image,mime FROM public.newsroom_story_covers WHERE id=$1 AND state='completed'", [req.params.id]);
  const cover = result.rows[0];
  if (!cover?.image) return res.sendStatus(404);
  return res.set('Cache-Control', 'private, no-store').type(cover.mime).send(cover.image);
}));

app.get('/api/articles', requireDb, asyncRoute(async (req, res) => {
  const page = Math.min(Math.max(Number.parseInt(req.query.page, 10) || 1, 1), 10000);
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 12, 1), 30);
  const params = [];
  const where = [PUBLISHED];
  if (req.query.section === 'daily') where.push(`to_jsonb(a)->>'editorial_kind' = 'daily_story'`);
  if (req.query.section === 'tactical') where.push(`(to_jsonb(a)->>'editorial_kind' IN ('analysis','preview') OR a.category = 'Analysis')`);
  if (req.query.category) { params.push(String(req.query.category).slice(0, 48)); where.push(`a.category = $${params.length}`); }
  if (req.query.q) { params.push(String(req.query.q).slice(0, 100)); where.push(`to_tsvector('simple', coalesce(a.title,'') || ' ' || coalesce(a.excerpt,'') || ' ' || coalesce(a.content,'')) @@ websearch_to_tsquery('simple', $${params.length})`); }
  const whereSql = where.join(' AND ');
  const order = req.query.sort === 'popular' ? `"likeCount" DESC, "commentCount" DESC, a.published_at DESC NULLS LAST` : 'a.published_at DESC NULLS LAST, a.created_at DESC';
  const totalResult = await db.query(`SELECT count(*)::int AS total FROM public.articles a WHERE ${whereSql}`, params);
  params.push(limit, (page - 1) * limit);
  const result = await db.query(`SELECT ${ARTICLE_FIELDS} FROM public.articles a WHERE ${whereSql} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  const total = totalResult.rows[0].total;
  res.json({ items: result.rows, page, limit, total, hasMore: page * limit < total });
}));
app.get('/api/articles/:id', requireDb, asyncRoute(async (req, res) => {
  const article = await articleByIdOrSlug(req.params.id, `AND ${PUBLISHED}`);
  if (!article) return res.status(404).json({ error: 'This story could not be found.' });
  const comments = await db.query(`SELECT id, author, body, created_at AS "createdAt", parent_id AS "parentId" FROM public.comments WHERE article_id = $1 AND status = 'visible' ORDER BY created_at ASC LIMIT 200`, [article.id]);
  res.json({ ...article, comments: comments.rows });
}));
app.post('/api/articles', auth, sameOrigin, communityRateLimit, requireDb, asyncRoute(async (req, res) => {
  const isEditor = req.account.role === 'admin';
  if (!isEditor && req.body.status !== undefined && !['draft', 'pending_review'].includes(req.body.status)) {
    return res.status(403).json({ error: 'Submit your story for review so the editor can publish it.' });
  }
  const title = String(req.body.title || '').trim();
  const content = String(req.body.content || '').trim();
  if (title.length < 8 || title.length > 140) return res.status(400).json({ error: 'Headlines must be between 8 and 140 characters.' });
  if (content.length < 50 || content.length > 100000) return res.status(400).json({ error: 'Stories must contain at least 50 characters and stay under 100,000.' });
  const imageUrl = String(req.body.imageUrl || '').trim();
  if (imageUrl && (!validator.isURL(imageUrl, { protocols: ['https'], require_protocol: true }) || imageUrl.length > 1000)) return res.status(400).json({ error: 'Use a valid HTTPS cover image URL.' });
  const userResult = await db.query(`SELECT username, display_name AS "displayName" FROM public.profiles WHERE id = $1`, [req.authUserId]);
  if (!userResult.rows[0]) return res.status(401).json({ error: 'Sign in to continue.' });
  const user = userResult.rows[0];
  const id = crypto.randomUUID();
  const slug = `${slugify(title)}-${id.slice(0, 8)}`;
  let status = 'draft';
  if (isEditor && req.body.status === 'published') status = 'published';
  if (!isEditor && req.body.status === 'pending_review') status = 'pending_review';
  const now = new Date();
  const result = await db.query(`INSERT INTO public.articles (id,title,subtitle,content,excerpt,image_url,image_alt,author,author_id,timestamp,category,tags,slug,status,created_at,updated_at,published_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15,$16)
    RETURNING id,title,subtitle,content,excerpt,image_url AS "imageUrl",image_alt AS "imageAlt",author,author_id AS "authorId",timestamp,category,tags,slug,status,created_at AS "createdAt",updated_at AS "updatedAt",published_at AS "publishedAt"`,
  [id, title, String(req.body.subtitle || '').slice(0, 240), content, String(req.body.excerpt || content.slice(0, 220)).slice(0, 300), imageUrl, String(req.body.imageAlt || '').slice(0, 200), user.displayName || user.username, req.authUserId, now.toISOString(), String(req.body.category || 'Football').slice(0, 48), Array.isArray(req.body.tags) ? req.body.tags.slice(0, 8).map((tag) => String(tag).slice(0, 32)) : [], slug, status, now, status === 'published' ? now : null]);
  res.status(201).json({ article: result.rows[0] });
}));
app.put('/api/articles/:id', auth, sameOrigin, communityRateLimit, requireDb, asyncRoute(async (req, res) => {
  const isEditor = req.account.role === 'admin';
  const supportedStatuses = isEditor ? ['draft', 'pending_review', 'published', 'archived'] : ['draft', 'pending_review'];
  if (!isEditor && req.body.status !== undefined && !supportedStatuses.includes(req.body.status)) {
    return res.status(403).json({ error: 'Submit your story for review so the editor can publish it.' });
  }
  const title = req.body.title === undefined ? null : String(req.body.title).trim();
  const content = req.body.content === undefined ? null : String(req.body.content).trim();
  if (title !== null && (title.length < 8 || title.length > 140)) return res.status(400).json({ error: 'Headlines must be between 8 and 140 characters.' });
  if (content !== null && (content.length < 50 || content.length > 100000)) return res.status(400).json({ error: 'Stories must contain at least 50 characters and stay under 100,000.' });
  const imageUrl = req.body.imageUrl === undefined ? null : String(req.body.imageUrl).trim();
  if (imageUrl && (!validator.isURL(imageUrl, { protocols: ['https'], require_protocol: true }) || imageUrl.length > 1000)) return res.status(400).json({ error: 'Use a valid HTTPS cover image URL.' });
  const status = supportedStatuses.includes(req.body.status) ? req.body.status : null;
  const result = await db.query(`
    UPDATE public.articles SET title = coalesce($3,title), subtitle = coalesce($4,subtitle),
      content = coalesce($5,content), excerpt = coalesce($6,left($5,220),excerpt), image_url = coalesce($7,image_url),
      image_alt = coalesce($8,image_alt), category = coalesce($9,category), status = coalesce($10,status),
      slug = CASE WHEN $3 IS NULL OR $3 = title OR to_jsonb(articles)->>'source_kind' = 'ai'
        OR to_jsonb(articles)->>'matchday_stage' IS NOT NULL THEN slug ELSE $11 END, updated_at = statement_timestamp(),
      published_at = CASE WHEN $10 = 'published' AND status <> 'published' THEN statement_timestamp() ELSE published_at END
    WHERE id = $1 AND author_id = $2 AND ($12::boolean OR status = 'draft')
      AND ($10::text IS DISTINCT FROM 'published' OR status = 'published' OR
        (to_jsonb(articles)->>'source_kind' IS DISTINCT FROM 'ai' AND to_jsonb(articles)->>'matchday_stage' IS NULL))
      RETURNING *`,
    [req.params.id, req.authUserId, title, req.body.subtitle === undefined ? null : String(req.body.subtitle).slice(0,240), content, req.body.excerpt === undefined ? null : String(req.body.excerpt).slice(0,300), imageUrl, req.body.imageAlt === undefined ? null : String(req.body.imageAlt).slice(0,200), req.body.category === undefined ? null : String(req.body.category).slice(0,48), status, title ? `${slugify(title)}-${crypto.randomUUID().slice(0,8)}` : null, isEditor]);
  if (!result.rowCount) return res.status(404).json({ error: 'No editable draft was found.' });
  res.json({ article: result.rows[0] });
}));
app.delete('/api/articles/:id', auth, adminAuth.requireAdmin, sameOrigin, communityRateLimit, requireDb, asyncRoute(async (req, res) => {
  const result = await db.query('DELETE FROM public.articles WHERE id = $1 AND author_id = $2', [req.params.id, req.authUserId]);
  if (!result.rowCount) return res.status(404).json({ error: 'Story not found.' });
  res.status(204).end();
}));

app.post('/api/articles/:id/like', auth, sameOrigin, communityRateLimit, requireDb, asyncRoute(async (req, res) => {
  const article = await articleByIdOrSlug(req.params.id, `AND ${PUBLISHED}`);
  if (!article) return res.status(404).json({ error: 'Story not found.' });
  const existing = await db.query('DELETE FROM public.article_likes WHERE article_id = $1 AND user_id = $2 RETURNING article_id', [article.id, req.authUserId]);
  const liked = !existing.rowCount;
  if (liked) await db.query('INSERT INTO public.article_likes (article_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [article.id, req.authUserId]);
  const count = await db.query('SELECT count(*)::int AS count FROM public.article_likes WHERE article_id = $1', [article.id]);
  res.json({ liked, count: count.rows[0].count });
}));
app.post('/api/articles/:id/bookmark', auth, sameOrigin, communityRateLimit, requireDb, asyncRoute(async (req, res) => {
  const article = await articleByIdOrSlug(req.params.id, `AND ${PUBLISHED}`);
  if (!article) return res.status(404).json({ error: 'Story not found.' });
  const existing = await db.query('DELETE FROM public.bookmarks WHERE article_id = $1 AND user_id = $2 RETURNING article_id', [article.id, req.authUserId]);
  const saved = !existing.rowCount;
  if (saved) await db.query('INSERT INTO public.bookmarks (article_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [article.id, req.authUserId]);
  res.json({ saved });
}));
app.post('/api/articles/:id/comments', auth, sameOrigin, communityRateLimit, requireDb, asyncRoute(async (req, res) => {
  const body = String(req.body.body || '').trim();
  if (body.length < 2 || body.length > 2000) return res.status(400).json({ error: 'Comments must be between 2 and 2,000 characters.' });
  const [article, user] = await Promise.all([
    articleByIdOrSlug(req.params.id, `AND ${PUBLISHED}`),
    db.query('SELECT username,display_name AS "displayName" FROM public.profiles WHERE id = $1', [req.authUserId]),
  ]);
  if (!article || !user.rowCount) return res.status(404).json({ error: 'Story not found.' });
  const result = await db.query(`INSERT INTO public.comments (id,article_id,author_id,author,body) VALUES ($1,$2,$3,$4,$5) RETURNING id,author,body,created_at AS "createdAt"`, [crypto.randomUUID(), article.id, req.authUserId, user.rows[0].displayName || user.rows[0].username, body]);
  res.status(201).json({ comment: result.rows[0] });
}));

app.get('/api/writers/:username', requireDb, asyncRoute(async (req, res) => {
  const result = await db.query(`SELECT id,username,display_name AS "displayName",bio,favourite_club AS "favouriteClub",avatar_url AS "avatarUrl",role,created_at AS "createdAt" FROM public.profiles WHERE lower(username) = lower($1)`, [req.params.username]);
  const user = result.rows[0];
  if (!user) return res.status(404).json({ error: 'Writer not found.' });
  const [articles, followers] = await Promise.all([
    db.query(`SELECT ${ARTICLE_FIELDS} FROM public.articles a WHERE a.author_id = $1 AND ${PUBLISHED} ORDER BY a.published_at DESC NULLS LAST LIMIT 12`, [user.id]),
    db.query('SELECT count(*)::int AS count FROM public.follows WHERE following_id = $1', [user.id]),
  ]);
  res.json({ user: { ...publicUser(user), followerCount: followers.rows[0].count }, articles: articles.rows });
}));
app.post('/api/writers/:username/follow', auth, sameOrigin, communityRateLimit, requireDb, asyncRoute(async (req, res) => {
  const target = await db.query('SELECT id FROM public.profiles WHERE lower(username) = lower($1)', [req.params.username]);
  if (!target.rowCount || target.rows[0].id === req.authUserId) return res.status(400).json({ error: 'That writer cannot be followed.' });
  const existing = await db.query('DELETE FROM public.follows WHERE follower_id = $1 AND following_id = $2 RETURNING follower_id', [req.authUserId, target.rows[0].id]);
  const following = !existing.rowCount;
  if (following) await db.query('INSERT INTO public.follows (follower_id,following_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.authUserId, target.rows[0].id]);
  res.json({ following });
}));

app.get('/post/:id', (req, res) => res.redirect(308, `/article/${encodeURIComponent(req.params.id)}`));
app.get('/article/:id', asyncRoute(async (req, res) => {
  if (!db.isConnected()) return res.sendFile(path.join(__dirname, 'index.html'));
  const article = await articleByIdOrSlug(req.params.id, `AND ${PUBLISHED}`);
  if (!article) return res.status(404).sendFile(path.join(__dirname, '404.html'));
  const title = escapeHtml(article.title);
  const sourceLabel = { ai: 'AI-assisted editorial', staff: 'Staff editorial', community: 'Community story' }[article.sourceKind] || '';
  const description = escapeHtml(article.excerpt || article.content.slice(0, 180));
  const cover = article.matchdayDate ? await roundupCoverForDate(db, article.matchdayDate) : null;
  const imageUrl = cover?.url || article.imageUrl;
  const image = imageUrl === defaultRoundupCover.url || storyCoverPath.test(imageUrl || '') || validator.isURL(imageUrl || '', { protocols: ['https'], require_protocol: true }) ? escapeHtml(imageUrl) : '';
  const imageAlt = escapeHtml(cover?.alt || article.imageAlt || article.title);
  const storyCredit = article.coverDetails;
  const coverCredit = cover?.sourceUrl && cover?.licenseUrl
    ? `<p class="article-byline">Archive photo · <a href="${escapeHtml(cover.sourceUrl)}">${escapeHtml(cover.attribution)}</a> · <a href="${escapeHtml(cover.licenseUrl)}">${escapeHtml(cover.license)}</a></p>`
    : cover ? `<p class="article-byline">${cover.aiGenerated ? 'AI-generated illustration · ' : ''}${escapeHtml(cover.attribution)}</p>`
    : storyCredit?.kind === 'higgsfield' ? '<p class="article-byline">AI-generated illustration · Higgsfield</p>'
    : storyCredit?.kind === 'archive' && validator.isURL(storyCredit.sourceUrl, { protocols: ['https'], require_protocol: true })
      && validator.isURL(storyCredit.licenseUrl, { protocols: ['https'], require_protocol: true })
      ? `<p class="article-byline">Archive photo · <a href="${escapeHtml(storyCredit.sourceUrl)}">${escapeHtml(storyCredit.credit)}</a> · <a href="${escapeHtml(storyCredit.licenseUrl)}">${escapeHtml(storyCredit.license)}</a></p>` : '';
  const body = renderArticleContent(article.content);
  const readMinutes = Math.max(1, Math.ceil(String(article.content || '').trim().split(/\s+/).filter(Boolean).length / 220));
  const canonical = `${req.protocol}://${req.get('host')}${articleUrl(article)}`;
  const socialImage = image ? new URL(imageUrl, canonical).href : '';
  const structured = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Article', headline: article.title, description: article.excerpt || article.content.slice(0,180), datePublished: article.publishedAt || article.createdAt, dateModified: article.updatedAt || article.createdAt, author: { '@type': 'Person', name: article.author }, image: socialImage || undefined, mainEntityOfPage: canonical }).replace(/</g, '\\u003c');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="${description}"><link rel="canonical" href="${escapeHtml(canonical)}"><meta property="og:type" content="article"><meta property="og:title" content="${title} — Goalpost Gazette"><meta property="og:description" content="${description}">${socialImage ? `<meta property="og:image" content="${escapeHtml(socialImage)}">` : ''}<title>${title} — Goalpost Gazette</title><script type="application/ld+json">${structured}</script><link rel="stylesheet" href="/styles.css"><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700;800&family=DM+Sans:wght@400;500;600;700&family=Source+Serif+4:opsz,wght@8..60,400;8..60,500;8..60,600&display=swap" rel="stylesheet"><script src="/script.js" defer></script></head><body><header class="site-header" id="site-header"><div class="header-inner"><a class="wordmark" href="/" aria-label="Goalpost Gazette home"><span class="wordmark-mark">G<span>G</span></span><span class="wordmark-name">GOALPOST<br>GAZETTE</span></a><div class="header-actions"><a class="button button-outline" href="/#latest">Explore stories</a><button class="icon-button theme-toggle" id="theme-toggle" aria-label="Switch to light theme" title="Switch theme"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path></svg></button><button class="button button-lime header-write" data-action="write">Write a story <span class="ui-icon ui-arrow ui-arrow-ne" aria-hidden="true"></span></button><button class="button button-outline" id="account-button" data-action="account">Sign in</button><button class="menu-toggle" id="menu-toggle" aria-label="Open menu" aria-expanded="false"><span></span><span></span></button></div></div><nav class="mobile-nav" id="mobile-nav" aria-label="Mobile navigation" hidden><a href="/">Back to the front page</a><a href="/#latest">Latest stories</a><a href="/matchday">Matchday</a><a href="/daily-stories">Daily Stories</a><a href="/#transfers">Transfer Wire</a><button data-action="write">Start writing <span class="ui-icon ui-arrow ui-arrow-ne" aria-hidden="true"></span></button><button data-action="account">Sign in / account</button></nav></header><main id="article-main" class="article-page"><a class="back-link" href="/"><span class="ui-icon ui-arrow ui-arrow-left" aria-hidden="true"></span> Back to stories</a><p class="eyebrow">${escapeHtml(article.category || 'Football')}${sourceLabel ? ' · ' + sourceLabel : ''}</p><h1>${title}</h1>${article.subtitle ? `<p class="article-subtitle">${escapeHtml(article.subtitle)}</p>` : ''}<p class="article-byline"><span>By ${escapeHtml(article.author)} · ${escapeHtml(article.timestamp || '')}</span><span class="article-reading-time">${readMinutes} min read</span></p>${image ? `<img class="article-cover" src="${image}" alt="${imageAlt}">${coverCredit}` : ''}<article class="article-body">${body}</article>${article.fixtureId ? `<p><a class="text-link" href="/matchday/fixture/${encodeURIComponent(article.fixtureId)}">See match details</a></p>` : ''}</main><footer class="site-footer article-site-footer"><div class="shell footer-top"><a class="wordmark footer-wordmark" href="/"><span class="wordmark-mark">G<span>G</span></span><span class="wordmark-name">GOALPOST<br>GAZETTE</span></a><p>For the love of the game<br>and the stories around it.</p><div class="footer-links"><div><span>FIND YOUR READ</span><a href="/#latest">Latest stories</a><a href="/?category=Analysis#latest">Analysis</a><a href="/?category=Culture#latest">Culture</a></div><div><span>BE PART OF IT</span><button data-action="write">Write with us</button><a href="/#writers">Our community</a><a href="/community-guidelines">Guidelines</a></div><div><span>THE GAZETTE</span><a href="/privacy">Privacy</a><a href="/terms">Terms</a></div></div></div><div class="shell footer-bottom"><span>© 2026 GOALPOST GAZETTE</span><span>INDEPENDENT BY NATURE. FOOTBALL BY HEART.</span><a href="#article-main">BACK TO TOP <span class="ui-icon ui-arrow ui-arrow-up" aria-hidden="true"></span></a></div></footer><div id="overlay-root"></div></body></html>`;
  res.type('html').send(html);
}));
app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nAllow: /\nDisallow: /dashboard\nDisallow: /newsroom\nDisallow: /write\nDisallow: /account\nSitemap: /sitemap.xml\n'));
app.get('/sitemap.xml', asyncRoute(async (req, res) => {
  const origin = `${req.protocol}://${req.get('host')}`;
  const result = db.isConnected() ? await db.query(`SELECT id,slug,updated_at AS "updatedAt" FROM public.articles WHERE status = 'published' ORDER BY published_at DESC NULLS LAST LIMIT 1000`) : { rows: [] };
  let matchUrls = [];
  if (db.isConnected() && process.env.MATCHDAY_MODE !== 'demo') {
    try {
      const { rows } = await db.query(`SELECT id, 'fixture' AS kind FROM (
        SELECT f.id FROM public.matchday_fixtures f JOIN public.matchday_competitions c ON c.id=f.competition_id AND c.enabled
        WHERE ${publicMatch} ORDER BY f.kickoff_at DESC LIMIT 1000) f
        UNION ALL SELECT c.id, 'competition' FROM public.matchday_competitions c WHERE c.enabled AND c.provider='gazette'`);
      matchUrls = rows.map(({ id, kind }) => `/matchday/${kind}/${encodeURIComponent(id)}`);
    } catch (error) {
      if (error.code !== '42P01') throw error;
    }
  }
  const fixed = ['/', '/matchday', '/daily-stories', '/tactical-room', ...matchUrls].map((url) => `<url><loc>${escapeHtml(origin + url)}</loc></url>`);
  const stories = result.rows.map((article) => `<url><loc>${escapeHtml(origin)}${articleUrl(article)}</loc><lastmod>${new Date(article.updatedAt).toISOString()}</lastmod></url>`);
  const urls = [...fixed, ...stories].join('');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
}));
app.get('/privacy', (req, res) => res.sendFile(path.join(__dirname, 'privacy.html')));
app.get('/terms', (req, res) => res.sendFile(path.join(__dirname, 'terms.html')));
app.get('/community-guidelines', (req, res) => res.sendFile(path.join(__dirname, 'community-guidelines.html')));
registerMatchdayPages(app, { db, escapeHtml, asyncRoute });
app.get(['/admin/access', '/account/confirm'], (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
  res.sendFile(path.join(__dirname, 'index.html'));
});
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.use((err, req, res, next) => {
  console.error(err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

async function start() {
  if (!adminAuth.isConfigured()) console.warn('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY to enable email sign-in.');
  if (!db.isConfigured()) console.warn('SUPABASE_DB_URL is missing. Run supabase/schema.sql and configure the database connection in .env.');
  else {
    try { await db.connect(); console.log('Supabase Postgres connected.'); }
    catch (error) { console.error(`Supabase connection failed: ${error.message}`); }
  }
  if (isProduction) app.set('trust proxy', 1);
  app.listen(PORT, () => console.log(`Goalpost Gazette listening on port ${PORT}`));
}
if (require.main === module) start();
module.exports = { app, start };

'use strict';

require('dotenv').config();
const { MongoClient } = require('mongodb');
const crypto = require('crypto');
const db = require('../db');

function idOf(value) { return value == null ? null : String(value); }
function slugify(value) { return String(value || 'football-story').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 90) || 'football-story'; }
function safeDate(value, fallback = new Date()) {
  const date = value ? new Date(value) : fallback;
  return Number.isNaN(date.getTime()) ? fallback : date;
}

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI temporarily to the source MongoDB database.');
  if (!process.env.SUPABASE_DB_URL) throw new Error('Set SUPABASE_DB_URL to the destination Supabase PostgreSQL connection string.');
  const mongo = new MongoClient(process.env.MONGODB_URI);
  const profileIds = new Set();
  let users = 0; let articles = 0; let likes = 0; let bookmarks = 0; let comments = 0; let follows = 0;

  try {
    await Promise.all([mongo.connect(), db.connect()]);
    const source = mongo.db();

    for await (const user of source.collection('users').find({})) {
      const id = idOf(user._id);
      const username = String(user.username || '').trim().toLowerCase();
      const passwordHash = String(user.password || '');
      if (!/^[a-z0-9_]{3,30}$/.test(username) || !passwordHash) {
        console.warn(`Skipping user ${id}: missing/invalid username or password hash.`);
        continue;
      }
      const role = ['member', 'moderator', 'admin', 'reader'].includes(user.role) ? user.role : 'member';
      const result = await db.query(`INSERT INTO public.profiles (id,username,password_hash,role,display_name,bio,favourite_club,avatar_url,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING id`, [
        id, username, passwordHash, role, String(user.displayName || username).slice(0,60), String(user.bio || '').slice(0,500), String(user.favouriteClub || '').slice(0,60), String(user.avatarUrl || ''), safeDate(user.createdAt),
      ]);
      if (result.rowCount) users += 1;
      const present = result.rowCount ? true : (await db.query('SELECT 1 FROM public.profiles WHERE id = $1', [id])).rowCount > 0;
      if (present) profileIds.add(id);
    }

    for await (const post of source.collection('posts').find({})) {
      const id = idOf(post._id);
      const title = String(post.title || 'Untitled football story').slice(0,140);
      const createdAt = safeDate(post.createdAt || post.publishedAt);
      const status = ['draft','published','archived','removed'].includes(post.status) ? post.status : 'published';
      const slug = `${slugify(post.slug || title)}-${id.slice(-8)}`;
      const rawAuthorId = idOf(post.authorId);
      const authorId = rawAuthorId && profileIds.has(rawAuthorId) ? rawAuthorId : null;
      const articleResult = await db.query(`INSERT INTO public.articles (id,title,subtitle,content,excerpt,image_url,image_alt,author,author_id,timestamp,category,tags,slug,status,created_at,updated_at,published_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) ON CONFLICT DO NOTHING RETURNING id`, [
        id, title, String(post.subtitle || '').slice(0,240), String(post.content || ''), String(post.excerpt || String(post.content || '').slice(0,220)).slice(0,300), String(post.imageUrl || ''), String(post.imageAlt || '').slice(0,200), String(post.author || 'Unknown author').slice(0,80), authorId, String(post.timestamp || createdAt.toISOString()).slice(0,80), String(post.category || 'Football').slice(0,48), Array.isArray(post.tags) ? post.tags.slice(0,8).map((tag) => String(tag).slice(0,32)) : [], slug, status, createdAt, safeDate(post.updatedAt, createdAt), status === 'published' ? safeDate(post.publishedAt, createdAt) : null,
      ]);
      const articlePresent = articleResult.rowCount ? true : (await db.query('SELECT 1 FROM public.articles WHERE id = $1', [id])).rowCount > 0;
      if (!articlePresent) {
        console.warn(`Skipping related data for article ${id}: a destination row with that slug already exists.`);
        continue;
      }
      articles += articleResult.rowCount;

      for (const userId of Array.isArray(post.likes) ? post.likes.map(idOf) : []) {
        if (!profileIds.has(userId)) continue;
        const result = await db.query('INSERT INTO public.article_likes (article_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING article_id', [id,userId]);
        likes += result.rowCount;
      }
      for (const userId of Array.isArray(post.bookmarks) ? post.bookmarks.map(idOf) : []) {
        if (!profileIds.has(userId)) continue;
        const result = await db.query('INSERT INTO public.bookmarks (article_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING article_id', [id,userId]);
        bookmarks += result.rowCount;
      }
      for (const comment of Array.isArray(post.comments) ? post.comments : []) {
        const body = String(comment.body || '').slice(0,2000);
        if (body.trim().length < 2) continue;
        const authorId = profileIds.has(idOf(comment.authorId)) ? idOf(comment.authorId) : null;
        const commentId = idOf(comment._id) || crypto.randomUUID();
        const result = await db.query(`INSERT INTO public.comments (id,article_id,author_id,author,body,status,created_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`, [commentId,id,authorId,String(comment.author || 'Reader').slice(0,80),body,comment.status === 'hidden' ? 'hidden' : 'visible',safeDate(comment.createdAt,createdAt)]);
        comments += result.rowCount;
      }
    }

    for await (const user of source.collection('users').find({ following: { $exists: true, $ne: [] } })) {
      const followerId = idOf(user._id);
      if (!profileIds.has(followerId)) continue;
      for (const followedId of Array.isArray(user.following) ? user.following.map(idOf) : []) {
        if (!profileIds.has(followedId) || followedId === followerId) continue;
        const result = await db.query('INSERT INTO public.follows (follower_id,following_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING follower_id', [followerId,followedId]);
        follows += result.rowCount;
      }
    }

    console.log(JSON.stringify({ imported: { users, articles, likes, bookmarks, comments, follows }, note: 'Source MongoDB data was not modified. Re-running skips rows already present.' }, null, 2));
  } finally {
    await Promise.allSettled([mongo.close(), db.close()]);
  }
}

main().catch((error) => { console.error(`Migration failed: ${error.message}`); process.exitCode = 1; });

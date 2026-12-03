'use strict';

require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const { fileURLToPath } = require('node:url');
const db = require('../db');

const usage = 'Use list, reserve <cover> <credits>, submitted <cover> <Higgsfield job>, complete <cover> <image file> <alt>, or failed <cover>.';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const [operation = 'list', id, argument, ...rest] = process.argv.slice(2);

function imageType(image) {
  if (image.length < 12 || image.length > 3 * 1024 * 1024) throw new Error('Use a still image of up to 3 MiB.');
  if (image.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  throw new Error('Use a JPEG, PNG or WebP still.');
}

async function reserve(client, credits) {
  await client.query("select pg_advisory_xact_lock(hashtextextended('gazette-story-cover-budget',0))");
  const queue = await client.query(`select c.state from public.newsroom_story_covers c join public.articles a on a.id=c.article_id
    where c.id=$1 and a.status in ('pending_review','published') and coalesce(a.image_url,'')='' for update of c`, [id]);
  if (queue.rows[0]?.state !== 'pending') throw new Error('This cover is no longer pending or already has a reservation.');
  const cycle = await client.query(`select starts_on,ends_on,credit_limit from public.newsroom_media_cycles
    where timezone('UTC',now())::date >= starts_on and timezone('UTC',now())::date < ends_on for update`);
  const plan = cycle.rows[0];
  const totals = await client.query(`select
    coalesce((select sum(credits) from public.newsroom_subscription_charges
      where charged_on>=coalesce($1::date,timezone('UTC',now())::date-30)
        and charged_on<coalesce($2::date,timezone('UTC',now())::date+1)),0) +
    coalesce((select sum(case when status='approved' then estimated_credits else actual_credits end)
      from public.newsroom_media_requests where cycle=$1::date),0) as total`, [plan?.starts_on || null, plan?.ends_on || null]);
  if (Math.round(Number(totals.rows[0].total) * 100) + Math.round(credits * 100) > Number(plan?.credit_limit ?? 100) * 100) {
    throw new Error('The Gazette Higgsfield allowance has been reached.');
  }
  await client.query(`insert into public.newsroom_subscription_charges(id,charged_on,credits,description)
    values($1,timezone('UTC',now())::date,$2,'Higgsfield story cover reservation')`, ['story-cover:' + id, credits]);
  await client.query("update public.newsroom_story_covers set state='reserved' where id=$1", [id]);
  return { id, state: 'reserved', credits };
}

async function complete(client, image, mime, alt) {
  const queue = await client.query(`select c.article_id from public.newsroom_story_covers c join public.articles a on a.id=c.article_id
    where c.id=$1 and c.state='submitted' and a.status in ('pending_review','published')
      and coalesce(a.image_url,'')='' for update of a,c`, [id]);
  if (!queue.rowCount) throw new Error('The submitted cover or article has changed.');
  await client.query("update public.newsroom_story_covers set state='completed',image=$2,mime=$3 where id=$1", [id, image, mime]);
  await client.query(`update public.articles set image_url=$2,image_alt=$3,
    cover_details='{"kind":"higgsfield"}'::jsonb,updated_at=statement_timestamp() where id=$1`,
  [queue.rows[0].article_id, '/media/story-covers/' + id, alt]);
  await client.query("update public.newsroom_subscription_charges set description='Higgsfield story cover' where id=$1", ['story-cover:' + id]);
  return { id, state: 'completed' };
}

async function run() {
  if (operation === 'list') {
    const result = await db.query(`select c.id,c.state,c.job_id as "jobId",c.brief,a.title,a.editorial_kind as desk
      from public.newsroom_story_covers c join public.articles a on a.id=c.article_id
      where c.state in ('pending','reserved','submitted') and a.status in ('pending_review','published')
        and coalesce(a.image_url,'')='' order by c.requested_at limit 30`);
    return result.rows;
  }
  if (!uuid.test(id || '')) throw new Error(usage);
  if (operation === 'reserve') {
    if (!/^\d+(\.\d{1,2})?$/.test(argument || '') || Number(argument) <= 0 || Number(argument) > 100) throw new Error('Supply the exact positive Higgsfield quote.');
    return db.transaction((client) => reserve(client, Number(argument)));
  }
  if (operation === 'complete') {
    const alt = rest.join(' ').trim();
    if (!argument || !alt || alt.length > 200) throw new Error('Supply an image file and an accurate alt description of up to 200 characters.');
    const file = argument.startsWith('file:') ? fileURLToPath(argument) : argument;
    if (fs.statSync(file).size > 3 * 1024 * 1024) throw new Error('Use a still image of up to 3 MiB.');
    const image = fs.readFileSync(file);
    const mime = imageType(image);
    return db.transaction((client) => complete(client, image, mime, alt));
  }
  if (operation === 'submitted' && uuid.test(argument || '')) {
    const result = await db.query(`update public.newsroom_story_covers set state='submitted',job_id=$2
      where id=$1 and (state='reserved' or (state='submitted' and job_id=$2)) returning id,state`, [id, argument]);
    if (result.rowCount) return result.rows[0];
    throw new Error('This cover has no unsubmitted reservation.');
  }
  if (operation === 'failed') {
    const result = await db.query(`update public.newsroom_story_covers set state='failed'
      where id=$1 and state in ('reserved','submitted') returning id,state`, [id]);
    if (result.rowCount) return result.rows[0];
    throw new Error('This cover has no active reservation.');
  }
  throw new Error(usage);
}

run().then((result) => console.log(JSON.stringify(result))).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => db.close());

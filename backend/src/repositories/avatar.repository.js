const db = require('../config/database');
const config = require('../config/env');

const urlFor = (userId, version) => `${config.apiPrefix}/avatars/${userId}?v=${version}`;

/** Stores (replaces) the learner's picture and points their profile at it. Returns the new address. */
async function save(userId, contentType, data) {
  return db.transaction(async (tx) => {
    const r = await tx.query(
      `insert into public.user_avatars (user_id, content_type, data, byte_size, updated_at) values ($1, $2, $3, $4, now())
       on conflict (user_id) do update set content_type = excluded.content_type, data = excluded.data, byte_size = excluded.byte_size, updated_at = now()
       returning updated_at`, [userId, contentType, data, data.length]);
    const url = urlFor(userId, new Date(r.rows[0].updated_at).getTime());
    await tx.query('update public.user_profiles set avatar_url = $2, updated_at = now() where user_id = $1', [userId, url]);
    return url;
  });
}

async function find(userId) {
  const r = await db.query('select content_type, data, updated_at from public.user_avatars where user_id = $1', [userId]);
  return r.rows[0] ? { contentType: r.rows[0].content_type, data: r.rows[0].data, updatedAt: r.rows[0].updated_at } : null;
}

/** Removes the picture and the profile's address for it. */
async function remove(userId) {
  await db.transaction(async (tx) => {
    await tx.query('delete from public.user_avatars where user_id = $1', [userId]);
    await tx.query(`update public.user_profiles set avatar_url = null, updated_at = now() where user_id = $1 and avatar_url like $2`, [userId, `${config.apiPrefix}/avatars/%`]);
  });
}

module.exports = { save, find, remove };

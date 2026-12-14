// Read-only consistency checks over the authentication and CMS tables. Only SELECTs are issued.
// Each check returns { name, ok, detail }; `ok: false` is a real inconsistency. `info` rows only describe state.
async function runChecks(db) {
  const one = async (sql) => (await db.query(sql)).rows[0];
  const results = [];
  const check = (name, ok, detail = '') => results.push({ name, ok, detail });
  const info = (name, detail) => results.push({ name, ok: true, info: true, detail });

  // ---- CMS content and history
  const c = await one('select (select count(*)::int from public.cms_content) as n, (select version from public.cms_content where id = 1) as version');
  const h = await one('select count(*)::int as n, coalesce(max(version), 0)::int as max, coalesce(min(version), 0)::int as min from public.cms_content_history');
  if (c.n === 0) check('cms_content and history are both empty or both present', h.n === 0, `content empty, history rows ${h.n}`);
  else {
    check('cms_content version equals the newest history version', c.version === h.max, `content v${c.version}, history max v${h.max}`);
    check('history has no gaps (versions 1..N)', h.min === 1 && h.n === h.max, `${h.n} rows, min ${h.min}, max ${h.max}`);
    const same = await one('select (select data from public.cms_content where id = 1) = (select data from public.cms_content_history order by version desc limit 1) as same');
    check('live document equals the newest history entry', same.same === true);
  }
  const edit = await one('select count(*)::int as n from public.cms_content_history where updated_by is not null and updated_by_email is null');
  check('every history entry with an editor has the editor e-mail snapshot', edit.n === 0, `${edit.n} without`);

  // ---- accounts
  const a = await one(`select count(*)::int as total, count(*) filter (where role = 'admin')::int as admins, count(*) filter (where is_anonymous)::int as guests,
                              count(*) filter (where locked_until > now())::int as locked from public.auth_accounts`);
  info('auth_accounts', `${a.total} total, ${a.admins} admin, ${a.guests} guest, ${a.locked} locked now`);
  const noProfile = await one('select count(*)::int as n from public.auth_accounts a left join public.user_profiles p using (user_id) where p.user_id is null');
  check('every login has a profile', noProfile.n === 0, `${noProfile.n} without`);
  const mism = await one(`select count(*)::int as n from public.auth_accounts a join public.user_profiles p using (user_id) where a.email is not null and p.status <> 'deleted' and lower(p.email) <> a.email`);
  check('profile e-mail matches the login e-mail', mism.n === 0, `${mism.n} differ`);
  const deletedWithLogin = await one(`select count(*)::int as n from public.auth_accounts a join public.user_profiles p using (user_id) where p.status = 'deleted'`);
  check('deleted profiles have no login', deletedWithLogin.n === 0, `${deletedWithLogin.n} still have one`);
  const legacy = await one('select count(*)::int as n from public.user_profiles p left join public.auth_accounts a using (user_id) where a.user_id is null');
  info('profiles without a backend login (legacy Supabase users until imported)', `${legacy.n}`);
  const noStats = await one(`select count(*)::int as n from public.user_profiles p left join public.user_stats s using (user_id) where s.user_id is null and p.status <> 'deleted'`);
  check('every live profile has a stats row', noStats.n === 0, `${noStats.n} without`);
  const noSettings = await one(`select count(*)::int as n from public.user_profiles p left join public.user_settings s using (user_id) where s.user_id is null and p.status = 'active'`);
  check('every active profile has a settings row', noSettings.n === 0, `${noSettings.n} without`);
  const badStats = await one('select count(*)::int as n from public.user_stats where correct_answers > questions_answered or longest_streak < current_streak');
  check('progress numbers are internally consistent (correct <= answered, best streak >= streak)', badStats.n === 0, `${badStats.n} inconsistent`);

  // ---- reward ledger (read-only). Stored totals must equal the sum of the append-only ledger.
  const xpMis = await one(`select count(*)::int as n from public.user_stats s
                            where s.xp_total <> coalesce((select sum(amount) from public.reward_transactions t where t.user_id = s.user_id and t.kind = 'xp'), 0)`);
  check('stored XP equals the XP ledger for every learner', xpMis.n === 0, `${xpMis.n} differ`);
  const coinMis = await one(`select count(*)::int as n from public.user_stats s
                              where s.coins_total <> coalesce((select sum(amount) from public.reward_transactions t where t.user_id = s.user_id and t.kind = 'coins'), 0)`);
  check('stored coins equal the coin ledger for every learner', coinMis.n === 0, `${coinMis.n} differ`);
  const noStatsLedger = await one('select count(*)::int as n from (select distinct t.user_id from public.reward_transactions t left join public.user_stats s using (user_id) where s.user_id is null) x');
  check('every ledger row belongs to a learner with a stats row', noStatsLedger.n === 0, `${noStatsLedger.n} learners without stats`);
  const neg = await one('select count(*)::int as n from public.user_stats where xp_total < 0 or coins_total < 0');
  check('no negative XP or coin total', neg.n === 0, `${neg.n} negative`);
  const dupLedger = await one('select count(*)::int as n from (select 1 from public.reward_transactions group by user_id, kind, reason, source_type, source_id having count(*) > 1) d');
  check('no ledger entry is paid twice (same learner, kind, reason and source)', dupLedger.n === 0, `${dupLedger.n} duplicated`);
  const badKind = await one(`select count(*)::int as n from public.reward_transactions where amount = 0 or kind not in ('xp', 'coins')`);
  check('every ledger amount is non-zero and of a known kind', badKind.n === 0, `${badKind.n} bad rows`);
  const orphanQuiz = await one(`select count(*)::int as n from public.reward_transactions t where t.source_type = 'quiz_session'
                                 and not exists (select 1 from public.quiz_sessions q where q.id::text = t.source_id and q.user_id = t.user_id and q.status = 'completed')`);
  check('quiz rewards point at a completed session of the same learner', orphanQuiz.n === 0, `${orphanQuiz.n} orphaned`);
  const orphanExam = await one(`select count(*)::int as n from public.reward_transactions t where t.source_type = 'exam_attempt'
                                 and not exists (select 1 from public.exam_attempts a where a.id::text = t.source_id and a.user_id = t.user_id and a.status = 'submitted')`);
  check('exam rewards point at a submitted attempt of the same learner', orphanExam.n === 0, `${orphanExam.n} orphaned`);
  const orphanBattle = await one(`select count(*)::int as n from public.reward_transactions t where t.source_type = 'battle'
                                   and not exists (select 1 from public.battle_players p join public.battles b on b.id = p.battle_id
                                                    where b.id::text = t.source_id and p.user_id = t.user_id and b.status = 'completed')`);
  check('battle rewards point at a completed battle the learner played', orphanBattle.n === 0, `${orphanBattle.n} orphaned`);
  const examOver = await one(`select count(*)::int as n from (select user_id, source_id from public.reward_transactions where source_type = 'exam_attempt' and kind = 'xp'
                               group by user_id, source_id having sum(amount) > 80) x`);
  check('no exam attempt paid more than the approved maximum (80 XP)', examOver.n === 0, `${examOver.n} over`);
  const examCoins = await one(`select count(*)::int as n from public.reward_transactions where source_type = 'exam_attempt' and kind = 'coins'`);
  check('no exam attempt paid coins (not part of the approved schedule)', examCoins.n === 0, `${examCoins.n} rows`);
  const ledger = await one('select count(*)::int as rows, coalesce(sum(amount) filter (where kind = \'xp\'), 0)::bigint as xp, coalesce(sum(amount) filter (where kind = \'coins\'), 0)::bigint as coins from public.reward_transactions');
  info('reward ledger', `${ledger.rows} rows, ${ledger.xp} XP, ${ledger.coins} coins`);
  const unlocked = await one('select count(*)::int as n from public.user_achievements where unlocked_at is not null');
  const dupAch = await one('select count(*)::int as n from (select 1 from public.user_achievements group by user_id, achievement_id having count(*) > 1) d');
  check('each achievement is stored once per learner', dupAch.n === 0, `${dupAch.n} duplicated`);
  info('unlocked achievements', `${unlocked.n}`);

  // ---- sessions
  const dead = await one(`select count(*)::int as n from public.auth_refresh_tokens t join public.user_profiles p using (user_id) where t.revoked_at is null and p.status in ('deactivated', 'deleted')`);
  check('no active session belongs to a deactivated or deleted profile', dead.n === 0, `${dead.n} active`);
  const t = await one('select count(*) filter (where revoked_at is null and expires_at > now())::int as active, count(*)::int as total from public.auth_refresh_tokens');
  info('refresh tokens', `${t.active} active of ${t.total}`);
  const r = await one('select count(*) filter (where used_at is null and expires_at > now())::int as open from public.auth_password_resets');
  info('open password-reset requests', `${r.open}`);
  const dupEmail = await one('select count(*)::int as n from (select email from public.auth_accounts where email is not null group by email having count(*) > 1) d');
  check('no duplicate login e-mails', dupEmail.n === 0, `${dupEmail.n} duplicated`);

  // ---- migrations
  try {
    const m = await db.query('select name from public.schema_migrations order by name');
    info('applied migrations', m.rows.map((x) => String(x.name).slice(0, 3)).join(', '));
  } catch { info('applied migrations', 'schema_migrations table not present'); }
  return results;
}

module.exports = { runChecks };

// Meaning-search vectors for the legal library: one per APPROVED section version and per paragraph of an APPROVED judgment, made by the Bedrock
// embeddings model. Vectors are derived data, so this is safe to re-run (it only fills what is missing or was made by another model).
//   embedMissing(db, embed, { model, limit, apply }) -> { sections, paragraphs, skipped? }
// Needs migration 015 (pgvector). Without it, nothing happens and Ask Senior simply uses plain text search.
const asVector = (v) => `[${v.join(',')}]`;

async function embedMissing(db, embed, { model, limit = 500, apply = false } = {}) {
  const has = (await db.query("select to_regclass('public.law_section_embeddings') as a, to_regclass('public.law_paragraph_embeddings') as b")).rows[0];
  if (!has.a || !has.b) return { sections: 0, paragraphs: 0, skipped: 'Migration 015 (pgvector) is not applied, so there is nowhere to store vectors.' };
  const sections = (await db.query(
    `select v.id, a.code || ' ' || s.number || ' ' || coalesce(s.heading, '') || E'\n' || v.text as body
       from public.law_section_versions v join public.law_sections s on s.id = v.section_id join public.law_acts a on a.id = s.act_id
      where v.review_status = 'approved' and a.review_status = 'approved'
        and not exists (select 1 from public.law_section_embeddings e where e.version_id = v.id and e.model = $1) order by v.id limit $2`, [model, limit])).rows;
  const paragraphs = (await db.query(
    `select p.id, j.case_name || E'\n' || p.text as body
       from public.law_judgment_paragraphs p join public.law_judgments j on j.id = p.judgment_id
      where j.review_status = 'approved'
        and not exists (select 1 from public.law_paragraph_embeddings e where e.paragraph_id = p.id and e.model = $1) order by p.id limit $2`, [model, limit])).rows;
  if (!apply) return { sections: sections.length, paragraphs: paragraphs.length };
  for (const r of sections) {
    const v = await embed(r.body.slice(0, 6000));
    await db.query('insert into public.law_section_embeddings (version_id, model, embedding) values ($1,$2,$3::vector) on conflict (version_id) do update set model = excluded.model, embedding = excluded.embedding, created_at = now()', [r.id, model, asVector(v)]);
  }
  for (const r of paragraphs) {
    const v = await embed(r.body.slice(0, 6000));
    await db.query('insert into public.law_paragraph_embeddings (paragraph_id, model, embedding) values ($1,$2,$3::vector) on conflict (paragraph_id) do update set model = excluded.model, embedding = excluded.embedding, created_at = now()', [r.id, model, asVector(v)]);
  }
  return { sections: sections.length, paragraphs: paragraphs.length };
}

module.exports = { embedMissing, asVector };

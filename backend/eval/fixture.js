// The fixed legal library the golden test set runs against. FIXTURE TEXT ONLY: short, simplified wording written for testing the
// pipeline, NOT the real statutes or judgments. It includes the traps the pipeline must survive: a repealed section, a section with no
// approved text, a draft act/judgment, an overruled case, a case with two citations, an omitted old section, a sub-section mapping.
// Keeping the library fixed is what makes a score comparable from one run (or one model) to the next.
const one = async (pg, sql, p) => (await pg.query(sql, p)).rows[0];

async function seedFixture(pg) {
  const act = async (code, title, status = 'approved') => (await one(pg, `insert into public.law_acts (code, title, jurisdiction, review_status, reviewed_at) values ($1,$2,'central',$3, case when $3 = 'approved' then now() end) returning id`, [code, title, status])).id;
  const section = async (actId, number, heading) => (await one(pg, 'insert into public.law_sections (act_id, number, heading, passage_id) values ($1,$2,$3,$4) returning id', [actId, number, heading, `fx-${number}-${actId}`])).id;
  const version = async (sectionId, text, from, { to = null, status = 'in_force', review = 'approved', parts = [] } = {}) => {
    const v = (await one(pg, `insert into public.law_section_versions (section_id, version, text, valid_from, valid_to, status, review_status, reviewed_at) values ($1,1,$2,$3,$4,$5,$6, case when $6 = 'approved' then now() end) returning id`, [sectionId, text, from, to, status, review])).id;
    for (const [i, [label, t]] of parts.entries()) await pg.query('insert into public.law_section_parts (version_id, label, position, text, passage_id) values ($1,$2,$3,$4,$5)', [v, label, i, t, `fxp-${v}-${i}`]);
  };
  const map = (o, os, n, ns, relation, note, review = 'approved') => pg.query(`insert into public.law_old_new_map (old_act_id, old_section, new_act_id, new_section, relation, change_note, review_status, reviewed_at) values ($1,$2,$3,$4,$5,$6,$7, case when $7 = 'approved' then now() end)`, [o, os, n, ns, relation, note, review]);

  const bns = await act('BNS', 'Bharatiya Nyaya Sanhita, 2023'); const ipc = await act('IPC', 'Indian Penal Code, 1860'); const coi = await act('COI', 'Constitution of India');
  await act('FXDRAFT', 'Draft act, not reviewed', 'draft');
  await version(await section(bns, '103', 'Murder'), 'Whoever commits murder shall be punished with death or imprisonment for life, and shall also be liable to fine.', '2024-07-01', {
    parts: [['(1)', 'Whoever commits murder shall be punished with death or imprisonment for life, and shall also be liable to fine.'], ['(2)', 'When a group of five or more persons acting together commits murder on the ground of race, caste or community, each member of the group shall be punished with death or imprisonment for life.']] });
  await version(await section(bns, '106', 'Causing death by negligence'), 'Whoever causes the death of any person by a rash or negligent act not amounting to culpable homicide shall be punished with imprisonment of either description for a term which may extend to five years, and shall also be liable to fine.', '2024-07-01');
  await section(bns, '107', 'Section whose text is not yet in the library');
  await version(await section(bns, '110', 'Draft wording only'), 'Unreviewed wording that must never be shown.', '2024-07-01', { review: 'draft' });
  await version(await section(ipc, '302', 'Punishment for murder'), 'Whoever commits murder shall be punished with death, or imprisonment for life, and shall also be liable to fine.', '1860-10-06', { to: '2024-07-01', status: 'repealed' });
  await version(await section(coi, '21', 'Protection of life and personal liberty'), 'No person shall be deprived of his life or personal liberty except according to procedure established by law.', '1950-01-26');
  await version(await section(coi, '14', 'Equality before law'), 'The State shall not deny to any person equality before the law or the equal protection of the laws within the territory of India.', '1950-01-26');

  await map(ipc, '302', bns, '103', 'same', 'Murder: the core offence is carried over; group murder is added in 103(2).');
  await map(ipc, '304A', bns, '106(1)', 'changed', 'Causing death by negligence.');
  await map(ipc, '309', null, null, 'omitted', 'Attempt to commit suicide is omitted from the new law.');
  await map(ipc, '420', bns, '318(4)', 'changed', 'DRAFT ROW: not reviewed.', 'draft');

  const judgment = async (key, name, court, date, summary, cites, { status = 'good_law', review = 'approved' } = {}) => {
    const j = (await one(pg, `insert into public.law_judgments (passage_id, case_name, court, decided_on, summary, status, review_status, reviewed_at) values ($1,$2,$3,$4,$5,$6,$7, case when $7 = 'approved' then now() end) returning id`, [`jud-${key}`, name, court, date, summary, status, review])).id;
    for (const [kind, c, official] of cites) await pg.query('insert into public.law_judgment_citations (judgment_id, kind, citation, is_official) values ($1,$2,$3,$4)', [j, kind, c, !!official]);
    return j;
  };
  const para = (j, key, n, role, text) => pg.query('insert into public.law_judgment_paragraphs (judgment_id, para_no, role, text, passage_id) values ($1,$2,$3,$4,$5)', [j, n, role, text, `jud-${key}-p${n}`]);
  const put = await judgment('puttaswamy', 'K.S. Puttaswamy (Retd.) v. Union of India', 'Supreme Court of India', '2017-08-24', 'A nine-judge Bench held that the right to privacy is a fundamental right.', [['neutral', '2017 INSC 999', true], ['scc', '(2017) 10 SCC 1']]);
  await para(put, 'puttaswamy', 1, 'facts', 'The Aadhaar scheme was challenged and the question whether privacy is a fundamental right was referred to nine judges.');
  await para(put, 'puttaswamy', 10, 'argument', 'The petitioners argued that privacy is a fundamental right, while the State argued that it is only a common law right.');
  await para(put, 'puttaswamy', 45, 'reasoning', 'Privacy is an intrinsic part of the right to life and personal liberty under Article 21.');
  await para(put, 'puttaswamy', 300, 'decision', 'We hold that the right to privacy is a constitutionally protected fundamental right.');
  const mps = await judgment('mpsharma', 'M.P. Sharma v. Satish Chandra', 'Supreme Court of India', '1954-03-15', 'Search and seizure was upheld and no right of privacy was found in the Constitution.', [['air', 'AIR 1954 SC 300', true]], { status: 'overruled' });
  await pg.query(`insert into public.law_judgment_links (judgment_id, other_id, relation, note) values ($1,$2,'overruled_by','on privacy')`, [mps, put]);
  await judgment('secret', 'Secret v. Case', 'Supreme Court of India', '2020-01-01', 'Not reviewed yet.', [['neutral', '2020 INSC 5', true]], { review: 'draft' });
}

module.exports = { seedFixture, TODAY: '2026-12-22' };

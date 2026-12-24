// Source IDs: the short tags the model puts after a legal point, e.g. [src:sec:bns:103]. Tools create them; the answer checker (Phase 4)
// parses them back to the library record. Keep the two directions in this one file so they cannot drift apart.
//
//   sec:<act>:<number>[<sub>]      sec:bns:103          sec:bns:103(1)      sec:coi:21
//   map:<old act>:<sec>:<new act>:<sec>   map:ipc:302:bns:103      (an omitted section ends in :none)
//   jud:<key>                      jud:2024-insc-123    (the judgment's passage_id without its "jud-" prefix)
//   jud:<key>:p<N>                 jud:2024-insc-123:p45
//   quiz:<id>  card:<id>           study material (a quiz question, a flashcard): never proof of a legal point
// Everything is lower-case. Section numbers may contain letters and brackets ("304a", "3(5)").
const lc = (s) => String(s).trim().toLowerCase();

const sectionId = (actCode, number, sub = '') => `sec:${lc(actCode)}:${lc(number)}${lc(sub).replace(/\s+/g, '')}`;
const mappingId = (oldAct, oldSection, newAct, newSection) => `map:${lc(oldAct)}:${lc(oldSection)}:${newAct ? lc(newAct) : 'none'}:${newSection ? lc(newSection) : 'none'}`;
const judgmentKey = (passageId) => lc(passageId).replace(/^jud-/, '');
const judgmentId = (passageId) => `jud:${judgmentKey(passageId)}`;
const webId = (url) => `web:${require('node:crypto').createHash('sha1').update(String(url)).digest('hex').slice(0, 10)}`;
const quizId = (id) => `quiz:${lc(id).replace(/[^a-z0-9_-]+/g, '-')}`;
const cardId = (id) => `card:${lc(id).replace(/[^a-z0-9_-]+/g, '-')}`;
const paragraphId = (passageId, paraNo) => `${judgmentId(passageId)}:p${paraNo}`;

/** Reads an ID back. Returns null for anything that is not a well-formed ID of ours. */
function parseId(id) {
  const s = String(id || '').trim().toLowerCase();
  let m = /^sec:([a-z0-9]+):([a-z0-9]+(?:\([a-z0-9]+\))*)$/.exec(s);
  if (m) return { kind: 'sec', act: m[1], ref: m[2] };
  m = /^map:([a-z0-9]+):([a-z0-9()]+):([a-z0-9]+|none):([a-z0-9()]+|none)$/.exec(s);
  if (m) return { kind: 'map', oldAct: m[1], oldSection: m[2], newAct: m[3] === 'none' ? null : m[3], newSection: m[4] === 'none' ? null : m[4] };
  m = /^jud:([a-z0-9]+(?:-[a-z0-9]+)*):p(\d+)$/.exec(s);
  if (m) return { kind: 'jud', key: m[1], para: Number(m[2]) };
  m = /^jud:([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(s);
  if (m) return { kind: 'jud', key: m[1], para: null };
  m = /^quiz:([a-z0-9_-]+)$/.exec(s);
  if (m) return { kind: 'quiz', key: m[1] };
  m = /^card:([a-z0-9_-]+)$/.exec(s);
  if (m) return { kind: 'card', key: m[1] };
  m = /^web:([a-f0-9]{10})$/.exec(s);
  if (m) return { kind: 'web', key: m[1] };
  return null;
}

module.exports = { sectionId, mappingId, judgmentKey, judgmentId, paragraphId, webId, quizId, cardId, parseId };

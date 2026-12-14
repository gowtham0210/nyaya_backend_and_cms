# CMS individual CRUD API design (Phase 9, Stage A: design only)

Nothing here is implemented. It depends on the content tables in [PROPOSED_DATABASE_SCHEMA.md](PROPOSED_DATABASE_SCHEMA.md). When implemented, the operations must be added to the one central API document `docs/openapi.yaml`; this file is the design record, not a second API reference.

## 1. Why individual CRUD (confirmed problems with the current API)

Current CMS API (from `backend/src/routes/cms.routes.js`): `GET /cms/content` (public), `GET|PUT /admin/cms/content` (whole document), `GET /admin/cms/content/history[/:version]`, `POST /admin/cms/content/restore`.

| Problem | Evidence |
|---|---|
| Any edit rewrites the whole document (about 94 KB for the seed) and stores a full copy per version | `cms_content` / `cms_content_history` hold `data jsonb` per version |
| Two admins editing different flashcards conflict (`baseVersion` is document-wide) | `PUT` takes one `baseVersion` |
| No per-item audit; "who changed this tip" requires diffing two documents | history has only `updated_by_email` per version |
| Deleting a question can leave dangling ids in exams/judgments/daily quizzes | 109 exam refs resolved today only by luck; no constraint |
| Body limit mismatch: parser 1 MB, validator 5 MB | `server.js` vs validator |
| No server-side partial validation (each edit revalidates the full document) | `publishBody` validates the whole document |

## 2. Principles

1. **Admin only:** every route below uses `requireUser` then `requireRole('admin')` (same chain as today's `/admin/cms/*`). Learners never see these routes.
2. **Public contract unchanged:** `GET /cms/content` and the Flutter endpoints keep their exact shapes. Quiz answers (`answerIndex`) are never returned by public routes; they appear only on admin routes.
3. **Ids are slugs** supplied by the client on create (`^[a-z0-9][a-z0-9._-]{0,99}$`), so ids already referenced by learner history stay stable. If omitted, the server generates `<prefix>-<n>`.
4. **Optimistic concurrency per item:** every item carries `rowVersion`. `PUT`/`PATCH`/`DELETE` require header `If-Match: <rowVersion>` (or body `baseRowVersion`); mismatch gives `409 VERSION_CONFLICT` with the current item.
5. **Every write** runs in one transaction that updates the row, writes `cms_audit_log` (before/after) and bumps a content version counter; after commit the in-process content snapshot is invalidated (multi-instance staleness is the same 60 s as today, see query report Q13).
6. **Envelope** is the existing `{success, data, meta?}` / `{success:false, error:{code,message,details?}}`.
7. **Unknown fields are rejected** (zod `.strict()`, as everywhere else).

## 3. Generic resource contract

For a resource `R` mounted at `/admin/cms/<path>`:

| Method | Path | Purpose | Success | Errors |
|---|---|---|---|---|
| GET | `/admin/cms/<path>` | list; query `limit` (1-200, default 50), `offset`, `q` (text search over title/stem), resource filters, `sort` | 200 `{data:[item], meta:{total,limit,offset}}` | 400 `VALIDATION_ERROR`, 401, 403 |
| GET | `/admin/cms/<path>/:id` | one item (admin view, includes answers) | 200 | 404 `NOT_FOUND` |
| POST | `/admin/cms/<path>` | create | 201 item, `Location` header | 400, 409 `ALREADY_EXISTS` |
| PUT | `/admin/cms/<path>/:id` | full replace | 200 item | 400, 404, 409 `VERSION_CONFLICT` |
| PATCH | `/admin/cms/<path>/:id` | partial update (only provided fields) | 200 item | 400, 404, 409 |
| DELETE | `/admin/cms/<path>/:id` | delete | 204 | 404, 409 `VERSION_CONFLICT`, **409 `REFERENCED`** (details list the referencing exams/judgments/quizzes) |
| POST | `/admin/cms/<path>/bulk` | upsert up to 500 items in one transaction (React CMS Excel upload) | 200 `{created, updated, errors:[{index,id,code,message}]}`; all-or-nothing by default, `?partial=true` applies valid rows | 400, 413 |

Every item response: the item fields plus `rowVersion`, `updatedAt`, `updatedBy` (e-mail).

## 4. Resources

### 4.1 Flashcards `/admin/cms/flashcards` (table `cms_flashcards`)
Body: `{ id?, front (1-500), back (1-2000), subjectId?, ref? }`. `subjectId` must exist in `content_subjects`. Example create:
```json
POST /admin/cms/flashcards
{ "id": "fc-13", "front": "Section 103 BNS", "back": "Punishment for murder", "subjectId": "bns", "ref": "BNS 103" }
```
Replaces the current workflow (GET document, edit array, PUT with `baseVersion`).

### 4.2 Daily tips `/admin/cms/tips` (`cms_tips`)
Body: `{ id?, title, body, ref?, category?, displayDate?, example? }`. `displayDate` is a free text string (compatibility); optional `date` (ISO) is a possible later addition.

### 4.3 Legal updates / feed `/admin/cms/feed` (`cms_feed_items`)
Body: `{ id?, kind, title, summary?, body?, displayDate?, readMin?, source?, court?, tags?: string[], takeaway? }`. `kind` is validated against the kinds the Flutter app renders today (value list to be taken from the current content during Stage B; unknown kinds rejected).
Old-vs-new law pairs (`oldNew`, which have no ids today) get `/admin/cms/old-new` with a generated numeric `id`; `(oldRef,newRef)` is unique.

### 4.4 Mock questions `/admin/cms/questions` (`cms_questions`)
Body: `{ id?, subjectId, topic, stem (1-4000), options: string[2..6], answerIndex (0..options.length-1), explanation?, refs?: string[], passageId?, section?, difficulty?, chosenPct?, memoryTrick? }`.
Validation beyond shape: `answerIndex < options.length`; options non-empty and distinct; `subjectId` and `passageId` exist.
- Admin responses include `answerIndex`; **public routes never do**.
- `GET /admin/cms/questions/:id/usage` returns the exams, judgments and daily quizzes that use the question (powers the delete warning in the UI).
- `DELETE` returns `409 REFERENCED` while any usage exists; `?force=detach` (admin choice, explicit) removes the question from those lists in the same transaction and records it in the audit log.
- Changing `answerIndex` or `options` of a question that learners have already answered does not rewrite history (answers store the chosen index and correctness at the time); the response includes `warnings:["HAS_ANSWERS"]` when answers exist.

### 4.5 Mock tests `/admin/cms/exams` (`cms_exams`, `cms_exam_sections`, `cms_exam_section_questions`)
Body: `{ id?, kind: 'clat'|'aibe'|'judiciary', title, subtitle?, durationMin (>0), correctMarks (>0), negativeMarks (>=0), freeToAttempt?, pastPaper?, participants?, instructions?: string[], sections: [{ name, questionIds: string[] }] }`.
Validation: every `questionId` exists; no question twice in one exam; at least one section with at least one question; section names unique within the exam.
- The whole exam (header, sections, question order) is written in one transaction, so a mock test is replaced atomically with `PUT` and edited partially with `PATCH` (a provided `sections` array replaces the sections).
- `GET /admin/cms/exams/:id/attempts/summary` (optional, later) shows how many attempts exist; editing an exam never alters existing attempts (they hold a snapshot of the rules and question list).
- `DELETE` is allowed even if attempts exist (attempts are snapshots); the response warns `HAS_ATTEMPTS`.

### 4.6 Other resources
| Resource | Path | Notes |
|---|---|---|
| Acts and sections | `/admin/cms/acts`, `/admin/cms/acts/:id/sections` | sections are children: `POST/PUT/PATCH/DELETE /admin/cms/acts/:actId/sections/:sectionId`; bulk for the 72 existing sections; `(actId, number)` unique; position reorder via `PATCH` with `position` |
| Judgments | `/admin/cms/judgments` | body includes `questionIds`; `DELETE` is `409 REFERENCED` if it is the featured judgment |
| Daily quizzes | `/admin/cms/daily-quizzes` | `date`, `title`, `chip`, `minutes`, `xp`, `questionIds` |
| Featured judgment | `PUT /admin/cms/settings/featuredJudgmentId` body `{value}` | value must exist in judgments |
| Audit log | `GET /admin/cms/audit?entity=&entityId=&limit=` | read-only |

Not CMS resources (not editable, unchanged): goals, subjects, chapters, rights packs, case stories, passages, achievements, maxims (served from `builtin.json`).

## 5. Compatibility with the existing whole-document API

| Existing route | Behavior after Stage B |
|---|---|
| `GET /cms/content` (public, used by Flutter) | same JSON shape, assembled from the tables (cached snapshot); answers not exposed; identical output verified by a deep-equality test against the legacy document |
| `GET /admin/cms/content` | same shape plus `version` |
| `PUT /admin/cms/content` (React CMS "publish document" and Excel bulk) | stays supported as **import**: validate, then upsert all entities in one transaction, delete entities absent from the document **only if** the request says `replace: true` (default for compatibility with today's replace semantics), write history; response unchanged |
| `GET /admin/cms/content/history[/:version]`, `POST .../restore` | kept; a document version is created on every import and on an explicit "snapshot" action; per-item edits write `cms_audit_log` rather than a full document copy (to avoid copying 94 KB per edit); restore re-imports a stored document |

The React CMS keeps working unchanged. It can then be migrated screen by screen: Flashcards, Tips, Feed, Questions, Exams to the new endpoints; the Excel upload to `/bulk`.
Flutter app: unchanged (public endpoints and shapes are the same).

## 6. Authorization and security
- Role check as today (`requireRole('admin')`); no new role is introduced. A future `editor` role (can edit, cannot delete or import) is possible but not proposed.
- Content strings are plain text; no HTML is accepted or rendered server-side. Maximum lengths are enforced both in zod and by CHECK constraints.
- Rate limiting: reuse the existing admin limiter; `/bulk` capped at 500 items and 1 MB.
- Never log request bodies of content writes at info level (they can be large); audit rows carry before/after instead.
- Responses to admin routes never contain secrets; learner PII is not part of any content route.

## 7. Error codes (new)
`ALREADY_EXISTS` (409), `VERSION_CONFLICT` (409, with `details.current`), `REFERENCED` (409, with `details.usedBy:[{type,id}]`), `UNKNOWN_REFERENCE` (400, with `details.field`/`id`), `PAYLOAD_TOO_LARGE` (413, existing).

## 8. Test plan for Stage B (not run now)
Per resource: create/read/update/patch/delete happy path; validation failures; duplicate id; stale `If-Match`; non-admin 403 and unauthenticated 401; public endpoint output unchanged and without answers; delete-referenced 409; bulk atomicity; snapshot invalidation visible on the next public read; deep-equality of the assembled document vs the legacy document after migration; React CMS contract test (`react-cms-contract.test.js`) still green.

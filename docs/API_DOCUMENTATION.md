# Nyaya Kural API – Documentation

**Base URL (local):** `http://localhost:5000/api/v1`
**Format:** JSON (`Content-Type: application/json`)
**Versioning:** URL prefix `/api/v1`

> Rule: every API must be documented here, in `API_ENDPOINTS.md` and in `openapi.yaml` **in the same change** that implements it.

## Response envelope

Success:
```json
{ "success": true, "data": { }, "meta": { } }
```
`meta` is present only when relevant (e.g. pagination).

Error:
```json
{ "success": false, "error": { "code": "NOT_FOUND", "message": "Human readable message", "details": null } }
```
`details` is present only when relevant (e.g. validation errors).

## Common error codes

| HTTP | code | Meaning |
|------|------|---------|
| 400 | INVALID_JSON | Request body is not valid JSON |
| 403 | CORS_FORBIDDEN | Request origin is not in `CORS_ORIGINS` |
| 404 | NOT_FOUND | Route does not exist |
| 500 | INTERNAL_ERROR | Unexpected server error |

## Documentation status

| File | Content |
|------|---------|
| `NYAYA_KURAL_API_DOCUMENTATION.md` | **Central reference** for every implemented endpoint (start here) |
| `NEW_UI_BACKEND_REQUIREMENTS.md` | Analysis of the new Flutter UI: screens, backend needs, decisions pending |
| `API_ENDPOINTS.md` | Implemented endpoints (section 1) and **proposed** endpoints (section 2) |
| `DATABASE_SCHEMA.md` | Migrations 001-006 (written, **not applied**) and the remaining proposal |
| `openapi.yaml` | **Implemented** endpoints (Phases 1-5) |

Proposed items carry tags: **[C]** confirmed by the Flutter code, **[A]** assumption needing approval, **[Q]** open question.

## Authentication

Supabase Auth is the identity provider. Learners send `Authorization: Bearer <Supabase access token>`; the backend only verifies the token. Public content endpoints (Phase 1, the exam catalogue, the achievement catalogue) need no token. Sign-up, sign-in, OTP and password reset are done by the app against Supabase Auth (not backend endpoints). Details: `NYAYA_KURAL_API_DOCUMENTATION.md`, section 3.

## Proposed conventions (pending approval)

- Content IDs: the UI uses string slugs such as `bns-1`; slug vs UUID is **[Q]**.
- Lists: `?page=&limit=` with `meta: { page, limit, total }`.
- Timestamps: ISO 8601 UTC.
- Languages: `?lang=en|hi` on content endpoints where bilingual content exists **[Q]**.

## CORS

Allowed origins come from the `CORS_ORIGINS` environment variable (comma-separated). Default for development: `http://localhost:3000`, `http://localhost:5173`.

## Endpoint documentation template

Copy this block into `API_ENDPOINTS.md` for each new endpoint.

```
### METHOD /path
- **Purpose:**
- **Authentication:**
- **Request headers:**
- **Path/query parameters:**
- **Request body:**
- **Success response:** (status + body)
- **Error responses:**
- **Example request:**
- **Example response:**
```

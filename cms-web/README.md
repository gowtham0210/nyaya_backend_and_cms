# Nyaya Kural CMS (React)

Admin panel for the Nyaya Kural app. It talks only to the Nyaya Kural Express backend (`../backend`) and has no direct
database or identity-provider access. Sign-in, the admin check, validation and saving are done by the backend.

```
npm install
npm run dev      # http://localhost:8100
npm run build
npm test         # request contract tests + end-to-end tests against the real backend on an in-memory database
```

Sign in with an account whose role is `admin` in the backend (`auth_accounts.role`).

Optional env: `VITE_API_BASE_URL` (default `http://localhost:5000/api/v1`).
The backend must allow this origin: add `http://localhost:8100` to `CORS_ORIGINS` in `backend/.env`.

Endpoints used and error handling: `../docs/REACT_CMS_API_MAPPING.md`.

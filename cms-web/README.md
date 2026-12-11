# Nyaya Kural CMS (React)

Admin panel for the Nyaya Kural app. Reads and writes the Supabase tables in `../supabase/schema.sql`.

```
npm install
npm run dev      # http://localhost:8100
npm run build
```

Sign in with an admin account (listed in the `admins` table). Optional env: `VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY` (publishable key only; never the service-role key).

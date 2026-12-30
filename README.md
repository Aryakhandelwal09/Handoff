# Handoff

An onboarding assistant that turns a public GitHub repo into a visual, node-graph
reading path — built to help a new teammate get up to speed on an existing
codebase (final-year project handoff, hackathon repo pickup, joining a team).

## Structure

- `backend/` — Node.js + Express API. Fetches repo data from GitHub, analyzes it
  with free models on OpenRouter (tried one after another), returns structured onboarding data (summary, file nodes, checklist).
- `frontend/` — React app (Vite). Landing, loading, results (node-graph canvas +
  side panel), and inline error states.

## Running it locally

**Backend**
```
cd backend
# create a .env file here with:
#   OPENROUTER_API_KEY=your_key
#   GITHUB_TOKEN=your_token
npm install
node server.js            # runs on http://localhost:3001
```

**Frontend**
```
cd frontend
cp .env.local.example .env.local
npm install
npm run dev                # runs on http://localhost:5173 (or similar)
```

## Notes

- If every AI model fails, the app shows the start of the repo's README instead,
  marked as degraded (no graph or checklist).
- Set `OPENROUTER_MODELS` (comma-separated) to change the models used.
- In deployment, set `FRONTEND_URL` on the backend and `VITE_API_BASE` on the frontend.
- v1 supports public repos only. Private-repo support (via a pasted personal
  access token) is planned future scope, not built yet.
- No login system — checklist progress is stored in the browser's localStorage,
  keyed per repo.
- The backend uses its own GitHub token purely to raise the API rate limit for
  public repos (5,000/hr instead of 60/hr) — not for accessing private data.
- Node.js `fetch` requires Node 18+.

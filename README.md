# PICL Plant Dashboards

Portal that links every plant dashboard (Vercel + GitHub Pages) in one place.

## Add or change a dashboard
Edit `lib/dashboards.json` only. New dashboards are visible to admins; tick them for users under Manage users. Add an object to the list:

```json
{ "id": "quality", "title": "Quality", "short": "Quality", "color": "#8b5cf6", "icon": "shield",
  "group": "Production", "sub": "Rejection", "url": "https://...", "desc": "One line description",
  "tags": ["Rejection"], "kpis": ["Rejection %"], "repo": "PICLInnovation/<repo>" }
```
Commit and push: Vercel redeploys the portal automatically and the new card, sidebar item and search entry appear.
Icons: factory, wrench, gauge, bolt, coin, users, box, file, chart, shield.

## How it stays up to date
- Each dashboard is opened live from its own URL, so any redeploy or push to that dashboard shows immediately.
- Cards show "Updated ... ago" from the dashboard repo's last push (set `repo`).
- In TV mode (F) open dashboards reload every 10 minutes.

## Home banner video
Put your plant footage next to `index.html` as `workflow.mp4` (muted loop, about 1080p, under 15 MB).
Without it, the banner is just the greeting.

## Login and users
- Server code: `api/portal.js`. Users are stored in a private Vercel Blob store.
- Set `ADMIN_EMAIL`, `ADMIN_PASSWORD` (and optional `ADMIN_NAME`) in Vercel > Settings > Environment Variables, then redeploy.
- The login controls what the portal shows. Each dashboard's own URL still needs its own protection.

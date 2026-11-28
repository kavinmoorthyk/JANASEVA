# JANASEVA — Digital Public Grievance Management System

**Tagline:** Report. Verify. Resolve.

JANASEVA connects citizens, government officials and field workers through a transparent complaint workflow. The public portal requires no registration. Staff access is protected by server-side credentials and role-based permissions.

## Included features

### Public portal (no login)
- Submit a civic complaint with category, description, severity, optional photo and map/GPS location.
- Receive a unique UUID complaint ID immediately after submission.
- View all public complaints and filter/search by status, category, description or ID.
- Track a complaint by its full ID and view status history.
- See public complaint status, priority, approximate address, image and timestamps.
- No public status-editing or department-assignment controls.

### Government officials
- Secure staff login; no public registration.
- View all complaints and dashboard analytics.
- Assign complaints to departments.
- Change status across the full workflow: Submitted, Assigned, Verified, In Progress and Resolved.
- Reopen resolved complaints by changing their status.

### Field workers
- Separate secure staff login.
- View all public complaints.
- Update status only to Verified or In Progress.
- Cannot assign departments, resolve complaints or delete records.

### Management and transparency
- Supabase PostgreSQL database and Supabase Storage for evidence images.
- Status and assignment history.
- Basic duplicate suggestions using category, description similarity and 150-metre proximity. Reports are not automatically merged.
- Priority scoring and SLA due dates; overdue count in staff analytics.
- Responsive interface and OpenStreetMap / Leaflet location picker.

## Technology

- Node.js + Express
- Supabase PostgreSQL + Supabase Storage
- HTML, CSS and vanilla JavaScript
- Leaflet + OpenStreetMap
- JWT and bcryptjs for staff authentication

## Requirements

- Node.js 18 or later (Node.js 20 LTS recommended)
- A Supabase project
- npm

## 1. Install

Extract the project, open a terminal in the project folder, and run:

```bash
npm install
```

## 2. Configure Supabase database

1. Open your Supabase project.
2. Open **SQL Editor**.
3. Open `database/schema.sql` from this project, copy all SQL and run it.
4. The migration adds the JANASEVA management columns to the existing `public.issues` table and creates `departments`, `assignments`, `complaint_history` and `attachments` tables.
5. It does not delete existing complaint rows. Back up your database before applying any migration.

**Important:** This migration expects the existing `public.issues` table from the earlier CivicTrack project. If you are starting with a brand-new Supabase project, first create the base table using the SQL below, then run `database/schema.sql`.

```sql
create extension if not exists pgcrypto;
create table if not exists public.issues (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  description text not null,
  latitude double precision,
  longitude double precision,
  image_url text,
  priority integer default 0,
  status text default 'Submitted',
  created_at timestamptz default now()
);
```

## 3. Create the image storage bucket

In Supabase, go to **Storage → New bucket** and create a bucket named:

`janaseva-attachments`

Set it to **Public** because complaint evidence images are intentionally visible on the public complaint board. Do not place private documents in this bucket. The server uploads files using the service-role key; do not create an anonymous upload policy.

## 4. Set environment variables

Copy `.env.example` to `.env` and fill in your own values:

```env
PORT=3000
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVER_ONLY_SERVICE_ROLE_KEY
SUPABASE_STORAGE_BUCKET=janaseva-attachments
JWT_SECRET=PASTE_A_LONG_RANDOM_SECRET_HERE
OFFICIAL_USERNAME=your_official_username
OFFICIAL_PASSWORD=use_a_strong_unique_password
WORKER_USERNAME=your_worker_username
WORKER_PASSWORD=use_another_strong_unique_password
```

- Find the Supabase URL and service-role key under **Project Settings → API** (or **API Keys**, depending on the dashboard version).
- The service-role key is a secret. It must only exist in the server `.env` or your hosting provider's secret environment settings. Never put it in `public/app.js`, HTML, screenshots, GitHub or a client-side environment variable.
- Generate a long random JWT secret. Example command: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
- Use strong, unique staff passwords. Change any demo/temporary credentials before deployment.
- Never commit `.env`.

## 5. Run locally

```bash
npm start
```

Open `http://localhost:3000`.

Check server health at `http://localhost:3000/api/health`.

## 6. Deploy

The project can be deployed to a Node.js host such as Render, Railway or another platform that supports a persistent Express web service.

For Render:
1. Push this project to a GitHub repository (do not commit `.env`).
2. Create a **Web Service** and connect the repository.
3. Build command: `npm install`
4. Start command: `npm start`
5. Add every variable from `.env.example` in the host's Environment settings.
6. Deploy and open the generated service URL.
7. Verify `/api/health`, public complaint loading, image upload and staff login.

Do not deploy as a static-only site: the Express backend is required for secure staff permissions and Supabase access.

## API overview

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/api/health` | Public | Health check |
| GET | `/api/issues` | Public | List public-safe complaint fields |
| GET | `/api/departments` | Public | List active departments |
| POST | `/api/issues` | Public | Submit a complaint (multipart form; optional `image`) |
| GET | `/api/issues/:id/history` | Public | View complaint history |
| POST | `/api/auth/login` | Staff | Login and receive an 8-hour JWT |
| PATCH | `/api/issues/:id/status` | Official / Worker | Role-limited status update |
| PATCH | `/api/issues/:id/assign` | Official only | Assign department and mark Assigned |
| GET | `/api/analytics` | Public endpoint in this starter | Aggregate complaint analytics |

## Workflow and permissions

`Submitted → Assigned → Verified → In Progress → Resolved`

| Capability | Public | Worker | Official |
|---|:---:|:---:|:---:|
| View complaints | ✓ | ✓ | ✓ |
| Submit complaint | ✓ | — | — |
| Track history | ✓ | ✓ | ✓ |
| Set Verified / In Progress | — | ✓ | ✓ |
| Assign department | — | — | ✓ |
| Set Submitted / Assigned / Resolved | — | — | ✓ |
| Reopen a resolved complaint | — | — | ✓ |

## Project structure

```text
JANASEVA/
├── database/
│   └── schema.sql
├── data/
│   └── issues.json          # Preserved legacy local data; Supabase is live storage
├── public/
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── uploads/                 # Legacy local upload folder; new uploads go to Supabase Storage
├── .env.example
├── .gitignore
├── package.json
├── server.js
└── README.md
```

## Security and production checklist

- Keep `.env` out of Git and keep the Supabase service-role key server-side only.
- Set strong staff credentials and rotate them periodically.
- Use HTTPS in production.
- Restrict access to the hosting dashboard and Supabase project.
- Public complaint text, location and evidence image are intentionally public. Do not collect or upload personal or sensitive information in those fields.
- Add CAPTCHA / abuse protection and request rate limiting before opening the service to large-scale public traffic.
- Review image content and moderate abuse reports before production use.
- Configure backups and retention policies in Supabase.
- This is a functional project starter, not a certified government identity or case-management system. Conduct security, privacy, accessibility and operational review before real government deployment.

## Notes

- The included `data/issues.json` and `uploads/` are retained from the original prototype for reference; the new backend uses Supabase PostgreSQL and Supabase Storage.
- Public complaint listing returns only the safe public fields assembled by the backend. Do not add personal contact details to `safeIssue()`.
- Duplicate detection suggests related reports but does not merge or delete complaints.

# Healthcare Telemedicine Platform (Production-Ready Starter)

This repository implements the `description.txt` brief as a deployable full-stack project:
- React frontend (`frontend/`)
- Node/TypeScript API (`backend/`) with production architecture parallel to the requested Laravel spec
- Dockerized services + CI pipeline

## Implemented capabilities
- Multi-role access: `PATIENT`, `DOCTOR`, `CLINIC_MANAGER`, `ADMIN`
- Clinic data isolation
- Doctor availability + appointment booking
- Teleconsultation room creation using Daily.co API
- Encrypted patient record storage (AES-256-GCM)
- Async jobs for reminders and prescription PDF generation (BullMQ + Redis)
- AWS S3 upload service integration (server-side encryption)
- Audit logs

## Tech
- Frontend: React + Vite + TypeScript
- Backend: Express + TypeScript + Prisma
- DB: SQLite (local quick start), production can be switched to MySQL
- Queue: Redis + BullMQ
- Infra: Docker, GitHub Actions

## Local run

### 1) Backend
```powershell
cd "d:\health care\backend"
Copy-Item .env.example .env
npm install
npx prisma generate
npx prisma db push
npm run db:seed
npm run dev
```

### 2) Worker (optional, reminders/pdf queue)
```powershell
cd "d:\health care\backend"
npm run worker
```

### 3) Frontend
```powershell
cd "d:\health care\frontend"
Copy-Item .env.example .env
npm install
npm run dev
```

Frontend: `http://localhost:5173`
API: `http://localhost:4000`

## Demo users
Password for all: `Demo12345!`
- `admin@demo.health`
- `manager@demo.health`
- `doctor@demo.health`
- `patient@demo.health`

## Docker run
```powershell
cd "d:\health care"
docker compose up --build
```

## Production deployment notes
- Set a strong `JWT_SECRET`
- Set `RECORD_ENCRYPTION_KEY` as a base64-encoded 32-byte key
- Configure `DAILY_API_KEY` + `DAILY_DOMAIN`
- Configure `DAILY_WEBHOOK_SECRET` (BASE64) to verify incoming Daily webhook events
- Configure AWS credentials + `S3_BUCKET`
- Switch Prisma datasource to MySQL in `backend/prisma/schema.prisma` for production

## Push to your repository
```powershell
cd "d:\health care"
git init
git add .
git commit -m "Initial production telemedicine platform"
git branch -M main
git remote add origin <your-git-repo-url>
git push -u origin main
```

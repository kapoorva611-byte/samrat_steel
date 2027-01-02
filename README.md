# Samrat Steel | Inventory & Operations Management

**A full-stack inventory management application designed for multi-location retail and wholesale operations.**

The project brings product catalogues, stock by location, purchasing, sales and staff workflows into a unified web application. It is currently under active development; this repository is a software project, not a public storefront or a production-data demo.

## Current functionality

| Area | Capabilities represented in the current application |
| --- | --- |
| Product catalogue | Products, brands, categories, variants, colour attributes, images and catalogue import workflows |
| Inventory | Multiple inventory locations (godowns), stock availability, movement history, stock actions and requests |
| Purchasing | Supplier profiles, purchase records and receipt submission/approval screens |
| Sales | Sales, quotations and billing workflows, including product-variant selection |
| Reporting | Dashboard, slow-stock reporting and suggested purchase screens |
| Access control | Authentication, staff accounts, role management and permission-protected screens/API routes |

The application also includes PDF/OCR and spreadsheet-processing dependencies for document import workflows, local backup tooling and regression tests. These workflows are being refined as the project develops.

## Architecture

```text
Browser / React + TypeScript + Vite
    |
    | REST requests (/api)
    v
Express + TypeScript API
    |-- Authentication and permissions middleware
    |-- Catalogue, inventory, sales, purchasing and dashboard modules
    |-- Document processing and storage modules
    |
    v
Prisma ORM + PostgreSQL
```

The backend uses modular Express routers and authentication middleware. The frontend uses protected routes and permission checks, React Router and TanStack Query. The Vite development server proxies API requests to the backend on port 3000.

## Tech stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, TanStack Query, React Router
- **Backend:** Node.js, Express, TypeScript, Zod, JWT, bcryptjs
- **Database:** PostgreSQL, Prisma ORM
- **Document and image processing:** Tesseract.js, PDF.js, SheetJS, Sharp
- **Testing:** Vitest, Supertest

## Local development

**Prerequisites:** A Node.js version compatible with the project's package dependencies, npm and a local PostgreSQL database. Use an isolated development database, not production records.

Clone the repository:

```bash
git clone https://github.com/kapoorva611-byte/samrat_steel.git
cd samrat_steel
```

### Backend

```bash
cd backend
npm ci
```

Create `backend/.env` using [`backend/.env.example`](backend/.env.example) as the template. Set your own `DATABASE_URL`, `JWT_SECRET` and any necessary object-storage configuration. Credentials must not be committed to Git. Keep the backend port at 3000 to match the frontend development proxy.

After configuring a fresh development database:

```bash
npx prisma generate
npx prisma migrate deploy
npm run dev
```

Check `http://localhost:3000/health` for the API health response. The application uses authenticated screens; configure test users using the repository's development scripts only against a disposable development database.

### Frontend

In a separate terminal from the repository root:

```bash
cd frontend
npm ci
npm run dev
```

Open the URL printed by Vite. To build the frontend for production, use `npm run build`.

### Tests

The frontend and backend each provide an `npm test` command. Backend integration tests may require a dedicated test database and `.env.test`; review the database configuration before running `npm run db:test:migrate`. For backup and restore tooling, see [backend/BACKUPS.md](backend/BACKUPS.md).

## Repository structure

```text
backend/
  prisma/       Database schema and migrations
  src/          Express application, domain modules and tests
  BACKUPS.md    Backup and restore documentation
frontend/
  src/          React pages, components, sales and API integration
  public/       Static assets
```

## Project status

The project is a work in progress. Current priorities include refining inventory and purchasing approvals, billing, access controls, and preparing a reliable deployment. No production deployment is advertised here. Future iterations can expand reporting, automation and operational workflows after validation.

**Data safety:** Use synthetic records in demonstrations and screenshots. Never include real customer or supplier data, credentials, private invoices or stock figures in public issues, commits or documentation.

# Salary Reconciliation PWA

Installable, offline-ready Form 16, AIS/TIS, and payslip reconciliation for
Android and desktop browsers.

## Privacy

PDF parsing and reconciliation run in the browser. Selected financial documents
and extracted values are not uploaded to an application server.

## Development

```bash
npm install
npm run dev
```

## Production build

```bash
npm ci
npm run build
```

GitHub Actions publishes `dist/` to GitHub Pages after each push to `main`.

# Vishwakarma workshop desk

Run `npm install` and `npm run tauri dev` from this directory. Open the Tauri window for access to the local SQLite books. Workspace setup and document types are saved locally; startup upgrades the existing database in place.

## Checks

- `npm run check` and `npm run build` check the frontend.
- `cargo test --manifest-path src-tauri/Cargo.toml --lib` checks the native challan transaction with temporary SQLite records.
- With `npm run dev` serving the frontend, run `npx playwright install chromium --only-shell` then `npx playwright test`. The UI smoke tests use their own in-memory database; they do not write to the workshop books.

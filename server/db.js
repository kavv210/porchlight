const Database = require('better-sqlite3');
const path = require('node:path');
const fs = require('node:fs');

// Use Render's persistent disk when deployed.
// Otherwise, save the database inside the server folder.
const databasePath = path.resolve(
  process.env.DB_PATH || path.join(__dirname, 'accesslens.db')
);

// Make sure the database folder exists.
fs.mkdirSync(path.dirname(databasePath), { recursive: true });

// Open or create the database.
const db = new Database(databasePath);

// Improve database reliability.
db.pragma('journal_mode = WAL');

// Create the scans table.
db.exec(`
  CREATE TABLE IF NOT EXISTS scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    website TEXT NOT NULL,
    scanned_at TEXT DEFAULT CURRENT_TIMESTAMP,
    summary_json TEXT NOT NULL,
    violations_json TEXT NOT NULL
  )
`);

// Save a completed scan.
function saveScan(website, summary, violations) {
  const statement = db.prepare(`
    INSERT INTO scans (website, summary_json, violations_json)
    VALUES (?, ?, ?)
  `);

  const result = statement.run(
    website,
    JSON.stringify(summary),
    JSON.stringify(violations)
  );

  return result.lastInsertRowid;
}

// Get all previous scans.
function getScanHistory() {
  const scans = db.prepare(`
    SELECT * FROM scans
    ORDER BY id DESC
  `).all();

  return scans.map((scan) => ({
    id: scan.id,
    website: scan.website,
    scannedAt: scan.scanned_at,
    summary: JSON.parse(scan.summary_json),
    violations: JSON.parse(scan.violations_json)
  }));
}

// Get one previous scan by ID.
function getScanById(id) {
  const scan = db.prepare(`
    SELECT * FROM scans WHERE id = ?
  `).get(id);

  if (!scan) {
    return null;
  }

  return {
    id: scan.id,
    website: scan.website,
    scannedAt: scan.scanned_at,
    summary: JSON.parse(scan.summary_json),
    violations: JSON.parse(scan.violations_json)
  };
}

// Delete all saved audit rows. The table and its ID sequence remain intact.
function clearScanHistory() {
  return db.prepare('DELETE FROM scans').run().changes;
}

// Export database functions.
module.exports = {
  db,
  saveScan,
  getScanHistory,
  getScanById,
  clearScanHistory
};

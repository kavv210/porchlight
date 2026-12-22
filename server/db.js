
const Database = require('better-sqlite3');
const path = require('node:path');

// Create or open the AccessLens database.
// The database file will be saved inside the server folder.
const db = new Database(path.join(__dirname, 'accesslens.db'));

// Create a table to store previous website scans.
db.exec(`
  CREATE TABLE IF NOT EXISTS scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    website TEXT NOT NULL,
    scanned_at TEXT DEFAULT CURRENT_TIMESTAMP,
    summary_json TEXT NOT NULL,
    violations_json TEXT NOT NULL
  )
`);

// Save a completed scan in the database.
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

// Get the most recent scans.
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

// Get one previous scan using its ID.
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

// Make these functions available to server.js.
module.exports = {
  db,
  saveScan,
  getScanHistory,
  getScanById
};

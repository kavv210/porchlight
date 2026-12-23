
// ==========================================
// PORCHLIGHT DATABASE
// SQLite + better-sqlite3
// ==========================================


// SECTION 1: IMPORT REQUIRED TOOLS

const Database = require('better-sqlite3');
const path = require('node:path');
const fs = require('node:fs');


// SECTION 2: CONFIGURE DATABASE LOCATION

// Use Render's persistent disk when deployed.
// Otherwise, use the existing local database.

const databasePath = path.resolve(
    process.env.DB_PATH ||
    path.join(__dirname, 'accesslens.db')
);

// Make sure the database folder exists.

fs.mkdirSync(
    path.dirname(databasePath),
    { recursive: true }
);


// SECTION 3: OPEN THE DATABASE

const db = new Database(databasePath);

// Improve database reliability.

db.pragma('journal_mode = WAL');


// SECTION 4: CREATE THE SCANS TABLE

db.exec(`
    CREATE TABLE IF NOT EXISTS scans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        website TEXT NOT NULL,
        scanned_at TEXT DEFAULT CURRENT_TIMESTAMP,
        summary_json TEXT NOT NULL,
        violations_json TEXT NOT NULL
    )
`);


// SECTION 5: SAVE A COMPLETED SCAN

function saveScan(website, summary, violations) {
    const statement = db.prepare(`
        INSERT INTO scans (
            website,
            summary_json,
            violations_json
        )
        VALUES (?, ?, ?)
    `);

    const result = statement.run(
        website,
        JSON.stringify(summary),
        JSON.stringify(violations)
    );

    return result.lastInsertRowid;
}


// SECTION 6: RETRIEVE ALL PREVIOUS SCANS

function getScanHistory() {
    const scans = db.prepare(`
        SELECT * FROM scans
        ORDER BY id DESC
    `).all();

    return scans.map(scan => ({
        id: scan.id,
        website: scan.website,
        scannedAt: scan.scanned_at,
        summary: JSON.parse(scan.summary_json),
        violations: JSON.parse(scan.violations_json)
    }));
}


// SECTION 7: RETRIEVE ONE SPECIFIC SCAN

function getScanById(id) {
    const scan = db.prepare(`
        SELECT * FROM scans
        WHERE id = ?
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


// SECTION 8: EXPORT DATABASE FUNCTIONS

module.exports = {
    db,
    saveScan,
    getScanHistory,
    getScanById
};

const Database = require('better-sqlite3');
const path = require('node:path');
const fs = require('node:fs');

// Keep the existing SQLite database and optional Render disk location.
const databasePath = path.resolve(
    process.env.DB_PATH || path.join(__dirname, 'accesslens.db')
);
fs.mkdirSync(path.dirname(databasePath), { recursive: true });
const db = new Database(databasePath);
db.pragma('journal_mode = WAL');

// A browser is identified by the hash of a random, server-issued cookie.
// Legacy rows have no owner, so they are never returned to a visitor.
db.exec(`
    CREATE TABLE IF NOT EXISTS scans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        website TEXT NOT NULL,
        scanned_at TEXT DEFAULT CURRENT_TIMESTAMP,
        summary_json TEXT NOT NULL,
        violations_json TEXT NOT NULL,
        owner_hash TEXT
    );
    CREATE TABLE IF NOT EXISTS browser_sessions (
        owner_hash TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL
    );
`);

// Safely upgrade an existing database without deleting old audits.
const columns = db.prepare('PRAGMA table_info(scans)').all();
if (!columns.some(column => column.name === 'owner_hash')) {
    db.exec('ALTER TABLE scans ADD COLUMN owner_hash TEXT');
}
db.exec('CREATE INDEX IF NOT EXISTS scans_owner_id ON scans (owner_hash, id)');

// Refuse unscoped operations, even if a caller forgets the owner argument.
function validateOwner(ownerHash) {
    if (typeof ownerHash !== 'string' || !/^[a-f0-9]{64}$/.test(ownerHash)) {
        throw new Error('A valid browser session is required.');
    }
}

function createBrowserSession(ownerHash, expiresAt) {
    validateOwner(ownerHash);
    db.prepare(
        'INSERT INTO browser_sessions (owner_hash, expires_at) VALUES (?, ?)'
    ).run(ownerHash, expiresAt);
}

function hasBrowserSession(ownerHash) {
    validateOwner(ownerHash);
    return !!db.prepare(
        'SELECT owner_hash FROM browser_sessions WHERE owner_hash = ? AND expires_at > ?'
    ).get(ownerHash, Date.now());
}

function renewBrowserSession(ownerHash, expiresAt) {
    validateOwner(ownerHash);
    db.prepare(
        'UPDATE browser_sessions SET expires_at = ? WHERE owner_hash = ? AND expires_at > ?'
    ).run(expiresAt, ownerHash, Date.now());
}

// Every read, write and delete is scoped to the same browser owner.
function saveScan(ownerHash, website, summary, violations) {
    validateOwner(ownerHash);
    const result = db.prepare(`
        INSERT INTO scans (owner_hash, website, summary_json, violations_json)
        VALUES (?, ?, ?, ?)
    `).run(ownerHash, website, JSON.stringify(summary), JSON.stringify(violations));
    return result.lastInsertRowid;
}

function formatScan(scan) {
    return {
        id: scan.id,
        website: scan.website,
        scannedAt: scan.scanned_at,
        summary: JSON.parse(scan.summary_json),
        violations: JSON.parse(scan.violations_json)
    };
}

function getScanHistory(ownerHash) {
    validateOwner(ownerHash);
    return db.prepare(`
        SELECT * FROM scans WHERE owner_hash = ? ORDER BY id DESC
    `).all(ownerHash).map(formatScan);
}

function getScanById(ownerHash, id) {
    validateOwner(ownerHash);
    const scan = db.prepare(`
        SELECT * FROM scans WHERE owner_hash = ? AND id = ?
    `).get(ownerHash, id);
    return scan ? formatScan(scan) : null;
}

function clearScanHistory(ownerHash) {
    validateOwner(ownerHash);
    return db.prepare('DELETE FROM scans WHERE owner_hash = ?').run(ownerHash).changes;
}

module.exports = {
    db,
    createBrowserSession,
    hasBrowserSession,
    renewBrowserSession,
    saveScan,
    getScanHistory,
    getScanById,
    clearScanHistory
};

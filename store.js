// BunnyKeys - tiny JSON settings store (main process)
const path = require('path');
const fs = require('fs');
const { app } = require('electron');

const file = () => path.join(app.getPath('userData'), 'bunnykeys-settings.json');

function load() {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch (e) {
    return {};
  }
}

function save(data) {
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), JSON.stringify(data, null, 2), 'utf8');
  } catch (e) { /* ignore */ }
}

module.exports = { store: { load, save } };

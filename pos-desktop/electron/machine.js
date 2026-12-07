/**
 * A stable id for this computer, so a licence code only works where it was issued. It is read
 * from the operating system, never from the database, so restoring a backup on another computer
 * does not carry the licence with it.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function fromWindows() {
  // /reg:64 reads the 64-bit registry even from the 32-bit build, where MachineGuid lives.
  const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5000,
  });
  return out.match(/MachineGuid\s+REG_SZ\s+([\w-]+)/i)?.[1];
}

function fromMac() {
  const out = execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 5000 });
  return out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/)?.[1];
}

function fromLinux() {
  return fs.readFileSync('/etc/machine-id', 'utf8').trim();
}

/**
 * @param {string} fallbackDir - where to keep a made-up id if the system has none (not the database folder's backups)
 */
function getMachineId(fallbackDir) {
  try {
    const id = process.platform === 'win32' ? fromWindows() : process.platform === 'darwin' ? fromMac() : fromLinux();
    if (id) return id;
  } catch {
    // Fall through to the saved id.
  }
  const file = path.join(fallbackDir, 'machine-id');
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    const id = crypto.randomUUID();
    fs.mkdirSync(fallbackDir, { recursive: true });
    fs.writeFileSync(file, id);
    return id;
  }
}

module.exports = { getMachineId };

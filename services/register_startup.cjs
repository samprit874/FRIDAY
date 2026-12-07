'use strict';

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || 'C:\\Users\\ASUS', 'AppData', 'Roaming');
const startupDir = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const shortcutPath = path.join(startupDir, 'FRIDAY-BackgroundBridge.lnk');

const servicesDir = __dirname;
const vbsScriptPath = path.join(servicesDir, 'start_daemon_silent.vbs');
const iconPath = path.join(servicesDir, '..', 'resources', 'app', 'assets', 'icon.ico');

function registerStartup() {
  if (!fs.existsSync(vbsScriptPath)) {
    throw new Error(`Silent launcher script not found at ${vbsScriptPath}`);
  }

  const vbsContent = `
Set oWS = WScript.CreateObject("WScript.Shell")
sLinkFile = "${shortcutPath.replace(/\\/g, '\\\\')}"
Set oLink = oWS.CreateShortcut(sLinkFile)
oLink.TargetPath = "wscript.exe"
oLink.Arguments = """${vbsScriptPath.replace(/\\/g, '\\\\')}"""
oLink.WorkingDirectory = "${servicesDir.replace(/\\/g, '\\\\')}"
${fs.existsSync(iconPath) ? `oLink.IconLocation = "${iconPath.replace(/\\/g, '\\\\')},0"` : ''}
oLink.Description = "FRIDAY Background Online & Call Bridge"
oLink.Save
`;

  const tempVbs = path.join(servicesDir, 'temp_create_shortcut.vbs');
  fs.writeFileSync(tempVbs, vbsContent, 'utf8');

  try {
    execSync(`cscript //nologo "${tempVbs}"`);
    console.log('[Startup] ✅ Registered FRIDAY Background Bridge in Windows Startup folder:');
    console.log(`          ${shortcutPath}`);
    return true;
  } finally {
    try { fs.unlinkSync(tempVbs); } catch {}
  }
}

function unregisterStartup() {
  if (fs.existsSync(shortcutPath)) {
    fs.unlinkSync(shortcutPath);
    console.log('[Startup] 🗑️ Removed FRIDAY Background Bridge from Windows Startup folder.');
    return true;
  }
  return false;
}

function isRegistered() {
  return fs.existsSync(shortcutPath);
}

if (require.main === module) {
  const arg = process.argv[2];
  if (arg === '--unregister' || arg === 'remove') {
    unregisterStartup();
  } else if (arg === '--status') {
    console.log('Registered in Startup:', isRegistered());
  } else {
    registerStartup();
  }
}

module.exports = {
  registerStartup,
  unregisterStartup,
  isRegistered,
  shortcutPath
};

/* ===========================================================================
 * FRIDAY — Unified Windows Application Launcher & Registry
 * ---------------------------------------------------------------------------
 * Provides deterministic, high-speed resolution, alias matching, and robust
 * execution for all installed applications on Windows (Store/UWP, Win32, and
 * shell:AppsFolder items).
 * ========================================================================= */

'use strict';

const { execFile, execSync, spawn, exec } = require('child_process');
const path = require('path');
const fs = require('fs');

const BIN_DIR = path.join(__dirname, '..', 'bin');
const FAST_WINDOW = path.join(BIN_DIR, 'FastWindow.exe');
const FAST_PROCESS = path.join(BIN_DIR, 'FastProcess.exe');
let notepadService = null;
try {
  notepadService = require('./notepad_service.cjs');
} catch (_) {}


// --- Static Database of System Applications (from shell:AppsFolder) ---
const APP_REGISTRY = [
  {
    name: 'Adobe Creative Cloud',
    appId: 'Adobe.CreativeCloud',
    processName: 'Creative Cloud',
    aliases: ['adobe creative cloud', 'creative cloud', 'acc', 'adobe cc', 'adobe cloud']
  },
  {
    name: 'Adobe Lightroom',
    appId: '{6D809377-6AF0-444B-8957-A3773F02200E}\\Adobe\\Adobe Lightroom CC\\lightroom.exe',
    processName: 'lightroom',
    targetPath: 'C:\\Program Files\\Adobe\\Adobe Lightroom CC\\lightroom.exe',
    aliases: ['adobe lightroom', 'lightroom', 'light room', 'lr', 'adobe lr']
  },
  {
    name: 'Adobe Photoshop 2026',
    appId: '{6D809377-6AF0-444B-8957-A3773F02200E}\\Adobe\\Adobe Photoshop 2026\\Photoshop.exe',
    processName: 'Photoshop',
    targetPath: 'C:\\Program Files\\Adobe\\Adobe Photoshop 2026\\Photoshop.exe',
    aliases: ['adobe photoshop 2026', 'adobe photoshop', 'photoshop', 'photo shop', 'ps', 'adobe ps']
  },
  {
    name: 'Antigravity IDE',
    appId: 'Google.AntigravityIDE',
    processName: 'Antigravity IDE',
    aliases: ['antigravity ide', 'antigravity', 'anti-gravity', 'agy', 'google antigravity', 'antigravity air', 'antigravity app']
  },
  {
    name: 'Aow Tools',
    appId: '7061touchwp.AowTools_m9vp3t2f55f5t!App',
    processName: 'AowTools',
    aliases: ['aow tools', 'aow', 'aow tool']
  },
  {
    name: 'ASUS GlideX',
    appId: 'B9ECED6F.Glidex_qmba6cd70vzyy!App',
    processName: 'GlideX',
    aliases: ['asus glidex', 'glidex', 'glide x']
  },
  {
    name: 'Authenticator App · 2FA',
    appId: 'FirstOrder.AI.AuthenticatorApp_8vmr2j06510pw!authenticator',
    processName: 'AuthenticatorApp',
    aliases: ['authenticator app 2fa', 'authenticator app', 'authenticator', '2fa', '2fa app', 'totp']
  },
  {
    name: 'Brave',
    appId: 'Brave.2OEKM6DTFEJAAMIVU5AXZGCXM4',
    processName: 'brave',
    aliases: ['brave', 'brave browser', 'browser', 'default browser']
  },
  {
    name: 'Calculator',
    appId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App',
    processName: 'CalculatorApp',
    aliases: ['calculator', 'calc', 'windows calculator']
  },
  {
    name: 'Calendar',
    appId: 'microsoft.windowscommunicationsapps_8wekyb3d8bbwe!microsoft.windowslive.calendar',
    processName: 'HxCalendarApp',
    aliases: ['calendar', 'calender', 'windows calendar', 'calendar app']
  },
  {
    name: 'Camera',
    appId: 'Microsoft.WindowsCamera_8wekyb3d8bbwe!App',
    processName: 'WindowsCamera',
    aliases: ['camera', 'webcam', 'windows camera']
  },
  {
    name: 'Canva',
    appId: 'com.canva.CanvaDesktop',
    processName: 'Canva',
    aliases: ['canva', 'canva desktop', 'canva app']
  },
  {
    name: 'ChatGPT',
    appId: 'OpenAI.Codex_2p2nqsd0c76g0!App',
    processName: 'ChatGPT',
    aliases: ['chatgpt', 'chat gpt', 'openai', 'gpt', 'chatgpt desktop', 'chatgpt app']
  },
  {
    name: 'Claude',
    appId: 'Claude_pzs8sxrjxfjjc!Claude',
    processName: 'Claude',
    aliases: ['claude', 'claude desktop', 'claude app', 'anthropic', 'anthropic claude']
  },
  {
    name: 'Click to Do',
    appId: 'MicrosoftWindows.Client.CoreAI_cw5n1h2txyewy!ClickToDoApp',
    processName: 'ClickToDo',
    aliases: ['click to do', 'clicktodo']
  },
  {
    name: 'Command Palette',
    appId: 'Microsoft.CommandPalette_8wekyb3d8bbwe!App',
    processName: 'CommandPalette',
    aliases: ['command palette', 'cmd palette']
  },
  {
    name: 'Discord',
    appId: 'com.squirrel.Discord.Discord',
    processName: 'Discord',
    aliases: ['discord', 'discord app']
  },
  {
    name: 'EvoFox Blaze Gaming Mouse',
    appId: 'D:\\EvoFox Blaze Gaming Mouse\\Evofox.exe',
    processName: 'Evofox',
    targetPath: 'D:\\EvoFox Blaze Gaming Mouse\\Evofox.exe',
    aliases: ['evofox blaze gaming mouse', 'evofox', 'evofox mouse', 'gaming mouse', 'evofox blaze', 'blaze mouse']
  },
  {
    name: 'FRIDAY',
    appId: 'D:\\testing\\FRIDAY\\FRIDAY.exe',
    processName: 'FRIDAY',
    targetPath: 'D:\\testing\\FRIDAY\\FRIDAY.exe',
    aliases: ['friday']
  },
  {
    name: 'Get Help',
    appId: 'Microsoft.GetHelp_8wekyb3d8bbwe!App',
    processName: 'GetHelp',
    aliases: ['get help', 'help app']
  },
  {
    name: 'Get Started',
    appId: 'MicrosoftWindows.Client.CBS_cw5n1h2txyewy!WebExperienceHost',
    processName: 'WebExperienceHost',
    aliases: ['get started', 'tips']
  },
  {
    name: 'Git Bash',
    appId: 'Microsoft.AutoGenerated.{0FDD9C6B-656B-0F1F-AB08-B1CDBB7067B3}',
    processName: 'mintty',
    aliases: ['git bash', 'bash', 'git terminal']
  },
  {
    name: 'Git CMD',
    appId: 'Microsoft.AutoGenerated.{29591C0F-7C09-B655-C0EB-8544FCA7D1DE}',
    processName: 'cmd',
    aliases: ['git cmd', 'git command prompt']
  },
  {
    name: 'Git FAQs (Frequently Asked Questions)',
    appId: 'https://gitforwindows.org/faq',
    processName: '',
    aliases: ['git faqs', 'git faq']
  },
  {
    name: 'Git GUI',
    appId: '{6D809377-6AF0-444B-8957-A3773F02200E}\\Git\\cmd\\git-gui.exe',
    processName: 'git-gui',
    targetPath: 'C:\\Program Files\\Git\\cmd\\git-gui.exe',
    aliases: ['git gui']
  },
  {
    name: 'Git Release Notes',
    appId: '{6D809377-6AF0-444B-8957-A3773F02200E}\\Git\\ReleaseNotes.html',
    processName: '',
    aliases: ['git release notes']
  },
  {
    name: 'Google Chrome',
    appId: 'Chrome',
    processName: 'chrome',
    aliases: ['google chrome', 'chrome', 'chrome browser']
  },
  {
    name: 'Instagram',
    appId: 'Brave._crx_akpamiohjfcnimfljfndmaldlcfphjmp',
    processName: 'brave',
    targetPath: path.join(process.env.APPDATA || 'C:\\Users\\ASUS\\AppData\\Roaming', 'Microsoft\\Windows\\Start Menu\\Programs\\Brave Apps\\Instagram.lnk'),
    aliases: ['instagram', 'insta', 'ig', 'instagram app', 'instagram desktop', 'insta app', 'instagram brave', 'instagram pwa', 'instagram brave browser', 'instagram from brave browser', 'instagram from brave', 'open instagram']
  },
  {
    name: 'Lively Wallpaper',
    appId: '12030rocksdanister.LivelyWallpaper_97hta09mmv6hy!App',
    processName: 'Lively',
    aliases: ['lively wallpaper', 'lively', 'wallpaper app', 'live wallpaper']
  },
  {
    name: 'Mail',
    appId: 'microsoft.windowscommunicationsapps_8wekyb3d8bbwe!microsoft.windowslive.mail',
    processName: 'HxOutlook',
    aliases: ['mail', 'windows mail', 'email app']
  },
  {
    name: 'Media Player',
    appId: 'Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic',
    processName: 'Microsoft.Media.Player',
    aliases: ['media player', 'windows media player', 'music player', 'zune']
  },
  {
    name: 'Microsoft Defender',
    appId: 'Microsoft.6365217CE6EB4_8wekyb3d8bbwe!App',
    processName: 'MSAscHost',
    aliases: ['microsoft defender', 'defender', 'windows defender']
  },
  {
    name: 'Microsoft Store',
    appId: 'Microsoft.WindowsStore_8wekyb3d8bbwe!App',
    processName: 'WinStore.App',
    aliases: ['microsoft store', 'store', 'windows store', 'app store']
  },
  {
    name: 'MSI App Player',
    appId: 'MSI.AppPlayer.Launcher',
    processName: 'HD-Player',
    aliases: ['msi app player', 'msi player', 'bluestacks', 'android emulator', 'emulator']
  },
  {
    name: 'MSI App Player Engine',
    appId: 'BlueStacks_msi5',
    processName: 'HD-Player',
    aliases: ['msi app player engine', 'msi engine', 'bluestacks engine']
  },
  {
    name: 'MyASUS',
    appId: 'B9ECED6F.ASUSPCAssistant_qmba6cd70vzyy!App',
    processName: 'MyASUS',
    aliases: ['myasus', 'my asus', 'asus assistant']
  },
  {
    name: 'Notepad',
    appId: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App',
    processName: 'Notepad',
    aliases: ['notepad', 'notes', 'text editor', 'windows notepad']
  },
  {
    name: 'OneDrive',
    appId: 'Microsoft.SkyDrive.Desktop',
    processName: 'OneDrive',
    aliases: ['onedrive', 'one drive']
  },
  {
    name: 'Paint',
    appId: 'Microsoft.Paint_8wekyb3d8bbwe!App',
    processName: 'mspaint',
    aliases: ['paint', 'mspaint', 'ms paint', 'drawing app']
  },
  {
    name: 'PC Manager',
    appId: 'Microsoft.MicrosoftPCManager_8wekyb3d8bbwe!App',
    processName: 'MSPCManager',
    aliases: ['pc manager', 'microsoft pc manager']
  },
  {
    name: 'Phone Link',
    appId: 'Microsoft.YourPhone_8wekyb3d8bbwe!App',
    processName: 'PhoneExperienceHost',
    aliases: ['phone link', 'your phone', 'phone link app']
  },
  {
    name: 'Photos',
    appId: 'Microsoft.Windows.Photos_8wekyb3d8bbwe!App',
    processName: 'PhotosApp',
    aliases: ['photos', 'photo viewer', 'windows photos', 'pictures']
  },
  {
    name: 'PowerShell',
    appId: 'Microsoft.PowerShell_8wekyb3d8bbwe!App',
    processName: 'pwsh',
    aliases: ['powershell', 'powershell 7', 'pwsh']
  },
  {
    name: 'Proton VPN',
    appId: '{6D809377-6AF0-444B-8957-A3773F02200E}\\Proton\\VPN\\ProtonVPN.Launcher.exe',
    processName: 'ProtonVPN',
    targetPath: 'C:\\Program Files\\Proton\\VPN\\ProtonVPN.Launcher.exe',
    aliases: ['proton vpn', 'proton', 'vpn', 'protonvpn']
  },
  {
    name: 'Quick Share',
    appId: 'NearbyShare_21hpf16v5xp10!NearbyShare',
    processName: 'NearbyShare',
    aliases: ['quick share', 'nearby share', 'google nearby share']
  },
  {
    name: 'Realtek Audio Console',
    appId: 'RealtekSemiconductorCorp.RealtekAudioControl_dt26b99r8h8gj!App',
    processName: 'RtkUWP',
    aliases: ['realtek audio console', 'realtek', 'realtek audio', 'audio console']
  },
  {
    name: 'Roblox',
    appId: 'ROBLOXCorporation.RobloxGDK_55nm5eh3cm0pr!Game',
    processName: 'RobloxPlayerBeta',
    aliases: ['roblox', 'roblox player', 'roblox game']
  },
  {
    name: 'Settings',
    appId: 'windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel',
    processName: 'SystemSettings',
    aliases: ['settings', 'windows settings', 'pc settings', 'control panel', 'system settings']
  },
  {
    name: 'Snapchat',
    appId: 'SnapInc.Snapchat_k1zn018256b8e!App',
    processName: 'Snapchat',
    aliases: ['snapchat', 'snap', 'snapchat app']
  },
  {
    name: 'Snipping Tool',
    appId: 'Microsoft.ScreenSketch_8wekyb3d8bbwe!App',
    processName: 'SnippingTool',
    aliases: ['snipping tool', 'snip', 'screen sketch', 'screenshot app']
  },
  {
    name: 'Sound Recorder',
    appId: 'Microsoft.WindowsSoundRecorder_8wekyb3d8bbwe!App',
    processName: 'SoundRec',
    aliases: ['sound recorder', 'voice recorder', 'audio recorder', 'recorder']
  },
  {
    name: 'sparkle',
    appId: 'com.parcoil.sparkle',
    processName: 'sparkle',
    aliases: ['sparkle']
  },
  {
    name: 'Spotify',
    appId: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify',
    processName: 'Spotify',
    aliases: ['spotify', 'spotify music']
  },
  {
    name: 'Telegram',
    appId: path.join(process.env.LOCALAPPDATA || 'C:\\Users\\ASUS\\AppData\\Local', 'Telegram Desktop', 'Telegram.exe'),
    processName: 'Telegram',
    targetPath: path.join(process.env.LOCALAPPDATA || 'C:\\Users\\ASUS\\AppData\\Local', 'Telegram Desktop', 'Telegram.exe'),
    aliases: ['telegram', 'telegram desktop', 'tg', 'telegram app', 'telegram messenger']
  },
  {
    name: 'Terminal',
    appId: 'Microsoft.WindowsTerminal_8wekyb3d8bbwe!App',
    processName: 'WindowsTerminal',
    aliases: ['terminal', 'windows terminal', 'wt', 'cmd', 'command prompt', 'prompt']
  },
  {
    name: 'Unigram',
    appId: '38833FF26BA1D.UnigramPreview_g9c9v27vpyspw!App',
    processName: 'Unigram',
    aliases: ['unigram', 'unigram telegram']
  },
  {
    name: 'Visual Studio Code',
    appId: 'Microsoft.VisualStudioCode',
    processName: 'Code',
    aliases: ['visual studio code', 'vs code', 'vscode', 'code', 'vs', 'codecmd']
  },
  {
    name: 'WhatsApp',
    appId: '5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App',
    processName: 'WhatsApp',
    aliases: ['whatsapp', 'whatsapp desktop', 'whatsapp app', 'wa']
  },
  {
    name: 'WhatsApp Beta',
    appId: '5319275A.51895FA4EA97F_cv1g1gvanyjgm!App',
    processName: 'WhatsApp',
    aliases: ['whatsapp beta', 'wa beta']
  },
  {
    name: 'Windows Backup',
    appId: 'MicrosoftWindows.Client.CBS_cw5n1h2txyewy!WindowsBackup',
    processName: 'WindowsBackup',
    aliases: ['windows backup', 'backup']
  },
  {
    name: 'Windows PowerShell ISE',
    appId: '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\PowerShell_ISE.exe',
    processName: 'PowerShell_ISE',
    targetPath: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\PowerShell_ISE.exe',
    aliases: ['windows powershell ise', 'powershell ise', 'ise']
  },
  {
    name: 'Windows PowerShell ISE (x86)',
    appId: '{D65231B0-B2F1-4857-A4CE-A8E7C6EA7D27}\\WindowsPowerShell\\v1.0\\PowerShell_ISE.exe',
    processName: 'PowerShell_ISE',
    targetPath: 'C:\\Windows\\SysWOW64\\WindowsPowerShell\\v1.0\\PowerShell_ISE.exe',
    aliases: ['powershell ise x86', 'ise x86']
  },
  {
    name: 'Windows Security',
    appId: 'Microsoft.SecHealthUI_8wekyb3d8bbwe!SecHealthUI',
    processName: 'SecHealthUI',
    aliases: ['windows security', 'security center', 'security']
  }
];

// In-memory cache for dynamic Get-StartApps queries
let dynamicAppsCache = null;
let lastDynamicScanTime = 0;
const DYNAMIC_CACHE_TTL_MS = 60 * 1000; // 1 minute

function normalizeString(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Resolves any user query into an application entry.
 * Checks:
 * 1. Alias lookup (exact match on normalized key)
 * 2. Exact match against official app names
 * 3. Substring / Token matches
 * 4. Dynamic Get-StartApps lookup
 */
function resolveApplication(query) {
  if (!query || typeof query !== 'string') return null;
  const raw = query.trim();
  const lower = raw.toLowerCase();
  const normalized = normalizeString(raw);
  if (!normalized) return null;

  // 1. Alias match
  for (const app of APP_REGISTRY) {
    if (app.aliases.some(alias => normalizeString(alias) === normalized)) {
      return app;
    }
  }

  // 2. Exact normalized name match
  for (const app of APP_REGISTRY) {
    if (normalizeString(app.name) === normalized) {
      return app;
    }
  }

  // 3. Containment / word boundary match
  // Prefer longer name matches to avoid false positives (e.g. 'ps' matching 'powershell')
  const candidates = [];
  for (const app of APP_REGISTRY) {
    const appNorm = normalizeString(app.name);
    if (appNorm.includes(normalized) || normalized.includes(appNorm)) {
      candidates.push(app);
      continue;
    }
    for (const alias of app.aliases) {
      const aliasNorm = normalizeString(alias);
      if (aliasNorm.length >= 3 && (aliasNorm.includes(normalized) || normalized.includes(aliasNorm))) {
        candidates.push(app);
        break;
      }
    }
  }
  if (candidates.length > 0) {
    // Return candidate whose name length is closest to the query
    candidates.sort((a, b) => Math.abs(a.name.length - raw.length) - Math.abs(b.name.length - raw.length));
    return candidates[0];
  }

  // 4. Dynamic Get-StartApps scan
  const dynamicApps = getDynamicApps();
  const dynMatch = dynamicApps.find(a => normalizeString(a.name) === normalized || normalizeString(a.name).includes(normalized));
  if (dynMatch) {
    return {
      name: dynMatch.name,
      appId: dynMatch.appId,
      processName: dynMatch.name.split(' ')[0],
      aliases: [dynMatch.name.toLowerCase()]
    };
  }

  return null;
}

function getDynamicApps() {
  const now = Date.now();
  if (dynamicAppsCache && now - lastDynamicScanTime < DYNAMIC_CACHE_TTL_MS) {
    return dynamicAppsCache;
  }
  try {
    const ps = `Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress`;
    const out = execSync(`powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "${ps}"`, {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true
    });
    const parsed = JSON.parse(out);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    dynamicAppsCache = list.map(item => ({ name: item.Name, appId: item.AppID }));
    lastDynamicScanTime = now;
    return dynamicAppsCache;
  } catch (err) {
    return [];
  }
}

// Dynamic shortcut index (.lnk and .exe resolver)
let shortcutCache = null;
let lastShortcutScan = 0;

function getStartMenuShortcut(appName, processName) {
  const now = Date.now();
  if (!shortcutCache || now - lastShortcutScan > 60000) {
    shortcutCache = new Map();
    const scanDirs = [
      path.join(process.env.APPDATA || 'C:\\Users\\ASUS\\AppData\\Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      path.join(process.env.LOCALAPPDATA || 'C:\\Users\\ASUS\\AppData\\Local', 'Programs')
    ];
    function _walk(dir) {
      if (!fs.existsSync(dir)) return;
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const ent of entries) {
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            _walk(full);
          } else if (ent.isFile() && (ent.name.toLowerCase().endsWith('.lnk') || ent.name.toLowerCase().endsWith('.exe'))) {
            const base = ent.name.replace(/\.(lnk|exe)$/i, '').toLowerCase().replace(/[\s._-]+/g, '');
            if (!shortcutCache.has(base) || ent.name.toLowerCase().endsWith('.lnk')) {
              shortcutCache.set(base, full);
            }
          }
        }
      } catch (_) {}
    }
    for (const dir of scanDirs) _walk(dir);
    lastShortcutScan = now;
  }

  const queryKeys = [appName, processName]
    .filter(Boolean)
    .map(k => String(k).toLowerCase().replace(/[\s._-]+/g, ''));

  for (const qk of queryKeys) {
    if (shortcutCache.has(qk)) return shortcutCache.get(qk);
    for (const [key, val] of shortcutCache.entries()) {
      if (key.includes(qk) || qk.includes(key)) {
        return val;
      }
    }
  }
  return null;
}

/**
 * Returns arguments required for launching Brave / Chrome PWAs with remote debugging enabled.
 */
function getBraveLaunchArgs(extraArgs = []) {
  const base = ['--remote-debugging-port=9222'];
  const extra = Array.isArray(extraArgs) ? extraArgs : (extraArgs ? [extraArgs] : []);
  return [...base, ...extra];
}

/**
 * Universal application launcher for Windows.
 * Handles Antigravity IDE, Spotify, UWP, and standard Win32 applications.
 */
function launchApplication(appOrName) {
  return new Promise((resolve) => {
    let app = typeof appOrName === 'object' && appOrName !== null ? appOrName : resolveApplication(appOrName);

    // Fallback if not resolved: create a synthetic entry from the input string
    if (!app) {
      const rawName = String(appOrName || '').trim();
      if (!rawName) {
        return resolve({ ok: false, error: 'No application specified.' });
      }
      app = {
        name: rawName,
        appId: rawName,
        processName: rawName.split(' ')[0],
        aliases: []
      };
    }

    const appName = app.name;
    const appId = app.appId || '';
    const processName = app.processName || '';
    const targetPath = app.targetPath || '';
    const norm = normalizeString(appName);

    // 1. FAST NATIVE FOCUS: If application is already running, bring it directly to foreground in <15ms
    if (fs.existsSync(FAST_WINDOW)) {
      const focusTarget = (norm === 'antigravityide' || norm.includes('antigravity') || norm === 'agy') ? 'Antigravity'
        : (norm === 'visualstudiocode' || norm === 'vscode' || norm === 'code') ? 'Code'
        : (norm.includes('telegram') || norm === 'tg') ? 'Telegram'
        : (norm === 'instagram' || norm.includes('instagram') || norm === 'insta' || norm === 'ig') ? 'Instagram'
        : (norm === 'spotify' || norm.includes('spotify')) ? 'Spotify'
        : (processName || appName);

      execFile(FAST_WINDOW, ['focus', focusTarget], { timeout: 800, windowsHide: true }, (err, stdout) => {
        if (!err && stdout && stdout.trim().startsWith('FOCUSED:')) {
          return resolve({ ok: true, app: appName, result: 'Switched to ' + appName + ' window.' });
        }
        _doFastLaunch();
      });
      return;
    }

    _doFastLaunch();

    function _doFastLaunch() {
      const focusTarget = (norm === 'antigravityide' || norm.includes('antigravity') || norm === 'agy') ? 'Antigravity'
        : (norm === 'visualstudiocode' || norm === 'vscode' || norm === 'code') ? 'Code'
        : (norm.includes('telegram') || norm === 'tg') ? 'Telegram'
        : (norm === 'instagram' || norm.includes('instagram') || norm === 'insta' || norm === 'ig') ? 'Instagram'
        : (norm === 'spotify' || norm.includes('spotify')) ? 'Spotify'
        : (processName || appName);

      // Special Case: Instagram (Brave PWA / installed app)
      if (norm === 'instagram' || norm.includes('instagram') || norm === 'insta' || norm === 'ig') {
        const bravePwaShortcut = path.join(process.env.APPDATA || 'C:\\Users\\ASUS\\AppData\\Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Brave Apps', 'Instagram.lnk');
        const chromeProxy = path.join(process.env.LOCALAPPDATA || 'C:\\Users\\ASUS\\AppData\\Local', 'BraveSoftware', 'Brave-Browser', 'Application', 'chrome_proxy.exe');
        const braveExe = path.join(process.env.LOCALAPPDATA || 'C:\\Users\\ASUS\\AppData\\Local', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe');
        try {
          if (fs.existsSync(chromeProxy)) {
            spawn(chromeProxy, getBraveLaunchArgs(['--profile-directory=Default', '--app-id=akpamiohjfcnimfljfndmaldlcfphjmp']), { detached: true, stdio: 'ignore' }).unref();
          } else if (fs.existsSync(braveExe)) {
            spawn(braveExe, getBraveLaunchArgs(['--profile-directory=Default', '--app-id=akpamiohjfcnimfljfndmaldlcfphjmp']), { detached: true, stdio: 'ignore' }).unref();
          } else if (fs.existsSync(bravePwaShortcut)) {
            spawn('cmd.exe', ['/c', 'start', '', bravePwaShortcut], { detached: true, stdio: 'ignore' }).unref();
          } else {
            spawn('cmd.exe', ['/c', 'start', '', 'https://www.instagram.com'], { detached: true, stdio: 'ignore' }).unref();
          }
          if (fs.existsSync(FAST_WINDOW)) {
            setTimeout(() => {
              execFile(FAST_WINDOW, ['focus', 'Instagram'], { timeout: 800, windowsHide: true }, (err, out) => {
                if (err || !out || !out.includes('FOCUSED:')) {
                  setTimeout(() => {
                    execFile(FAST_WINDOW, ['focus', 'Instagram'], { timeout: 800, windowsHide: true }, () => {});
                  }, 600);
                }
              });
            }, 500);
          }
          return resolve({ ok: true, app: 'Instagram', result: 'Opened Instagram.' });
        } catch (e) {}
      }

      // Special Case: Brave Browser
      if (norm === 'brave' || norm === 'bravebrowser') {
        const braveExe = path.join(process.env.LOCALAPPDATA || 'C:\\Users\\ASUS\\AppData\\Local', 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe');
        try {
          if (fs.existsSync(braveExe)) {
            spawn(braveExe, getBraveLaunchArgs(), { detached: true, stdio: 'ignore' }).unref();
            if (fs.existsSync(FAST_WINDOW)) {
              setTimeout(() => {
                execFile(FAST_WINDOW, ['focus', 'Brave'], { timeout: 800, windowsHide: true }, () => {});
              }, 500);
            }
            return resolve({ ok: true, app: 'Brave', result: 'Opened Brave.' });
          }
        } catch (e) {}
      }

      // Special Case: Spotify (always open visibly and bring to focus)
      if (norm === 'spotify' || norm.includes('spotify')) {
        try {
          const spotifyLnk = path.join(process.env.APPDATA || 'C:\\Users\\ASUS\\AppData\\Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Spotify.lnk');
          const spotifyExe = path.join(process.env.APPDATA || 'C:\\Users\\ASUS\\AppData\\Roaming', 'Spotify', 'Spotify.exe');
          if (fs.existsSync(spotifyExe)) {
            spawn('cmd.exe', ['/c', 'start', '', spotifyExe], { detached: true, stdio: 'ignore' }).unref();
          } else if (fs.existsSync(spotifyLnk)) {
            spawn('cmd.exe', ['/c', 'start', '', spotifyLnk], { detached: true, stdio: 'ignore' }).unref();
          } else {
            spawn('cmd.exe', ['/c', 'start', '', 'spotify:'], { detached: true, stdio: 'ignore' }).unref();
          }
          if (fs.existsSync(FAST_WINDOW)) {
            setTimeout(() => {
              execFile(FAST_WINDOW, ['focus', 'Spotify'], { timeout: 800, windowsHide: true }, () => {});
            }, 800);
          }
          return resolve({ ok: true, app: 'Spotify', result: 'Opened Spotify.' });
        } catch (e) {}
      }

      // Special Case: Telegram
      if (norm.includes('telegram') || norm === 'tg') {
        try {
          const tgExe = path.join(process.env.LOCALAPPDATA || 'C:\\Users\\ASUS\\AppData\\Local', 'Telegram Desktop', 'Telegram.exe');
          if (fs.existsSync(tgExe)) {
            spawn('cmd.exe', ['/c', 'start', '', tgExe], { detached: true, stdio: 'ignore' }).unref();
          } else {
            spawn('cmd.exe', ['/c', 'start', '', 'tg://'], { detached: true, stdio: 'ignore' }).unref();
          }
          if (fs.existsSync(FAST_WINDOW)) {
            setTimeout(() => {
              execFile(FAST_WINDOW, ['focus', 'Telegram'], { timeout: 800, windowsHide: true }, () => {});
            }, 800);
          }
          return resolve({ ok: true, app: 'Telegram', result: 'Opened Telegram.' });
        } catch (e) {}
      }

      // Special Case: Antigravity IDE
      if (norm === 'antigravityide' || norm.includes('antigravity') || norm === 'agy') {
        try {
          const agyLnk = path.join(process.env.APPDATA || 'C:\\Users\\ASUS\\AppData\\Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Antigravity IDE', 'Antigravity IDE.lnk');
          const agyExe = path.join(process.env.LOCALAPPDATA || 'C:\\Users\\ASUS\\AppData\\Local', 'Programs', 'Antigravity IDE', 'Antigravity IDE.exe');
          if (fs.existsSync(agyExe)) {
            spawn('cmd.exe', ['/c', 'start', '', agyExe], { detached: true, stdio: 'ignore' }).unref();
          } else if (fs.existsSync(agyLnk)) {
            spawn('cmd.exe', ['/c', 'start', '', agyLnk], { detached: true, stdio: 'ignore' }).unref();
          } else {
            spawn('cmd.exe', ['/c', 'start', '', 'shell:AppsFolder\\Google.AntigravityIDE'], { detached: true, stdio: 'ignore' }).unref();
          }
          if (fs.existsSync(FAST_WINDOW)) {
            setTimeout(() => {
              execFile(FAST_WINDOW, ['focus', 'Antigravity'], { timeout: 800, windowsHide: true }, () => {});
            }, 800);
          }
          return resolve({ ok: true, app: 'Antigravity IDE', result: 'Opened Antigravity IDE.' });
        } catch (e) {}
      }

      // Special Case: Visual Studio Code
      if (norm === 'visualstudiocode' || norm === 'vscode' || norm === 'code') {
        try {
          spawn('cmd.exe', ['/c', 'start', '', 'code'], { detached: true, stdio: 'ignore' }).unref();
          if (fs.existsSync(FAST_WINDOW)) {
            setTimeout(() => {
              execFile(FAST_WINDOW, ['focus', 'Code'], { timeout: 800, windowsHide: true }, () => {});
            }, 800);
          }
          return resolve({ ok: true, app: 'Visual Studio Code', result: 'Opened Visual Studio Code.' });
        } catch (e) {}
      }

      // Clean Special Case: Notepad
      if (norm === 'notepad' || norm === 'notes' || norm === 'texteditor' || norm === 'windowsnotepad') {
        if (notepadService) {
          notepadService.launchNotepad().then(async (npRes) => {
            await notepadService.focusNotepad();
            resolve({ ok: npRes.ok !== false, app: 'Notepad', result: 'Opened Notepad.' });
          }).catch(() => {
            resolve({ ok: true, app: 'Notepad', result: 'Opened Notepad.' });
          });
          return;
        }
        try {
          spawn('cmd.exe', ['/c', 'start', '', 'notepad.exe'], { detached: true, stdio: 'ignore' }).unref();
          return resolve({ ok: true, app: 'Notepad', result: 'Opened Notepad.' });
        } catch (e) {}
      }

      // Fast Path A: Executable targetPath exists directly on disk
      if (targetPath && fs.existsSync(targetPath)) {
        try {
          spawn('cmd.exe', ['/c', 'start', '', targetPath], { detached: true, stdio: 'ignore' }).unref();
          if (fs.existsSync(FAST_WINDOW) && focusTarget) {
            setTimeout(() => {
              execFile(FAST_WINDOW, ['focus', focusTarget], { timeout: 800, windowsHide: true }, () => {});
            }, 700);
          }
          return resolve({ ok: true, app: appName, result: 'Opened ' + appName + '.' });
        } catch (e) {}
      }

      // Fast Path B: Start Menu Shortcut (.lnk / .exe) resolved dynamically
      const shortcutPath = getStartMenuShortcut(appName, processName);
      if (shortcutPath && fs.existsSync(shortcutPath)) {
        try {
          spawn('cmd.exe', ['/c', 'start', '', shortcutPath], { detached: true, stdio: 'ignore' }).unref();
          if (fs.existsSync(FAST_WINDOW) && focusTarget) {
            setTimeout(() => {
              execFile(FAST_WINDOW, ['focus', focusTarget], { timeout: 800, windowsHide: true }, () => {});
            }, 700);
          }
          return resolve({ ok: true, app: appName, result: 'Opened ' + appName + '.' });
        } catch (e) {}
      }

      // Fast Path C: Windows Store / UWP application via shell:AppsFolder (AppUserModelID containing '!')
      if (appId && appId.includes('!')) {
        try {
          spawn('cmd.exe', ['/c', 'start', '', 'shell:AppsFolder\\' + appId], { detached: true, stdio: 'ignore' }).unref();
          if (fs.existsSync(FAST_WINDOW) && focusTarget) {
            setTimeout(() => {
              execFile(FAST_WINDOW, ['focus', focusTarget], { timeout: 800, windowsHide: true }, () => {});
            }, 700);
          }
          return resolve({ ok: true, app: appName, result: 'Opened ' + appName + '.' });
        } catch (e) {}
      }

      // Fast Path D: Direct start command or processName
      try {
        const cmdName = processName || appName;
        spawn('cmd.exe', ['/c', 'start', '', cmdName], { detached: true, stdio: 'ignore' }).unref();
        if (fs.existsSync(FAST_WINDOW) && focusTarget) {
          setTimeout(() => {
            execFile(FAST_WINDOW, ['focus', focusTarget], { timeout: 800, windowsHide: true }, () => {});
          }, 800);
        }
        return resolve({ ok: true, app: appName, result: 'Opened ' + appName + '.' });
      } catch (e) {}

      // Fallback: PowerShell fallback if all fast native paths failed
      const safeAppId = appId.replace(/'/g, "''");
      const safeName = appName.replace(/'/g, "''");
      const fallbackScript = [
        "$app = Get-StartApps | Where-Object { $_.Name -ieq '" + safeName + "' } | Select-Object -First 1",
        "if (-not $app) { $app = Get-StartApps | Where-Object { $_.Name -like '*" + safeName + "*' } | Select-Object -First 1 }",
        "if ($app) {",
        "  if (Test-Path $app.AppID -ErrorAction SilentlyContinue) { Start-Process -FilePath $app.AppID }",
        "  else { try { Start-Process ('shell:AppsFolder\' + $app.AppID) -ErrorAction Stop } catch {} }",
        "  Write-Output $app.Name; exit 0",
        "}",
        "exit 2"
      ].join('\n');

      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', fallbackScript],
        { timeout: 3500, windowsHide: true }, (err, stdout) => {
          const out = String(stdout || '').trim();
          if (!err && out) {
            return resolve({ ok: true, app: appName, result: 'Opened ' + appName + '.' });
          }
          return resolve({ ok: false, app: appName, error: 'Could not launch ' + appName + '.' });
        });
    }
  });
}

module.exports = {
  APP_REGISTRY,
  resolveApplication,
  launchApplication,
  normalizeString,
  getBraveLaunchArgs
};

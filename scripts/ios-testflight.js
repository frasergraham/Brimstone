#!/usr/bin/env node
// Build the iOS app and upload it to TestFlight.
//
// Usage:
//   node scripts/ios-testflight.js               # sync (prod), archive, export, upload
//   node scripts/ios-testflight.js --bump        # first increment CURRENT_PROJECT_VERSION
//   node scripts/ios-testflight.js --no-upload   # stop after the export
//   node scripts/ios-testflight.js --label v1.2  # name the archive (release.js passes the tag)
//
// Signing is MANUAL, from files on this machine (see ios/ExportOptions.plist):
// the "Apple Distribution" certificate in the login keychain and the
// "Calebs Hollow App Store" provisioning profile. The upload uses the App Store
// Connect API key via `xcrun altool`, so nothing depends on Xcode's GUI account
// session (which fails from the CLI with "Failed to Use Accounts").
//
// Requires env: APP_STORE_API_KEY (key ID) and APP_STORE_API_ISSUER (issuer ID).
// altool finds AuthKey_<id>.p8 in ~/.private_keys (or ~/.appstoreconnect/private_keys).
//
// The distribution certificate expires 2027-08-26; the profile has to be
// reissued against its replacement (same recipe as ~/dev/Hexwalls'
// tools/seed_signing.ts).

import { readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

export const PBXPROJ_FILE = resolve(ROOT, 'ios/App/App.xcodeproj/project.pbxproj');
export const EXPORT_OPTS  = resolve(ROOT, 'ios/ExportOptions.plist');
const IOS_PROJECT  = resolve(ROOT, 'ios/App/App.xcodeproj');
// /tmp, not the project dir: archives are ~300MB, and the project dir's
// iCloud/Finder xattrs break codesigning.
const ARCHIVE_DIR  = '/tmp/brimstone-ios-archive';
const EXPORT_PATH  = resolve(ARCHIVE_DIR, 'export');

/** Increment CURRENT_PROJECT_VERSION in every build configuration. */
export function bumpBuildNumber(pbxproj) {
  const m = pbxproj.match(/CURRENT_PROJECT_VERSION = (\d+);/);
  const buildNum = (m ? Number(m[1]) : 0) + 1;
  return {
    content: pbxproj.replace(/CURRENT_PROJECT_VERSION = \d+;/g, `CURRENT_PROJECT_VERSION = ${buildNum};`),
    buildNum,
  };
}

/** Names of required env vars that are missing. */
export function missingEnv(env = process.env) {
  return ['APP_STORE_API_KEY', 'APP_STORE_API_ISSUER'].filter(k => !env[k]);
}

function run(cmd) {
  console.log(`\n$ ${cmd}`);
  execSync(cmd, { cwd: ROOT, stdio: 'inherit' });
}

function main(argv) {
  const bump   = argv.includes('--bump');
  const upload = !argv.includes('--no-upload');
  const li     = argv.indexOf('--label');

  const missing = missingEnv();
  if (upload && missing.length) {
    console.error(`Error: missing env ${missing.join(', ')}`);
    process.exit(1);
  }

  let pbxproj = readFileSync(PBXPROJ_FILE, 'utf8');
  if (bump) {
    const r = bumpBuildNumber(pbxproj);
    writeFileSync(PBXPROJ_FILE, r.content);
    pbxproj = r.content;
    console.log(`Bumped build number → ${r.buildNum}`);
  }
  const buildNum = pbxproj.match(/CURRENT_PROJECT_VERSION = (\d+);/)?.[1];
  const version  = pbxproj.match(/MARKETING_VERSION = ([^;]+);/)?.[1]?.trim();
  const label    = li >= 0 ? argv[li + 1] : `b${buildNum}`;
  const archive  = resolve(ARCHIVE_DIR, `Brimstone-${label}.xcarchive`);

  console.log('\n── iOS: syncing web assets (prod) ──');
  run('npm run cap:sync:ios:prod');

  console.log('\n── iOS: archiving ──');
  rmSync(archive, { recursive: true, force: true });
  // Archive stays on automatic signing (it works offline from the dev profile);
  // the export re-signs manually for the App Store.
  run(
    `xcodebuild archive -project "${IOS_PROJECT}" -scheme App -configuration Release` +
    ` -destination 'generic/platform=iOS' -archivePath "${archive}"` +
    ` -allowProvisioningUpdates CODE_SIGN_STYLE=Automatic`,
  );

  console.log('\n── iOS: exporting (manual signing) ──');
  rmSync(EXPORT_PATH, { recursive: true, force: true });
  run(
    `xcodebuild -exportArchive -archivePath "${archive}"` +
    ` -exportPath "${EXPORT_PATH}" -exportOptionsPlist "${EXPORT_OPTS}"`,
  );
  const ipaName = readdirSync(EXPORT_PATH).find(f => f.endsWith('.ipa'));
  if (!ipaName) {
    console.error('Error: export produced no .ipa');
    process.exit(1);
  }
  const ipa = resolve(EXPORT_PATH, ipaName);
  console.log(`  ${ipa}`);

  if (!upload) {
    console.log('\n── stopping before upload (--no-upload) ──');
    return;
  }

  const auth = '--apiKey "$APP_STORE_API_KEY" --apiIssuer "$APP_STORE_API_ISSUER"';
  console.log('\n── iOS: validating ──');
  run(`xcrun altool --validate-app -f "${ipa}" -t ios ${auth}`);
  console.log('\n── iOS: uploading to App Store Connect ──');
  run(`xcrun altool --upload-app -f "${ipa}" -t ios ${auth}`);

  console.log(`\n✔ iOS ${version} (build ${buildNum}) uploaded. It should appear in TestFlight within a few minutes.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}

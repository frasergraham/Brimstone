// Tests for iOS version bumping in the release script.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

// The release script uses these regex replacements on project.pbxproj.
// We test them against realistic pbxproj content to catch regressions.

const SAMPLE_PBXPROJ = `
			504EC3171FED79650016851F /* Debug */ = {
				isa = XCBuildConfiguration;
				buildSettings = {
					CURRENT_PROJECT_VERSION = 1;
					MARKETING_VERSION = 1.0;
					PRODUCT_BUNDLE_IDENTIFIER = com.calebshollow.game;
				};
				name = Debug;
			};
			504EC3181FED79650016851F /* Release */ = {
				isa = XCBuildConfiguration;
				buildSettings = {
					CURRENT_PROJECT_VERSION = 1;
					MARKETING_VERSION = 1.0;
					PRODUCT_BUNDLE_IDENTIFIER = com.calebshollow.game;
				};
				name = Release;
			};
`;

function bumpPbxproj(content, newVersion) {
  let result = content.replace(
    /MARKETING_VERSION = [^;]+;/g,
    `MARKETING_VERSION = ${newVersion};`,
  );

  const buildNumMatch = result.match(/CURRENT_PROJECT_VERSION = (\d+);/);
  const oldBuildNum = buildNumMatch ? Number(buildNumMatch[1]) : 0;
  const newBuildNum = oldBuildNum + 1;
  result = result.replace(
    /CURRENT_PROJECT_VERSION = \d+;/g,
    `CURRENT_PROJECT_VERSION = ${newBuildNum};`,
  );

  return { content: result, buildNum: newBuildNum };
}

describe('iOS pbxproj version bump', () => {
  test('replaces MARKETING_VERSION in both Debug and Release', () => {
    const { content } = bumpPbxproj(SAMPLE_PBXPROJ, '2.1.0');
    const matches = content.match(/MARKETING_VERSION = 2\.1\.0;/g);
    assert.equal(matches.length, 2, 'should replace in both configurations');
    assert.ok(!content.includes('MARKETING_VERSION = 1.0;'));
  });

  test('increments CURRENT_PROJECT_VERSION in both configurations', () => {
    const { content, buildNum } = bumpPbxproj(SAMPLE_PBXPROJ, '2.1.0');
    assert.equal(buildNum, 2);
    const matches = content.match(/CURRENT_PROJECT_VERSION = 2;/g);
    assert.equal(matches.length, 2, 'should replace in both configurations');
    assert.ok(!content.includes('CURRENT_PROJECT_VERSION = 1;'));
  });

  test('handles multi-digit build numbers', () => {
    const input = SAMPLE_PBXPROJ.replace(/CURRENT_PROJECT_VERSION = 1;/g,
      'CURRENT_PROJECT_VERSION = 99;');
    const { content, buildNum } = bumpPbxproj(input, '3.0.0');
    assert.equal(buildNum, 100);
    const matches = content.match(/CURRENT_PROJECT_VERSION = 100;/g);
    assert.equal(matches.length, 2);
  });

  test('handles semver with three parts', () => {
    const { content } = bumpPbxproj(SAMPLE_PBXPROJ, '1.3.4');
    const matches = content.match(/MARKETING_VERSION = 1\.3\.4;/g);
    assert.equal(matches.length, 2);
  });

  test('does not alter unrelated lines', () => {
    const { content } = bumpPbxproj(SAMPLE_PBXPROJ, '2.0.0');
    assert.ok(content.includes('PRODUCT_BUNDLE_IDENTIFIER = com.calebshollow.game;'));
    assert.ok(content.includes('name = Debug;'));
    assert.ok(content.includes('name = Release;'));
  });
});

// ── scripts/ios-testflight.js ────────────────────────────────────────────────

import { readFileSync } from 'node:fs';
import { bumpBuildNumber, missingEnv, EXPORT_OPTS } from '../scripts/ios-testflight.js';

describe('ios-testflight', () => {
  test('bumpBuildNumber increments every configuration and leaves MARKETING_VERSION', () => {
    const input = SAMPLE_PBXPROJ.replace(/CURRENT_PROJECT_VERSION = 1;/g, 'CURRENT_PROJECT_VERSION = 53;');
    const { content, buildNum } = bumpBuildNumber(input);
    assert.equal(buildNum, 54);
    assert.equal(content.match(/CURRENT_PROJECT_VERSION = 54;/g).length, 2);
    assert.equal(content.match(/MARKETING_VERSION = 1\.0;/g).length, 2);
  });

  test('missingEnv names absent App Store Connect credentials', () => {
    assert.deepEqual(missingEnv({}), ['APP_STORE_API_KEY', 'APP_STORE_API_ISSUER']);
    assert.deepEqual(missingEnv({ APP_STORE_API_KEY: 'k', APP_STORE_API_ISSUER: 'i' }), []);
  });

  // Automatic/cloud signing needs Xcode's GUI account session and fails from
  // the CLI ("Failed to Use Accounts"); the export must stay manual + export-only.
  test('ExportOptions.plist signs manually with the Calebs Hollow profile and only exports', () => {
    const plist = readFileSync(EXPORT_OPTS, 'utf8');
    assert.match(plist, /<key>signingStyle<\/key>\s*<string>manual<\/string>/);
    assert.match(plist, /<key>com\.calebshollow\.game<\/key>\s*<string>Calebs Hollow App Store<\/string>/);
    assert.match(plist, /<key>destination<\/key>\s*<string>export<\/string>/);
  });
});

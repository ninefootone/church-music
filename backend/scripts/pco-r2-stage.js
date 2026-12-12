#!/usr/bin/env node
// Move a PCO backup into / out of R2 so import-pco-api.js can run INSIDE Railway (private network — no public
// database proxy needed). Project doc: opc-onboarding.md.
//
// On the Mac (R2 keys from backend/.env.import):
//   node scripts/pco-r2-stage.js stage   --backup=~/opc-pco-export --prefix=imports/opc
//   node scripts/pco-r2-stage.js stage   --file=~/Downloads/pco-song-usage.csv --prefix=imports/opc   (one extra file, e.g. the usage CSV for import-pco-history.js)
// Inside Railway (`railway ssh` into the backend service — its own R2 + DATABASE_URL variables are used):
//   node scripts/pco-r2-stage.js fetch   --prefix=imports/opc --to=/tmp/opc
//   node scripts/import-pco-api.js --backup=/tmp/opc --church=<slug> --dry-run      (then without --dry-run)
//   node scripts/pco-r2-stage.js push-logs --backup=/tmp/opc --prefix=imports/opc   (keeps the undo log in R2)
// For an undo later, inside Railway: fetch again (it brings the logs back), then import-pco-api.js --undo=...
// When OPC is fully imported and checked, on either side:
//   node scripts/pco-r2-stage.js unstage --prefix=imports/opc                      (deletes the staged copy)

require('dotenv').config({ path: '.env.import' });
const fs = require('fs');
const os = require('os');
const path = require('path');
const { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } = require('@aws-sdk/client-s3');

const [cmd] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const arg = name => { const a = process.argv.find(x => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const home = p => (p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);
const PREFIX = (arg('prefix') || '').replace(/^\/+|\/+$/g, '');
if (!PREFIX.startsWith('imports/')) { console.error('Give --prefix=imports/<name> (must start with imports/ so it can never touch church files).'); process.exit(1); }

const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
if (!R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) { console.error('R2 settings missing (.env.import on the Mac; Railway variables inside Railway).'); process.exit(1); }
const r2 = new S3Client({ region: 'auto', endpoint: process.env.R2_ENDPOINT || `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY } });
const Bucket = R2_BUCKET_NAME;

// Every file under a folder, as paths relative to it.
function walk(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p, base) : [path.relative(base, p)];
  });
}
async function listKeys(prefix) {
  const keys = []; let ContinuationToken;
  do {
    const r = await r2.send(new ListObjectsV2Command({ Bucket, Prefix: prefix + '/', ContinuationToken }));
    keys.push(...(r.Contents || []).map(o => o.Key)); ContinuationToken = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (ContinuationToken);
  return keys;
}
async function upload(local, rel) {
  await r2.send(new PutObjectCommand({ Bucket, Key: `${PREFIX}/${rel.split(path.sep).join('/')}`, Body: fs.readFileSync(local) }));
}

(async () => {
  if (cmd === 'stage' && arg('file')) {
    const file = home(arg('file'));
    if (!fs.existsSync(file)) throw new Error(`No file ${file}`);
    await upload(file, path.basename(file));
    console.log(`Staged ${path.basename(file)} under ${PREFIX}/`);
  } else if (cmd === 'stage') {
    const backup = home(arg('backup'));
    if (!backup || !fs.existsSync(path.join(backup, 'songs.json'))) throw new Error('Give --backup=<folder with songs.json>');
    // Only what the importer reads: songs.json, manifest.csv, files/ (not the zip, preview or logs).
    const rels = ['songs.json', 'manifest.csv', ...walk(path.join(backup, 'files')).map(r => path.join('files', r))];
    let n = 0, bytes = 0;
    for (const rel of rels) {
      await upload(path.join(backup, rel), rel); n++; bytes += fs.statSync(path.join(backup, rel)).size;
      if (n % 50 === 0) console.log(`  ${n}/${rels.length} uploaded`);
    }
    console.log(`Staged ${n} files (${(bytes / 1048576).toFixed(0)} MB) under ${PREFIX}/`);
  } else if (cmd === 'fetch') {
    const to = home(arg('to'));
    if (!to) throw new Error('Give --to=<local folder>, e.g. /tmp/opc');
    const keys = await listKeys(PREFIX);
    if (!keys.length) throw new Error(`Nothing staged under ${PREFIX}/`);
    for (const Key of keys) {
      const rel = Key.slice(PREFIX.length + 1);
      const out = path.join(to, rel);
      if (!path.resolve(out).startsWith(path.resolve(to) + path.sep)) throw new Error(`Refusing odd path ${rel}`);
      const r = await r2.send(new GetObjectCommand({ Bucket, Key }));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, Buffer.from(await r.Body.transformToByteArray()));
    }
    console.log(`Fetched ${keys.length} files into ${to}`);
  } else if (cmd === 'push-logs') {
    const backup = home(arg('backup'));
    const dir = path.join(backup || '', 'import-logs');
    if (!fs.existsSync(dir)) throw new Error(`No ${dir} — nothing to push (a dry run writes no log).`);
    const rels = walk(dir).map(r => path.join('import-logs', r));
    for (const rel of rels) await upload(path.join(backup, rel), rel);
    console.log(`Pushed ${rels.length} log(s) to ${PREFIX}/import-logs/`);
  } else if (cmd === 'unstage') {
    const keys = await listKeys(PREFIX);
    for (let i = 0; i < keys.length; i += 1000) {
      await r2.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.slice(i, i + 1000).map(Key => ({ Key })) } }));
    }
    console.log(`Deleted ${keys.length} staged files under ${PREFIX}/`);
  } else {
    console.error('Command: stage | fetch | push-logs | unstage'); process.exitCode = 1;
  }
})().catch(e => { console.error('STOPPED:', e.message); process.exitCode = 1; });

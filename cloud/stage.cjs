// Build an allowlisted deployment outside the checkout. Never deploy the root,
// a local wallet, credential files, uploaded documents or a test fixture.
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const out = path.resolve(process.argv[2]);
if (out.startsWith(root + path.sep) || fs.existsSync(out)) throw new Error('Use a new directory outside the repo');
fs.mkdirSync(out, { recursive: true });
for (const name of ['api', 'src', 'package.json', 'vercel.json', 'yarn.lock', 'programIDL.json']) {
  fs.cpSync(path.join(root, name), path.join(out, name), {
    recursive: true,
    filter: (file) =>
      file !== path.join(root, 'src/public/assets') &&
      !path.basename(file).startsWith('.') &&
      !fs.lstatSync(file).isSymbolicLink(),
  });
}
const pkg = JSON.parse(fs.readFileSync(path.join(out, 'package.json')));
pkg.engines.node = '24.x';
pkg.main = 'api/index.js';
delete pkg.bin;
delete pkg.devDependencies;
delete pkg.scripts;
fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify(pkg, null, 2));
fs.mkdirSync(path.join(out, 'public'));
fs.writeFileSync(path.join(out, 'public/robots.txt'), 'User-agent: *\nDisallow: /\n');

// External rewrites let the edge receive multipart requests before Vercel's
// function body limit. The Express relay request is JSON, so it cannot loop.
const { SUPABASE_URL, TRUSTIFY_SCHEMA } = process.env;
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUPABASE_URL) || !['trustify', 'trustify_stage'].includes(TRUSTIFY_SCHEMA)) {
  throw Error('Set SUPABASE_URL and TRUSTIFY_SCHEMA for the target environment');
}
const edge = TRUSTIFY_SCHEMA === 'trustify_stage' ? 'trustify-stage-uploads' : 'trustify-uploads';
const config = JSON.parse(fs.readFileSync(path.join(out, 'vercel.json')));
for (const route of [
  'notarization/upload-files',
  'notarization/forwardDocumentStatus/:id',
  'notarization/approve-signature-by-user',
  'session/upload-session-document/:id',
  'session/forward-session-status/:id',
  'session/approve-signature-session-by-user',
  'nft/verify-file',
]) {
  config.rewrites.unshift({
    source: '/v1/' + route,
    has: [{ type: 'header', key: 'content-type', value: 'multipart/form-data(.*)' }],
    destination: SUPABASE_URL + '/functions/v1/' + edge + '/v1/' + route,
  });
}
fs.writeFileSync(path.join(out, 'vercel.json'), JSON.stringify(config, null, 2));

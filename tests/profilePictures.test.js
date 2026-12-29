const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('Le téléchargement remplace uniquement les photos complètement reçues', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'smb-profile-pictures-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'web');
  const server = path.join(project, 'server');
  const pictures = path.join(project, 'sources', 'profile_picture');
  await fs.mkdir(server, { recursive: true });
  await fs.mkdir(pictures, { recursive: true });
  await fs.writeFile(path.join(root, 'code.json'), '{}');
  await fs.writeFile(path.join(server, 'functionsDB.js'), 'module.exports = {};');
  await fs.copyFile(path.join(__dirname, '../server/User.js'), path.join(server, 'User.js'));
  await fs.symlink(path.join(__dirname, '../node_modules'), path.join(project, 'node_modules'), 'dir');
  const User = require(path.join(server, 'User.js'));

  const fixtures = new Map([
    ['missing', { uuid: 'b4960957-62c0-463a-aa12-3d857e98daaf', response: () => new Response(null, { status: 404 }) }],
    ['oversized', { uuid: '25244596-149a-420c-833a-6c8c0ade47cb', response: () => new Response(new Uint8Array(2 * 1024 * 1024 + 1)) }],
    ['interrupted', {
      uuid: '771db96c-66d3-4f3e-b30d-8856d4199561',
      response: () => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('début de l’image'));
        },
        pull(controller) {
          controller.error(new Error('connexion interrompue'));
        },
      })),
    }],
    ['valid', { uuid: '29fb536f-b4f3-4481-bc21-3554895d6e0d', response: () => new Response('nouvelle photo') }],
  ]);
  for (const { uuid } of fixtures.values()) {
    await fs.writeFile(path.join(pictures, uuid + '.jpg'), 'ancienne photo');
  }
  t.mock.method(User, 'listUserComplete', async () => Array.from(fixtures, ([name, { uuid }]) => ({
    uuid,
    picture: 'https://lh3.googleusercontent.com/' + name,
  })));
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    assert.ok(signal instanceof AbortSignal);
    return fixtures.get(url.pathname.slice(1)).response();
  });
  t.mock.method(console, 'error', () => {});

  await User.download_profile_picture();

  assert.equal(fetchMock.mock.callCount(), fixtures.size);
  for (const [name, { uuid }] of fixtures) {
    assert.equal(await fs.readFile(path.join(pictures, uuid + '.jpg'), 'utf8'),
      name === 'valid' ? 'nouvelle photo' : 'ancienne photo');
  }
  assert.deepEqual((await fs.readdir(pictures)).sort(), Array.from(fixtures.values(), ({ uuid }) => uuid + '.jpg').sort());
  assert.deepEqual(await fs.readdir(path.dirname(pictures)), ['profile_picture']);
});

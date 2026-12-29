const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAX8AAAAASUVORK5CYII=', 'base64');
const webp = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');

async function createFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'smb-profile-pictures-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'web');
  const server = path.join(project, 'server');
  const pictures = path.join(project, 'sources', 'profile_picture');
  await fs.mkdir(path.join(server, 'midi'), { recursive: true });
  await fs.mkdir(pictures, { recursive: true });
  await fs.writeFile(path.join(root, 'code.json'), '{}');
  await fs.writeFile(path.join(server, 'functionsDB.js'), 'module.exports = {};');
  await fs.copyFile(path.join(__dirname, '../server/User.js'), path.join(server, 'User.js'));
  await fs.copyFile(path.join(__dirname, '../server/midi/dbHelpers.js'), path.join(server, 'midi/dbHelpers.js'));
  await fs.symlink(path.join(__dirname, '../node_modules'), path.join(project, 'node_modules'), 'dir');
  return { User: require(path.join(server, 'User.js')), pictures };
}

function imageResponse(body, type = 'image/png') {
  return new Response(body, { headers: { 'Content-Type': type } });
}

test('Le téléchargement remplace uniquement les photos valides et complètement reçues', async (t) => {
  const { User, pictures } = await createFixture(t);
  const jpeg = await fs.readFile(path.join(__dirname, '../sources/asso/La_pieuvre/Images/logo.jpg'));
  const fixtures = new Map([
    ['missing', { uuid: 'b4960957-62c0-463a-aa12-3d857e98daaf', response: () => new Response(null, { status: 404 }) }],
    ['oversized', {
      uuid: '25244596-149a-420c-833a-6c8c0ade47cb',
      response: () => imageResponse(new Blob([png, Buffer.alloc(2 * 1024 * 1024)]).stream()),
    }],
    ['interrupted', {
      uuid: '771db96c-66d3-4f3e-b30d-8856d4199561',
      response: () => imageResponse(new ReadableStream({
        start(controller) {
          controller.enqueue(png);
        },
        pull(controller) {
          controller.error(new Error('connexion interrompue'));
        },
      })),
    }],
    ['wrong-type', { uuid: '5fa817a5-3497-4e8d-ae36-343dd1e866db', response: () => imageResponse(png, 'text/plain') }],
    ['wrong-signature', { uuid: '80180922-a5d4-4652-9266-94b0344589df', response: () => imageResponse(webp) }],
    ['short-signature', { uuid: '425f4b4b-6ccc-4e95-b8ff-1cf546a94adb', response: () => imageResponse(png.subarray(0, 7)) }],
    ['valid', {
      uuid: '29fb536f-b4f3-4481-bc21-3554895d6e0d',
      expected: png,
      response: () => imageResponse(new ReadableStream({
        start(controller) {
          controller.enqueue(png.subarray(0, 3));
          controller.enqueue(png.subarray(3));
          controller.close();
        },
      }), 'image/png; charset=binary'),
    }],
    ['jpeg', { uuid: 'f42920cc-3d53-4271-9532-842068a99691', expected: jpeg, response: () => imageResponse(jpeg, 'image/jpeg') }],
    ['webp', { uuid: 'admin-uuid-777', expected: webp, response: () => imageResponse(webp, 'image/webp') }],
  ]);
  for (const { uuid } of fixtures.values()) {
    await fs.writeFile(path.join(pictures, uuid + '.jpg'), 'ancienne photo');
  }
  t.mock.method(User, 'listUserComplete', async () => Array.from(fixtures, ([name, { uuid }]) => ({
    uuid,
    picture: 'https://lh3.googleusercontent.com/' + name,
  })));
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, { signal, redirect }) => {
    assert.ok(signal instanceof AbortSignal);
    assert.equal(redirect, 'manual');
    return fixtures.get(url.pathname.slice(1)).response();
  });
  t.mock.method(console, 'error', () => {});

  await User.download_profile_picture();

  assert.equal(fetchMock.mock.callCount(), fixtures.size);
  for (const { uuid, expected } of fixtures.values()) {
    assert.deepEqual(await fs.readFile(path.join(pictures, uuid + '.jpg')), expected ?? Buffer.from('ancienne photo'));
  }
  assert.deepEqual((await fs.readdir(pictures)).sort(), Array.from(fixtures.values(), ({ uuid }) => uuid + '.jpg').sort());
  assert.deepEqual(await fs.readdir(path.dirname(pictures)), ['profile_picture']);
});

test('Seuls les hôtes HTTPS autorisés peuvent être contactés, même après redirection', async (t) => {
  const { User, pictures } = await createFixture(t);
  const validId = '93b41120-fdfc-4c12-90e1-2df6ec6718ca';
  const allowedOrigin = 'https://lh3.googleusercontent.com';
  const schoolOrigin = 'https://foyerlycee.stemariebeaucamps.fr';
  t.mock.method(User, 'listUserComplete', async () => [
    { uuid: validId, picture: 'http://127.0.0.1:3000/' },
    { uuid: validId, picture: 'https://evil.example/a.jpg' },
    { uuid: validId, picture: allowedOrigin + ':8443/photo' },
    { uuid: 'unknown-account-id', picture: allowedOrigin + '/photo' },
    { uuid: validId, picture: allowedOrigin + '/redirect-outside' },
    { uuid: validId, picture: allowedOrigin + '/redirect-school' },
  ]);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, { redirect }) => {
    assert.equal(redirect, 'manual');
    requests.push(url.href);
    switch (url.pathname) {
      case '/redirect-outside': return Response.redirect('https://evil.example/a.jpg');
      case '/redirect-school': return Response.redirect(schoolOrigin + '/redirect-relative');
      case '/redirect-relative': return new Response(null, { status: 302, headers: { Location: '/photo' } });
      case '/photo': return imageResponse(png);
      default: throw new Error('URL inattendue');
    }
  });
  t.mock.method(console, 'error', () => {});

  await User.download_profile_picture();

  assert.deepEqual(requests, [
    allowedOrigin + '/redirect-outside',
    allowedOrigin + '/redirect-school',
    schoolOrigin + '/redirect-relative',
    schoolOrigin + '/photo',
  ]);
  assert.deepEqual(await fs.readdir(pictures), [validId + '.jpg']);
  assert.deepEqual(await fs.readFile(path.join(pictures, validId + '.jpg')), png);
  assert.deepEqual(await fs.readdir(path.dirname(pictures)), ['profile_picture']);
});

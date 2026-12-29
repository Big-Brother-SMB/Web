const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

async function createFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'smb-pages-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'web');
  const sources = path.join(project, 'sources');

  async function write(relativePath, contents) {
    const file = path.join(root, relativePath);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, contents);
  }

  await write('code.json', '{}');
  await write('main.db', 'test database export');
  await write('web/server/User.js', 'exports.searchToken = async token => ({ admin: Number(token === "admin-fixture") });');
  await fs.copyFile(path.join(__dirname, '../server/generatePage.js'), path.join(project, 'server/generatePage.js'));
  await fs.symlink(path.join(__dirname, '../node_modules'), path.join(project, 'node_modules'), 'dir');
  await write('web/sources/share/404.html', 'Page introuvable');
  await write('web/sources/share/model.html', '<link href="{{CSS}}">{{EN-TETE}}{{TITRE}}{{MAIN}}{{SIDEBAR}}');
  await write('web/sources/share/user_sidebar.html', 'Navigation élève');
  await write('web/sources/share/admin_sidebar.html', 'Navigation admin');
  await write('web/sources/index.html', 'Accueil');
  await write('web/sources/assets/default-user.png', 'Avatar par défaut');
  await write('web/sources/assets/Notes de cours.js', 'script élève');
  await write('web/sources/assets/fixture.PEM', 'fichier sensible fictif');
  await write('web/sources/assets/.private.txt', 'fichier caché fictif');
  await write('web/sources-neighbor/sample.txt', 'fichier hors racine');
  await fs.symlink(path.join(project, 'sources-neighbor/sample.txt'), path.join(sources, 'assets/link.txt'));
  await fs.symlink('fixture.PEM', path.join(sources, 'assets/key-alias.txt'));

  for (const route of ['agenda', 'admin/gestion', 'atelier & "initiation"']) {
    for (const fragment of ['tete', 'titre', 'main']) {
      await write(`web/sources/${route}/${path.basename(route)}.${fragment}.html`, fragment);
    }
  }
  await fs.rename(path.join(sources, 'agenda/agenda.main.html'), path.join(project, 'agenda.main.html'));
  await fs.symlink(path.join(project, 'agenda.main.html'), path.join(sources, 'agenda/agenda.main.html'));

  return require(path.join(project, 'server/generatePage.js'));
}

test('Les lectures statiques et les fragments restent confinés aux sources', async (t) => {
  const generatePage = await createFixture(t);
  for (const request of [
    '/../sources-neighbor/sample.txt',
    '/%2e%2e%2fsources-neighbor%2fsample.txt',
    '/assets/%00sample.txt',
    '/assets/%',
    '/assets/.private.txt',
    '/assets/fixture.PEM',
    '/assets/link.txt',
    '/assets/key-alias.txt',
    '/agenda',
    '/database.db?student-fixture',
  ]) {
    assert.deepEqual(await generatePage(request), ['Page introuvable', '.html', true], request);
  }
});

test('La navigation élève et admin et les ressources habituelles restent disponibles', async (t) => {
  const generatePage = await createFixture(t);
  assert.deepEqual(await generatePage('/?student-fixture'), ['Accueil', '.html', false]);
  assert.deepEqual(await generatePage('/assets/Notes%20de%20cours.js?v=1'), ['script élève', '.js', false]);
  const [student, , studentNotFound] = await generatePage('/atelier%20%26%20%22initiation%22?student-fixture');
  assert.equal(studentNotFound, false);
  assert.equal(student, '<link href="/atelier%20%26%20%22initiation%22/atelier%20%26%20%22initiation%22.css">tetetitremainNavigation élève');
  const [admin, , adminNotFound] = await generatePage('/admin/gestion?admin-fixture');
  assert.equal(adminNotFound, false);
  assert.equal(admin, '<link href="/admin/gestion/gestion.css">tetetitremainNavigation admin');
  const [avatar, avatarType, avatarNotFound] = await generatePage('/profile_picture/missing.png');
  assert.deepEqual([avatar.toString(), avatarType, avatarNotFound], ['Avatar par défaut', '.png', false]);
  const [database, databaseType, databaseNotFound] = await generatePage('/database.db?admin-fixture');
  assert.deepEqual([database.toString(), databaseType, databaseNotFound], ['test database export', '.db', false]);
});

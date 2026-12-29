const fs = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const archiver = require('archiver');

const profilePictures = path.join(__dirname, '..', 'sources', 'profile_picture');

module.exports = async function streamProfilePictureArchive(res) {
  let archive;
  try {
    const directory = await fs.stat(profilePictures);
    if (!directory.isDirectory()) {
      res.writeHead(404);
      res.end();
      return;
    }
    if (res.destroyed) return;

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Cache-Control', 'no-store');
    archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('warning', error => archive.destroy(error));
    const streaming = pipeline(archive, res);
    archive.directory(profilePictures, false);
    await Promise.all([streaming, archive.finalize()]);
  } catch (error) {
    archive?.abort();
    if (error.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
    if (error.code !== 'ENOENT') console.error('Archive des photos de profil :', error);
    if (res.destroyed) return;
    if (res.headersSent) {
      res.destroy();
    } else {
      res.removeHeader('Content-Type');
      res.writeHead(error.code === 'ENOENT' ? 404 : 500);
      res.end();
    }
  }
};

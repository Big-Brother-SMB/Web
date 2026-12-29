const { constants, promises: fs } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { formidable, errors: formidableErrors } = require('formidable');
const { v4: uuid } = require('uuid');
const User = require('./User.js');
const funcDB = require('./functionsDB.js');

const maxFileSize = 5 * 1024 * 1024;
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const srcs = {
  'Club info': 'Club_Info',
  'Matches Heads': 'Matches_Heads',
  'La pieuvre': 'La_pieuvre',
  BDL: 'BDL',
  'Lycéens humanitaires': 'humanitaire',
};
const imageTypes = new Map([
  ['image/jpeg', { extension: '.jpg', signature: Buffer.from('ffd8ff', 'hex') }],
  ['image/png', { extension: '.png', signature: Buffer.from('89504e470d0a1a0a', 'hex') }],
  ['image/gif', { extension: '.gif', signature: Buffer.from('GIF8') }],
]);
const messages = {
  400: 'Données ou image invalides.',
  401: 'Authentification requise.',
  403: 'Publication non autorisée.',
  413: 'Envoie une seule image de 5 Mo maximum.',
  500: 'Impossible d’enregistrer l’image.',
};

class UploadError extends Error {
  constructor(status) {
    super(messages[status]);
    this.status = status;
  }
}

async function checkSignature(filePath, signature) {
  const file = await fs.open(filePath, 'r');
  try {
    const header = Buffer.alloc(signature.length);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    if (bytesRead !== signature.length || !header.equals(signature)) {
      throw new UploadError(400);
    }
  } finally {
    await file.close();
  }
}

module.exports = async function handlePostImageUpload(
  req, res, dirPath = path.join(__dirname, '..', 'sources', 'asso', 'post_image')
) {
  let uploadDir;
  let uncommittedImage;
  let location;
  let status = 303;
  try {
    if (req.method !== 'POST' || !/^multipart\/form-data(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
      throw new UploadError(400);
    }
    uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'smb-post-image-'));
    const [fields, files] = await formidable({
      uploadDir,
      maxFileSize,
      maxFiles: 1,
      multiples: false,
      allowEmptyFiles: false,
      maxFieldsSize: 16 * 1024,
    }).parse(req);

    const token = fields.token?.[0];
    const group = fields.group?.[0];
    const title = fields.title?.[0]?.trim();
    const rawDate = fields.date?.[0];
    // Older publication forms send SQLite timestamps as strings.
    const date = new Date(/^-?\d{11,16}$/.test(rawDate) ? Number(rawDate) : rawDate);
    const requestedId = fields.id?.[0];
    const file = files.file?.[0];
    const imageType = imageTypes.get(file?.mimetype);

    if (!token?.trim()) throw new UploadError(401);
    if (!Object.prototype.hasOwnProperty.call(srcs, group) ||
        !title || title.length > 255 || /[\x00-\x1f\x7f]/.test(title) ||
        !rawDate || Number.isNaN(date.getTime()) || !imageType ||
        (requestedId !== undefined && !uuidV4.test(requestedId))) {
      throw new UploadError(400);
    }

    const user = await User.searchToken(token);
    if (user?.uuid == null) throw new UploadError(401);
    const [groups, adminLevel] = await Promise.all([user.groups, user.admin]);
    const isAdmin = adminLevel > 0;
    if (!isAdmin && !groups.includes(group)) throw new UploadError(403);

    const id = requestedId ?? uuid();
    const existingPost = await funcDB.getPostGroup(id);
    if (existingPost && existingPost.group2 !== group) {
      throw new UploadError(403);
    }

    await checkSignature(file.filepath, imageType.signature);
    // A replacement gets its own file so a failed database write leaves the previous image intact.
    const fileName = uuid() + imageType.extension;
    const root = path.resolve(dirPath);
    const destination = path.resolve(root, fileName);
    if (!destination.startsWith(root + path.sep)) throw new UploadError(400);
    await fs.mkdir(root, { recursive: true });
    await fs.copyFile(file.filepath, destination, constants.COPYFILE_EXCL);
    uncommittedImage = destination;

    location = '/asso/' + srcs[group];
    const imageUrl = '/asso/post_image/' + fileName;
    const text = '<img src="' + imageUrl + '" class="image_post">';
    if (!await funcDB.setPost({ id, from: user.uuid, group, title, text, date }, existingPost)) {
      throw new UploadError(403);
    }
    uncommittedImage = undefined;
    if (!existingPost) {
      try {
        await User.sendNotifAll(title, null, imageUrl, location.slice(1));
      } catch (error) {
        console.error('Notification de publication :', error);
      }
    }
  } catch (error) {
    if (error instanceof UploadError) {
      status = error.status;
    } else if (error instanceof formidableErrors.default && error.httpCode < 500) {
      status = error.httpCode === 413 ? 413 : 400;
    } else {
      status = 500;
      console.error('Envoi d’image de publication :', error);
    }
    req.resume();
  } finally {
    // The per-request directory also contains partial files left by a failed parse.
    const cleanup = [];
    if (uploadDir) cleanup.push(fs.rm(uploadDir, { recursive: true, force: true }));
    if (uncommittedImage) cleanup.push(fs.rm(uncommittedImage, { force: true }));
    for (const result of await Promise.allSettled(cleanup)) {
      if (result.status === 'rejected') console.error('Nettoyage de l’image :', result.reason);
    }
  }

  if (status === 303) {
    res.writeHead(303, { Location: location });
    res.end();
  } else {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(messages[status]);
  }
};

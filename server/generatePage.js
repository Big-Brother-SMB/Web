const fs = require('fs')
const {promisify} = require('util')
const path = require('path');
const User = require('./User.js')
const archiver = require('archiver');
const readFileAsync = promisify(fs.readFile)
const writeFileAsync = promisify(fs.writeFile)


const READ_OPTIONS = {encoding:'UTF-8'}
const sources_url = path.join(__dirname,"..","sources");
const sourcesRoot = path.resolve(sources_url);
const sensitiveExtensions = new Set(['.db', '.env', '.key', '.pem', '.log', '.bak']);

function resolveSafePath(root, ...segments) {
  const resolved = path.resolve(root, ...segments);
  if (!resolved.startsWith(root + path.sep) || segments.some(segment =>
    segment.includes('\0') || /[\\/]/.test(segment) ||
    segment.includes('..') || segment.startsWith('.') ||
    sensitiveExtensions.has(path.extname(segment).toLowerCase())
  )) {
    throw new Error('Invalid source path');
  }
  return resolved;
}

function escapeHtmlAttribute(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, character => entities[character]);
}

const jsonObj = JSON.parse(fs.readFileSync(path.join(__dirname,"..","..","code.json")));
const py_token = jsonObj.admin

module.exports = async(req_url) => {
  const [rawPath, token] = req_url.split('?');
  const realSourcesRoot = await fs.promises.realpath(sourcesRoot);
  async function readSourceFile(segments, options) {
    const resolved = resolveSafePath(sourcesRoot, ...segments);
    const realPath = await fs.promises.realpath(resolved);
    if (!realPath.startsWith(realSourcesRoot + path.sep)) {
      throw new Error('Invalid source path');
    }
    resolveSafePath(realSourcesRoot, ...path.relative(realSourcesRoot, realPath).split(path.sep));
    return readFileAsync(realPath, options);
  }

  let pathName;
  let extName;
  let fichier;
  try{
    pathName = decodeURIComponent(rawPath);
    if (pathName === '/') pathName = '/index.html';
    extName = path.extname(pathName);
    const segments = pathName.split('/').filter(Boolean);
    const needsSession = token !== undefined || rawPath === '/database.db' || rawPath === '/PyScan.zip';
    const user = needsSession ? await User.searchToken(token) : null;

    if(rawPath=="/database.db" && await user.admin > 0){
      fichier = await readFileAsync(path.join(sources_url,"..","..","main.db"))
    }else if(rawPath=="/PyScan.zip" && await user.admin > 0){
      await writeFileAsync(path.join(sources_url,"..","PyScan","save.txt"),py_token+"\n");
      await zipDirectory(path.join(sources_url,"..","PyScan"),path.join(sources_url,"..","PyScan.zip"))
      fichier = await readFileAsync(path.join(sources_url,"..","PyScan.zip"))
    }else if(rawPath=="/profile_picture/all"){
      await zipDirectory(path.join(sources_url,"..","sources","profile_picture"),path.join(sources_url,"..","profile_picture.zip"))
      fichier = await readFileAsync(path.join(sources_url,"..","profile_picture.zip"))
    }else if(extName == ''){
      resolveSafePath(sourcesRoot, ...segments);
      let baseName = path.basename(pathName,extName);
      let dirName = path.dirname(pathName);

      let typeSideBar=dirName.split("/")[1]
      if(typeSideBar!="admin" && typeSideBar!="asso"){
        typeSideBar="user"
      }
      const [modele,tete,titre,main,sidebar] = await Promise.all([
        readSourceFile(['share','model.html'], READ_OPTIONS),
        readSourceFile([...segments, baseName+'.tete.html'], READ_OPTIONS),
        readSourceFile([...segments, baseName+'.titre.html'], READ_OPTIONS),
        readSourceFile([...segments, baseName+'.main.html'], READ_OPTIONS),
        readSourceFile(['share',typeSideBar+'_sidebar.html'], READ_OPTIONS)
      ])
      if(dirName!="/") dirName+="/"
      fichier = modele.toString()
        .replace('{{CSS}}', () => escapeHtmlAttribute(
          (dirName+baseName+"/"+baseName+'.css').split('/').map(encodeURIComponent).join('/')
        ))
        .replace('{{EN-TETE}}',tete.toString())
        .replace('{{TITRE}}',titre.toString())
        .replace('{{MAIN}}',main.toString())
        .replace('{{SIDEBAR}}',sidebar.toString())
    }else{
      const options = ['.html', '.css', '.js'].includes(extName) ? READ_OPTIONS : undefined;
      fichier = await readSourceFile(segments, options);
    }
  }catch(e){
    if (e.code === 'ENOENT' && pathName?.startsWith('/profile_picture/')) {
      return [await readSourceFile(['assets', 'default-user.png']), extName || '.html', false];
    }
    return [await readSourceFile(['share', '404.html'], READ_OPTIONS), '.html', true];
  }

  return [fichier, extName || '.html', false];
}




function zipDirectory(sourceDir, outPath) {
  const archive = archiver('zip', { zlib: { level: 9 }});
  const stream = fs.createWriteStream(outPath);

  return new Promise((resolve, reject) => {
    archive
      .directory(sourceDir, false)
      .on('error', err => reject(err))
      .pipe(stream)
    ;

    stream.on('close', () => resolve());
    archive.finalize();
  });
}

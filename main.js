const http = require('http');
const https = require('https');
const url = require('url');
const uuidG = require('uuid');
const sqlite3 = require('sqlite3')
const { google, chat_v1 } = require('googleapis');
const { Server } = require("socket.io");
const fs = require('fs');
const rand = require("generate-key");
const dateTime = require('date-and-time');
const { firestore } = require('googleapis/build/src/apis/firestore');
const path = require('node:path');
const { setgroups } = require('process');
const { generateKey } = require('crypto');
const { table } = require('console');
const { promisify } = require('util');
const formidable = require('formidable');
const { exec } = require('child_process');
const parseString = require('xml2js').parseString;
const request = require('request');

const User = require('./server/User.js')
const funcDB = require('./server/functionsDB.js')
const funcSocket = require('./server/functionsSocket.js')
const funcSocketAdmin = require('./server/functionsSocketAdmin.js')
const UserSelect = require('./server/UserSelect.js')
const init_DB = require('./server/initDB.js')
const generatePage = require('./server/generatePage.js')
const menuAdapter = require('./server/midi/menuAdapter.js')
const closureService = require('./server/midi/closureService.js')
const cateringAccess = require('./server/midi/cateringAccess.js')

console.log("start")

const jsonObj = JSON.parse(fs.readFileSync(path.join(__dirname,"..","code.json")));
const address = jsonObj.address
const isLocal = (() => {
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(address).hostname.toLowerCase());
  } catch {
    return false;
  }
})();
const VAPID_PUBLIC_KEY = jsonObj.vapidPublicKey
const oauth2Client = new google.auth.OAuth2(
  jsonObj.client_id,
  jsonObj.code_secret,
  address+"connexion/oauth2callback"
);

// show the version in the html files
const pkgPath = path.join(__dirname, "/package.json");
let appVersion = "?.?.?";
if (fs.existsSync(pkgPath)) {
  appVersion = JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version;
}

let mimeTypes = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js' : 'text/javascript',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.eot': 'appliaction/vnd.ms-fontobject',
  '.ttf': 'aplication/font-sfnt',
  '.db' : 'application/octet-stream',
  '.zip': 'application/zip',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
  '.jpeg': 'image/jpeg'
};

function mimeTypesFunc(extName){
  let value = mimeTypes[extName]
  if(value==undefined){
    return "text/plain"
  }else{
    return value
  }
}

function mimeTypesFuncInvert(mimeType){
  for (const property in mimeTypes) {
    if(mimeTypes[property]==mimeType){
      return property
    }
  }
  return ""
}


const authorizationUrl = oauth2Client.generateAuthUrl({
  scope: ["https://www.googleapis.com/auth/userinfo.email","https://www.googleapis.com/auth/userinfo.profile","openid"],
  include_granted_scopes: true
});

let server
let db = new sqlite3.Database(path.join(__dirname,"..","main.db"), async err => {
  if (err)
    throw err
  await init_DB(db)
  User.setDB(db)
  funcDB.setDB(db)
  UserSelect.setDB(db)
  menuAdapter.setDB(db)
  funcSocket.setDB(db)
  funcSocketAdmin.setDB(db)

  server = http.createServer(async function (req, res) {
    // Gère l'accès à la page de restauration.
    try {
      if (await cateringAccess.handleHttpRequest(db, req, res)) {
        return;
      }
    } catch (e) {
      console.error('cateringAccess error:', e);
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
      res.end(JSON.stringify({ error: 'Erreur interne.' }));
      return;
    }

    if (req.url == '/connexion/apigoogle') {
      res.writeHead(301, { "Location": authorizationUrl });
      res.end();
    } else if (req.url == '/push/key') {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({"key":VAPID_PUBLIC_KEY}));
    /*} else if (req.url == '/fileupload/pdf') {
      let form = new formidable.IncomingForm();
      form.parse(req, async function (err, fields, files) {
        try {
          let title = fields.title[0];
          let group = fields.group[0];
          let user = await User.searchToken(fields.token[0])
          let userGroups = await user.groups
          if("application/pdf"==files.file[0].mimetype && user.uuid!=null && userGroups.includes(group)){
            let id = uuidG.v4()
  
            let oldpath = files.file[0].filepath;
            let dirPath = path.join(__dirname,"sources","asso","article","pdf")
            let newpath = path.join(dirPath,id+'.pdf');
            if(!fs.existsSync(dirPath)) fs.mkdirSync(dirPath);
            fs.copyFile(oldpath, newpath, function (err) {
              if (err){
                res.write("err");
                res.end();
                throw err;
              }else{
                user.addPDF(id,title,group)
                res.write('<script>history.back()</script>');
                res.end();
              }
            });
          }else{
            res.write("C'est pas un pdf ou vous n'avez pas la permision");
            res.end();
          }
        } catch (error) {}
      });*/
    } else if (req.url == '/fileupload/image') {
      let form = new formidable.IncomingForm();
      form.parse(req, async function (err, fields, files) {
        try {
          let title = fields.title[0];
          let group = fields.group[0];
          let id = fields.id[0];
          let date = fields.date[0];
          let user = await User.searchToken(fields.token[0])
          let userGroups = await user.groups
          if(files.file[0].mimetype.startsWith("image/") && user.uuid!=null && (userGroups.includes(group) || await user.admin > 0)){
            let oldpath = files.file[0].filepath;
            let dirPath = path.join(__dirname,"sources","asso","post_image")
            let extname = mimeTypesFuncInvert(files.file[0].mimetype)
            let newpath = path.join(dirPath,id+extname);
            if(!fs.existsSync(dirPath)) fs.mkdirSync(dirPath);
            fs.copyFile(oldpath, newpath, function (err) {
              if (err){
                res.write("err");
                res.end();
                throw err;
              }else{
                const srcs = {"Club info":"Club_Info","Matches Heads":"Matches_Heads","La pieuvre":"La_pieuvre","BDL":"BDL","Lycéens humanitaires":"humanitaire"}
                let src = srcs[group]
                User.sendNotifAll(title,null,'/asso/post_image/'+ id+extname,"asso/"+src)// "/asso/"+src+"/Images/logo.jpg"
                funcDB.setPost(id,user.uuid,group,title,'<img src="/asso/post_image/'+ id+extname +'" class="image_post">',new Date(date))
                res.write('<script>history.back()</script>');
                res.end();
              }
            });
          }else{
            res.write("Il y a une erreur.");
            res.end();
          }
        } catch (error) {}
      });
    } else if (req.url.startsWith('/connexion/oauth2callback')) {
      let q = url.parse(req.url, true).query;
      if (q.error || q.code===undefined) {
        console.log('Error:' + q.error);
      } else {
        try {
          let { tokens } = await oauth2Client.getToken(q.code);
          oauth2Client.setCredentials(tokens);
          var oauth2 = google.oauth2({
            auth: oauth2Client,
            version: 'v2'
          });
          
          let {data} = await oauth2.userinfo.get();
          if(data.email.split("@")[1]=="stemariebeaucamps.fr"){
            let tokenAuth = await (await User.createUser(data.email,data.picture)).createToken()
            res.writeHead(301, { "Location" : address+"index.html?token=" + tokenAuth});
            res.end();        
          } else {
            res.writeHead(301, { "Location" : address+"index.html?err=Il faut une adresse email stemariebeaucamps.fr"});
            res.end();
          }
        } catch (e) {
          console.error(e);
          console.error("error:main 1");
          res.writeHead(301, { "Location" : address+"index.html?err=Erreur inconnue"});
          res.end();
        }
      }
    } else {
      let [file,extName,err404] = await generatePage(req.url)
      
      // show the version in the html files
      if (extName === '.html' && typeof file === 'string') {
        file = file.replace('{{VERSION}}', appVersion);
      }

      try {
        if (!req.url.startsWith('/asso/post_image/') && !req.url.startsWith('/profile_picture/') && (extName == '.jpg' || extName == '.png' || extName == '.ico' || extName == '.ttf' || extName == '.svg' || extName == '.gif' || extName == '.mp4')) {
          res.writeHead(200, {
            'Content-Type': mimeTypesFunc(extName),
            'Cache-Control': isLocal ? 'no-store' : 'public, max-age=604800'
          }); // 604800sec = 7jours en prod
          res.write(file, 'binary');
          res.end();
        } else if (extName == '.html' || extName == '.css' || extName == '.js') {
          if (!err404) {
            res.writeHead(200, {
              'Content-Type': mimeTypesFunc(extName),
              'Cache-Control': isLocal ? 'no-store' : 'public, max-age=43200'
            }); // 43200sec = 12h en prod
            res.end(file);
          } else if (isLocal) {
            res.writeHead(404, { 'Cache-Control': 'no-store' });
            res.end(file);
          } else {
            res.writeHead(404);
            res.end(file);
          }
        } else {
          const headers = { 'Content-Type': mimeTypesFunc(extName) };
          if (isLocal) headers['Cache-Control'] = 'no-store';
          res.writeHead(200, headers);
          res.end(file);
        }
      } catch (e) { console.error(e); console.error("error:main 2"); }
    }
  }).listen(3000);
  
  io = new Server(server)
  funcSocketAdmin.init(io)
  io.of("/admin").on("connection", async (socket) => {
    if (await cateringAccess.isCateringToken(db, socket.handshake.auth && socket.handshake.auth.token)) {
      socket.disconnect(true)
      return
    }
    let user = await User.searchToken(socket.handshake.auth.token)

    if(await user.admin > 0){
      funcSocketAdmin.setMyAdminMode(socket,user)
      funcSocketAdmin.addGlobalPoint(socket,user)
      funcSocketAdmin.addPersonalPoint(socket,user)
      funcSocketAdmin.getGlobalPoint(socket,user)
      funcSocketAdmin.setBanderole(socket,user)
      funcSocketAdmin.setMidiInfo(socket,user)
      funcSocketAdmin.getGroupAndClasse(socket,user)
      funcSocketAdmin.getGroupsSlots(socket,user)
      funcSocketAdmin.setGroupsSlots(socket,user)
      funcSocketAdmin.scan(socket,user)
      funcSocketAdmin.setDorI(socket,user)
      funcSocketAdmin.delDorI(socket,user)
      funcSocketAdmin.setPermOuvert(socket,user)
      funcSocketAdmin.delPermDemande(socket,user)
      funcSocketAdmin.setPermInscrit(socket,user)
      funcSocketAdmin.startAlgo(socket,user)
      funcSocketAdmin.setUser(socket,user)
      funcSocketAdmin.getScoreList(socket,user)
      funcSocketAdmin.delPersonalPoint(socket,user)
      funcSocketAdmin.delGlobalPoint(socket,user)
      funcSocketAdmin.copyKey(socket,user)
      funcSocketAdmin.removeUser(socket,user)
      funcSocketAdmin.addPret(socket,user)
      funcSocketAdmin.finPret(socket,user)
      funcSocketAdmin.commentairePret(socket,user)
      funcSocketAdmin.getPretsActuel(socket,user)
      funcSocketAdmin.getAllPrets(socket,user)
      funcSocketAdmin.getObjetsCatalog(socket, user)
      funcSocketAdmin.saveObjetCatalog(socket, user)
      funcSocketAdmin.removeObjetCatalog(socket, user)

      funcSocketAdmin.newCookieSubscription(socket,user)
      funcSocketAdmin.modifCookieSubscription(socket,user)
      funcSocketAdmin.delCookieSubscription(socket,user)
      funcSocketAdmin.getCookieSubscription(socket,user)
      funcSocketAdmin.newCookieTicket(socket,user)
      funcSocketAdmin.modifCookieTicket(socket,user)
      funcSocketAdmin.delCookieTicket(socket,user)
      funcSocketAdmin.getCookieTicket(socket,user)
      funcSocketAdmin.newBan(socket,user)
      funcSocketAdmin.modifBan(socket,user)
      funcSocketAdmin.delBan(socket,user)
      funcSocketAdmin.getBan(socket,user)

      funcSocketAdmin.getUserIsBan(socket,user)
      funcSocketAdmin.getUserHasCookie(socket,user)
      funcSocketAdmin.useCookie(socket,user)

      funcSocketAdmin.pyScanVersion(socket,user)


      funcSocketAdmin.setLieuInfo(socket,user)
      
      funcSocketAdmin.getUserLieu(socket,user)
      funcSocketAdmin.setUserLieu(socket,user)
      funcSocketAdmin.delUserLieu(socket,user)

      funcSocketAdmin.getListUserComplete(socket,user)
      funcSocketAdmin.getListUser(socket,user)
      funcSocketAdmin.setAchievement(socket,user)

      funcSocketAdmin.sendMusic(socket,user)
      funcSocketAdmin.setGroupAndClasse(socket,user)
      funcSocketAdmin.resetDB(socket,user)

      // Menus, fermetures, clôture manuelle et accès restauration.
      funcSocketAdmin.getMenuRange(socket,user)
      funcSocketAdmin.saveMenuOption(socket,user)
      funcSocketAdmin.deleteMenuOption(socket,user)
      funcSocketAdmin.duplicateMenuDay(socket,user)
      funcSocketAdmin.duplicateMenuWeek(socket,user)
      funcSocketAdmin.importMenuCsv(socket,user)
      funcSocketAdmin.getMenuCsvTemplate(socket,user)
      funcSocketAdmin.getMidiFermetures(socket,user)
      funcSocketAdmin.addMidiFermeture(socket,user)
      funcSocketAdmin.removeMidiFermeture(socket,user)
      funcSocketAdmin.forceCloseMidiDay(socket,user)
      funcSocketAdmin.forceCloseMidiSlot(socket,user)
      funcSocketAdmin.getClosureLogs(socket,user)
      funcSocketAdmin.getDayTotalsAdmin(socket,user)
      funcSocketAdmin.listRestaurationTokens(socket,user)
      funcSocketAdmin.createRestaurationToken(socket,user)
      funcSocketAdmin.revokeRestaurationToken(socket,user)
      funcSocketAdmin.rotateRestaurationToken(socket,user)
    }
  })
  io.on("connection", async (socket) => {
    try {
      if (await cateringAccess.isCateringToken(db, socket.handshake.auth && socket.handshake.auth.token)) {
        socket.disconnect(true)
        return
      }
      let user = await User.searchToken(socket.handshake.auth.token)
      funcSocket.id_data(socket,user)
      funcSocket.getBanderole(socket,user)
      funcSocket.log(socket,user)
      funcSocket.getPost(socket,user)
  
      if(user.uuid!=null){
        funcSocket.score(socket,user)
        funcSocket.historiqueScore(socket,user)
        funcSocket.getDataThisCreneau(socket,user)
        funcSocket.getTuto(socket,user)
        funcSocket.setTuto(socket,user)
        funcSocket.getAmis(socket,user)
        funcSocket.setAmis(socket,user)
        funcSocket.getListUserName(socket,user)
        funcSocket.getMyDemande(socket,user)
        funcSocket.setMyDemande(socket,user)
        funcSocket.delMyDemande(socket,user)
        funcSocket.setAmiDemande(socket,user)
        funcSocket.delAmiDemande(socket,user)
        funcSocket.removeMeFromMyFriendRequest(socket,user)
        funcSocket.listDemandes(socket,user)
        funcSocket.listDemandesPerm(socket,user)
        funcSocket.getOuvertPerm(socket,user)
        funcSocket.getMyDemandePerm(socket,user)
        funcSocket.setMyDemandePerm(socket,user)
        funcSocket.delMyDemandePerm(socket,user)
        funcSocket.suppAllToken(socket,user)
        funcSocket.getCookies(socket,user)
        

        funcSocket.setPost(socket,user)
        funcSocket.getPostWithAllLu(socket,user)
        funcSocket.postLu(socket,user)
        funcSocket.delPost(socket,user)

        funcSocket.allHoraireMidi(socket,user)
        funcSocket.allHorairePerm(socket,user)

        funcSocket.subscribeNotification(socket,user)
        funcSocket.existNotificationSubscription(socket,user)

        funcSocket.getMyLieu(socket,user)
        funcSocket.setMyLieu(socket,user)
        funcSocket.setAmiLieu(socket,user)
        funcSocket.delMyLieu(socket,user)
        funcSocket.delAmiLieu(socket,user)
        funcSocket.getLieuList(socket,user)
        funcSocket.getAllLieuList(socket,user)
        
        funcSocket.getLieuInfo(socket,user)
        funcSocket.allHoraireLieu(socket,user)

        funcSocket.getScoreAmi(socket,user)
        funcSocket.setAchievement(socket,user)
        funcSocket.getMidiCalendar(socket,user)
      }
    } catch (e) {console.error(e);console.error("error:main 3");}
  });
  
  io.of("/interruption").on("connection", async (socket) => {})
  io.of("/music").on("connection", async (socket) => {
    socket.on("info", async req => {
      try{
          io.of("/music").emit("info",req);
      }catch(e){console.error("music");}
    });
  })
  
  let isStartupLoop = true;
  async function loop(){
    //renouveler certif ssl
    let now = new Date()
    if(now.getHours()==1 && now.getMinutes()==0){
      exec('sh /home/site/source/ssl_renew.sh', (err, stdout, stderr) => {
        if (err) {
          console.error(err)
          console.error("error:main 4");
          return;
        }
        console.log(`stdout: ${stdout}`);
        console.log(`stderr: ${stderr}`);
      });
    }

    //download images de profil
    if(now.getHours()==2 && now.getMinutes()==0){
      User.download_profile_picture()
    }

    //Subscription Cookie
    const weekMS = 604800000
    let listCookie = await funcDB.getSubscriptionCookie()
    for(const abo of listCookie){
      if(new Date(abo.debut).getTime()<Date.now()){
        let period = abo.period+1
        if(period == 3) period=4

        let maj
        if(abo.maj==null){
          maj = abo.debut
          await funcDB.modifSubscriptionCookie(abo.id,abo.uuid,abo.debut,abo.fin,abo.justificatif,abo.period,abo.cumulatif,abo.nbAdd,abo.quantity+abo.nbAdd,new Date(abo.debut))
        }else{
          maj = abo.maj
        }
        maj = new Date(maj).getTime() + weekMS*period
        if(maj < Date.now() && maj < new Date(abo.fin).getTime()){
          let nouveauCookie = abo.nbAdd
          if(abo.cumulatif) nouveauCookie+=abo.quantity
          await funcDB.modifSubscriptionCookie(abo.id,abo.uuid,abo.debut,abo.fin,abo.justificatif,abo.period,abo.cumulatif,abo.nbAdd,nouveauCookie,new Date(maj))
        }else if(new Date(abo.fin).getTime() < Date.now() && !abo.cumulatif){
          await funcDB.modifSubscriptionCookie(abo.id,abo.uuid,abo.debut,abo.fin,abo.justificatif,abo.period,abo.cumulatif,abo.nbAdd,0,abo.maj)
        }
      }
    }

    // Ferme les réservations à 15 h, même si le serveur était arrêté.
    try {
      const closedResults = await closureService.runScheduledClosures(db, {
        now: new Date(),
        triggerType: isStartupLoop ? 'CATCHUP' : 'AUTO',
      });
      if (closedResults.length > 0) {
        console.log(`[cloture] ${closedResults.length} créneau(x) clôturé(s)`);
      }
    } catch (err) {
      console.error('[cloture] erreur job automatique:', err);
    }
    isStartupLoop = false;

    //supprime automatiquement les tokens
    db.all("SELECT * FROM token", async(err, data) => {
      try {
        if(data!=undefined){
          data.forEach(e=>{
            if((new Date(e.last_use).getTime()-(Date.now()-1000*3600*24*7))<0){
              db.run("delete from token WHERE token=?",[e.token])
            }
          })
        }
      }catch(e){console.error("error:main 6");resolve(null)}
    })

    setTimeout(loop, 60000);
  }
  loop()
})
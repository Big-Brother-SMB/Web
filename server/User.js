const uuidG = require('uuid');
const { randomBytes } = require('node:crypto');
const webpush = require('web-push');
const fs = require('fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const funcDB = require('./functionsDB.js');
const { get, run } = require('./midi/dbHelpers.js');
const { subscribe } = require('diagnostics_channel');

const SUPER_ADMIN_UUID = 'admin-uuid-777';
const MAX_PROFILE_PICTURE_BYTES = 2 * 1024 * 1024;
const PROFILE_PICTURE_HOSTS = new Set(['lh3.googleusercontent.com', 'foyerlycee.stemariebeaucamps.fr']);
const PROFILE_PICTURE_REDIRECTS = new Set([301, 302, 303, 307, 308]);
const PROFILE_PICTURE_SIGNATURES = new Map([
  ['image/jpeg', [[0, Buffer.from('ffd8ff', 'hex')]]],
  ['image/png', [[0, Buffer.from('89504e470d0a1a0a', 'hex')]]],
  ['image/webp', [[0, Buffer.from('RIFF')], [8, Buffer.from('WEBP')]]],
]);
const ALLOWED_ACHIEVEMENTS = new Set(['gold', 'anniversaire', 'troll', 'zelda', 'carnaval']);
const ALLOWED_USER_COLUMNS = new Set([
  'first_name', 'last_name', 'email', 'code_barre', 'classe', 'tuto', 'admin', 'birthday', 'birthmonth',
]);

const codeJsonPath = path.join(__dirname,"..","..","code.json");
const jsonObj = fs.existsSync(codeJsonPath)
  ? JSON.parse(fs.readFileSync(codeJsonPath))
  : (process.env.NODE_ENV === 'test' ? {} : (() => { throw new Error(`Missing config file: ${codeJsonPath}`); })());
const py_token = jsonObj.admin
const address = jsonObj.address
const VAPID_PRIVATE_KEY = jsonObj.vapidPrivateKey
const VAPID_PUBLIC_KEY = jsonObj.vapidPublicKey

let db

async function fetchProfilePicture(imageURL, signal) {
  let url = new URL(imageURL);
  for (let redirects = 0; redirects <= 10; redirects++) {
    if (url.protocol !== 'https:' || !PROFILE_PICTURE_HOSTS.has(url.hostname) ||
        url.port || url.username || url.password) {
      throw new Error('Unapproved profile picture URL');
    }

    const response = await fetch(url, { signal, redirect: 'manual' });
    if (!PROFILE_PICTURE_REDIRECTS.has(response.status)) return response;

    await response.body?.cancel();
    const location = response.headers.get('location');
    if (!location) throw new Error('Missing profile picture redirect URL');
    url = new URL(location, url);
  }
  throw new Error('Too many profile picture redirects');
}

async function* validateProfilePicture(chunks, signatures) {
  const headerSize = Math.max(...signatures.map(([offset, bytes]) => offset + bytes.length));
  const header = Buffer.alloc(headerSize);
  let headerBytes = 0;
  let size = 0;
  for await (const chunk of chunks) {
    size += chunk.length;
    if (size > MAX_PROFILE_PICTURE_BYTES) throw new Error('Profile picture is too large');

    if (headerBytes === headerSize) {
      yield chunk;
      continue;
    }

    const count = Math.min(headerSize - headerBytes, chunk.length);
    header.set(chunk.subarray(0, count), headerBytes);
    headerBytes += count;
    if (headerBytes < headerSize) continue;

    if (!signatures.every(([offset, bytes]) => bytes.equals(header.subarray(offset, offset + bytes.length)))) {
      throw new Error('Invalid profile picture signature');
    }
    yield header;
    if (count < chunk.length) yield chunk.subarray(count);
  }
  if (headerBytes < headerSize) throw new Error('Incomplete profile picture signature');
}

module.exports = class User{
  static setDB(newdb){
    db=newdb;
  }

  static isAllowedAchievement(event) {
    return ALLOWED_ACHIEVEMENTS.has(event);
  }

  static isValidAccountId(uuid) {
    return uuid === SUPER_ADMIN_UUID || uuidG.validate(uuid);
  }

  constructor(uuid){
      this.uuid=uuid
  }

  static search(code_barre){
      return new Promise(function(resolve, reject) {
        try {
          db.get("SELECT * FROM users WHERE code_barre=?",[code_barre], (err, data) => {
              try{
                  if(data!=undefined){
                      resolve(new User(data.uuid))
                  }else{
                      resolve(null)
                  }
              }catch(e){console.error("U");;console.log('d1');;resolve(null)}
          })
          setTimeout(reject,10000)
        } catch (e) {console.error("U");;console.log('d2');}
      })
  }
  
  //user et  plus
  static createUser(email,picture){
      return new Promise(function(resolve, reject) {
        try{
          let uuid = uuidG.v4()
          if(email == "super.admin@admin.super"){
            uuid = SUPER_ADMIN_UUID
          }
          db.get("SELECT * FROM 'users' where email=?",[email], (err, data) => {
              try{
                  if(data==undefined){
                      let emailT=email.split("@")
                      let tName=emailT[0].split(".")
                      let first_name=tName[0]
                      let last_name=""
                      if(tName.length>=2){
                          last_name=tName[1]
                      }
                      first_name=first_name[0].toUpperCase()+first_name.slice(1)
                      last_name=last_name.toUpperCase();
                      db.run("INSERT INTO users(email,uuid,first_name,last_name,admin,picture,verify) VALUES(?,?,?,?,0,?,0)", [email,uuid,first_name,last_name,picture])
                  }else{
                      uuid=data.uuid
                      console.log(email,data.classe, uuid)
                      db.run("UPDATE users SET picture=? where email=?", [picture,email])
                  }
                  resolve(new User(uuid))
              }catch(e){console.error("U");;console.log('d3');;resolve(null)}
          })
          setTimeout(reject,10000)
        } catch (e) {console.error("U");;console.log('d4');}
      })
  }

  async createToken(){
    const token = randomBytes(32).toString('base64url');
    const date = new Date();
    await run(db, "INSERT INTO token(token,uuid,creation,last_use) VALUES(?,?,?,?)", [token, this.uuid, date, date]);
    return token;
  }
  
  suppAllToken(){
      db.run("delete from token WHERE uuid=?",[this.uuid])
  }

  static searchToken(token){
    return new Promise(function(resolve, reject) {
      try{
      db.get("SELECT uuid FROM token where token=?",[token], async(err, data) => {
        try {
          if(data!=undefined){
            db.run("UPDATE token SET last_use=? where token=?",[new Date(),token])
            resolve(new User(data.uuid))
          }else if(py_token==token){
            let user = await User.createUser("super.admin@admin.super","https://foyerlycee.stemariebeaucamps.fr/assets/nav_bar/admin.png")

            if(!(await user.admin)){
              user.admin=1
            }
            user.admin_permission = undefined
            resolve(user)
          }else{
            resolve(new User(null))
          }
        }catch(e){console.error("U");;console.log('d6');;resolve(null)}
      })
      setTimeout(reject,10000)
      } catch (e) {console.error("U");;console.log('d7');}
    })
  }

  async subscribeNotification(subscribe){
    let uuid = this.uuid
    let subscription_id = uuidG.v4()
    let date = new Date()
    db.get("SELECT * FROM users_notification_subscription where uuid=? and endpoint=? and p256dh=? and auth=?",[uuid,subscribe.endpoint,subscribe.keys.p256dh,subscribe.keys.auth], async(err, data) => {
      try {
        if(data==undefined){
          db.run("INSERT INTO users_notification_subscription(subscription_id,uuid,endpoint,p256dh,auth,creation,last_use) VALUES(?,?,?,?,?,?,?)", [subscription_id,uuid,subscribe.endpoint,subscribe.keys.p256dh,subscribe.keys.auth,date,date])
        }
      }catch(e){console.error("U");;console.log('d6');;resolve(null)}
    })
    return
  }
  async existNotificationSubscription(){
    let uuid = this.uuid
    return new Promise(function(resolve, reject) {
      db.get("SELECT * FROM users_notification_subscription where uuid=?",[uuid], async(err, data) => {
        try {
          if(data!=undefined){
            resolve(true)
          }else{
            resolve(false)
          }
        }catch(e){console.error("U");;console.log('d6');resolve(null)}
      })
      setTimeout(reject,10000)
    })
  }

  static async download_profile_picture(){
    try {
      let users_list = await User.listUserComplete();
      const dirPath = path.resolve(__dirname, "..", "sources", "profile_picture");

      for (const user of users_list) {
        let stagingDir;
        try {
          if (!User.isValidAccountId(user.uuid)) throw new Error('Invalid profile picture account');
          const imageURL = user.picture || 'https://lh3.googleusercontent.com/a/default-user=s96-c';

          const fileName = user.uuid + '.jpg';
          const filePath = path.resolve(dirPath, fileName);
          if (!filePath.startsWith(dirPath + path.sep)) throw new Error('Invalid profile picture path');
          const signal = AbortSignal.timeout(10000);
          const response = await fetchProfilePicture(imageURL, signal);
          if (!response.ok || !response.body) {
            await response.body?.cancel();
            throw new Error(`Profile picture download failed (HTTP ${response.status})`);
          }

          const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
          const signatures = PROFILE_PICTURE_SIGNATURES.get(contentType);
          if (!signatures) {
            await response.body.cancel();
            throw new Error('Invalid profile picture content type');
          }

          await fs.promises.mkdir(dirPath, { recursive: true });
          stagingDir = await fs.promises.mkdtemp(path.join(path.dirname(dirPath), '.profile-download-'));
          const stagedFile = path.join(stagingDir, fileName);
          await pipeline(response.body, chunks => validateProfilePicture(chunks, signatures),
            fs.createWriteStream(stagedFile, { flags: 'wx' }), { signal });

          await fs.promises.rename(stagedFile, filePath);
          console.log(`Image saved for user ${user.uuid}`);
        } catch (error) {
          console.error(`Error processing user ${user.uuid}:`, error);
        } finally {
          if (stagingDir) {
            await fs.promises.rm(stagingDir, { recursive: true, force: true }).catch(error => {
              console.error('Error cleaning up profile picture download:', error);
            });
          }
        }
      }
    } catch (error) {
      console.error('Error fetching user list:', error);
    }
  }

  async sendNotif(title,body,icon,url){
    let uuid = this.uuid
    db.all("SELECT * FROM users_notification_subscription where uuid=?",[uuid], async(err, data) => {
      try {
        data.forEach(subscription=>{
          const pushSubscription = {
            endpoint: subscription.endpoint,
            keys: {
              auth: subscription.auth,
              p256dh: subscription.p256dh
            }
          };

          const payload = {
            title: title,
            body: body,
            badge: "/assets/logo.png",
            icon: icon,
            user_id: uuid,
            data: {
              url:address + url
            }
          };
          
          const options = {
            vapidDetails: {
                subject: 'mailto:example_email@example.com',
                publicKey: VAPID_PUBLIC_KEY,
                privateKey:VAPID_PRIVATE_KEY
            },
            TTL: 60,
          };
          webpush.sendNotification(pushSubscription, JSON.stringify(payload), options).then((_) => {
            console.log('SENT NOTIF!!!');
          }).catch((_) => {
            db.run("delete from users_notification_subscription WHERE subscription_id=?",[subscription.subscription_id])
            console.log('ERROR NOTIF!!!');
            console.error(_)
          });
        })
      }catch(e){console.error("U");;console.log('d6');;resolve(null)}
    })
  }

  static async sendNotifAll(title,body,icon,url){
    db.all("SELECT * FROM users_notification_subscription", async(err, data) => {
      try {
        data.forEach(subscription=>{
          const pushSubscription = {
            endpoint: subscription.endpoint,
            keys: {
              auth: subscription.auth,
              p256dh: subscription.p256dh
            }
          };
          const payload = {
            title: title,
            body: body,
            badge: "/assets/logo.png",
            icon: icon,
            user_id: subscription.uuid,
            data: {
              url:address + url
            }
          };
          
          const options = {
            vapidDetails: {
                subject: 'mailto:example_email@example.com',
                publicKey: VAPID_PUBLIC_KEY,
                privateKey:VAPID_PRIVATE_KEY
            },
            TTL: 60,
          };
          webpush.sendNotification(pushSubscription, JSON.stringify(payload), options).then((_) => {
            console.log('SENT NOTIF!!!');
          }).catch((_) => {
            db.run("delete from users_notification_subscription WHERE subscription_id=?",[subscription.subscription_id])
            console.log('ERROR NOTIF!!!');
            console.error(_)
          });
        })
      }catch(e){console.error("U");;console.log('d6');;resolve(null)}
    })
  }

  static listUserName(){
      return new Promise(function(resolve, reject) {
        try{
          db.all("SELECT uuid,first_name,last_name FROM users ORDER BY first_name ASC, last_name ASC, uuid ASC", (err, data) => {
              try{
                  if(data!=undefined){
                      resolve(data)
                  }else{
                      resolve([])
                  }
              }catch(e){console.error("U");;console.log('d8');;resolve([])}
          })
          setTimeout(reject,10000)
        } catch (e) {console.error("U");;console.log('d9');}
      })
  }

  static listUser(){
    return new Promise(function(resolve, reject) {
      try{
        db.all("SELECT * FROM users ORDER BY first_name ASC, last_name ASC, uuid ASC", (err, data) => {
            try{
                if(data!=undefined){
                    resolve(data)
                }else{
                    resolve([])
                }
            }catch(e){console.error("U");;console.log('d8');;resolve([])}
        })
        setTimeout(reject,10000)
      } catch (e) {console.error("U");;console.log('d9');}
    })
  }

  
  static listUserComplete(){
    return new Promise(function(resolve, reject) {
        db.all("SELECT users.[uuid] AS real_uuid,* FROM users LEFT JOIN admin_permission ON users.uuid = admin_permission.uuid LEFT JOIN user_groups ON users.uuid = user_groups.uuid ORDER BY first_name ASC, last_name ASC, uuid ASC;", async (err, data) => {
          try{
              if(data!=undefined){
                let utilisateur = {}
                let list = []
                for(let i in data){
                  if(utilisateur.real_uuid != data[i].real_uuid || i==0){
                    if(i!=0) list.push(utilisateur)
                    utilisateur = { ...data[i]}
                    delete utilisateur.group2
                    utilisateur.groups = []
                    utilisateur.uuid = utilisateur.real_uuid
                    //admin_permission
                    utilisateur.admin_permission = {uuid:utilisateur.real_uuid , groupe_permission:utilisateur.groupe_permission, pass:utilisateur.pass, foyer_repas:utilisateur.foyer_repas, foyer_perm:utilisateur.foyer_perm, banderole:utilisateur.banderole, user_editor:utilisateur.user_editor, messagerie:utilisateur.messagerie, cookie:utilisateur.cookie, admin_only:utilisateur.admin_only, localisation:utilisateur.localisation, CDI:utilisateur.CDI, "Aumônerie":utilisateur["Aumônerie"], DOC:utilisateur.DOC, "Audio":utilisateur["Audio"], Tutorat:utilisateur.Tutorat, "City_stade":utilisateur["City_stade"], "Bien_être":utilisateur["Bien_être"]}
                    delete utilisateur.groupe_permission
                    delete utilisateur.pass
                    delete utilisateur.foyer_repas
                    delete utilisateur.foyer_perm
                    delete utilisateur.banderole
                    delete utilisateur.user_editor
                    delete utilisateur.messagerie
                    delete utilisateur.cookie
                    delete utilisateur.admin_only
                    delete utilisateur.localisation
                    delete utilisateur.CDI
                    delete utilisateur["Aumônerie"]
                    delete utilisateur.DOC
                    delete utilisateur["Audio"]
                    delete utilisateur.Tutorat
                    delete utilisateur["City_stade"]
                    delete utilisateur["Bien_être"]

                    utilisateur.ban = null
                  }
                  if(data[i].group2!=null){
                    utilisateur.groups.push(data[i].group2)
                  }
                }
                list.push(utilisateur)
                for(let i in list){
                  delete list[i].real_uuid
                }
                db.all("SELECT * FROM users LEFT JOIN ban ON users.uuid = ban.uuid ORDER BY first_name ASC, last_name ASC, uuid ASC;", async (err, data) => {
                  try{
                      if(data!=undefined){
                        let iUser = 0
                        for(let i in data){
                          if(list[iUser].uuid != data[i].uuid){
                            iUser++
                          }
                          if(new Date(data[i].fin).getTime()>Date.now() && new Date(data[i].debut).getTime()<Date.now()){
                            list[iUser].ban = {id:data[i].id,uuid:data[i].uuid,debut:data[i].debut,fin:data[i].fin,justificatif:data[i].justificatif}
                          }
                        }
                      }
                      resolve(list)
                  }catch(e){
                    console.error(e);
                    console.log('d12');
                    resolve([]);
                  }
                })
              }else{
                resolve([])
              }
          }catch(e){
            console.error(e);
            console.log('d12');
            resolve([]);
          }
        })
        setTimeout(reject,20000)
    })
  }

  #getInfo(key){
      let uuid=this.uuid
      return new Promise(function(resolve, reject) {
          db.get("SELECT * FROM users where uuid=?",[uuid], (err, data) => {
              try{
                if(data!=undefined){
                  resolve(data[key])
                }else{
                  resolve(null)
                }
              }catch(e){console.error("U");;console.log('d13');;resolve(null)}
          })
          setTimeout(reject,10000)
      })
  }
  #setInfo(key,value){
    if (!ALLOWED_USER_COLUMNS.has(key)) throw new Error('Invalid user column');
    let uuid=this.uuid
    db.get("SELECT * FROM users where uuid=?",[uuid], (err, data) => {
        if(data!=undefined){
            db.run("UPDATE users SET "+ key +"=? where uuid=?",[value,uuid])
        }
    })
  }

  get all(){
      let uuid = this.uuid
      let groups = this.groups
      let admin_permission = this.admin_permission
      let achievement = this.achievement
      return new Promise(function(resolve, reject) {
          db.get("SELECT * FROM users where uuid=?",[uuid], async (err, data) => {
              try{
                  if(data!=undefined){
                      data.groups = await groups
                      data.admin_permission = await admin_permission
                      data.achievement = await achievement
                      resolve(data)
                  }else{
                      resolve(null)
                  }
              }catch(e){console.error("U");;console.log('d14');resolve(null)}
          })
          setTimeout(reject,10000)
      })
  }

  set all(args){
    if(args.mode_addCSV){
      db.run("UPDATE users SET first_name=?, last_name=?, code_barre=?, classe=?, birthday=?, birthmonth=?, verify=? WHERE uuid=?",[args.first_name,args.last_name,args.code_barre,args.classe,args.birthday,args.birthmonth,args.verify,this.uuid])
    }else{
      db.run("UPDATE users SET first_name=?, last_name=?, code_barre=?, classe=?, admin=?, birthday=?, birthmonth=?, verify=? WHERE uuid=?",[args.first_name,args.last_name,args.code_barre,args.classe,args.admin,args.birthday,args.birthmonth,args.verify,this.uuid])
      this.admin_permission = args.admin_permission
    }
    this.groups = args.listGroups
  }

  get first_name()   {
      return this.#getInfo("first_name")
  }
  set first_name(value)   {
      this.#setInfo("first_name",value)
  }

  get last_name()   {
    return this.#getInfo("last_name")
  }
  set last_name(value)   {
      this.#setInfo("last_name",value)
  }

  get email()   {
    return this.#getInfo("email")
  }
  set email(value)   {
      this.#setInfo("email",value)
  }

  get code_barre()   {
    return this.#getInfo("code_barre")
  }
  set code_barre(value)   {
      this.#setInfo("code_barre",value)
  }

  get classe()   {
    return this.#getInfo("classe")
  }
  set classe(value)   {
      this.#setInfo("classe",value)
  }

  get tuto()   {
    return this.#getInfo("tuto")
  }
  set tuto(value)   {
      this.#setInfo("tuto",value)
  }

  get admin()   {
      return this.#getInfo("admin")
  }
  set admin(value)   {
      this.#setInfo("admin",value)
  }

  get birthday()   {
    return this.#getInfo("birthday")
  }
  set birthday(value)   {
      this.#setInfo("birthday",value)
  }

  get birthmonth()   {
    return this.#getInfo("birthmonth")
  }
  set birthmonth(value)   {
      this.#setInfo("birthmonth",value)
  }

  get achievement(){
    let uuid=this.uuid
    return new Promise(function(resolve, reject) {
        db.get("SELECT * FROM achievement where uuid=?",[uuid], (err, data) => {
            try{
              if(data!=undefined){
                resolve(data)
              }else{
                resolve({})
              }
            }catch(e){console.error("U");;console.log('d13');;resolve(null)}
        })
        setTimeout(reject,10000)
    })
  }
  set achievement(value){
    if (!Array.isArray(value)) throw new Error('Invalid achievement column');
    const [column, enabled] = value;
    if (!ALLOWED_ACHIEVEMENTS.has(column)) throw new Error('Invalid achievement column');
    const flag = enabled ? 1 : 0;
    let uuid=this.uuid
    db.get("SELECT * FROM achievement where uuid=?",[uuid], (err, data) => {
        if(data!=undefined){
            db.run("UPDATE achievement SET "+ column +"=? where uuid=?",[flag,uuid])
        } else{
            db.run("INSERT INTO achievement(uuid," + column + ") VALUES (?,?)",[uuid,flag])
        }
    })
  }

  get amis(){
      let uuid=this.uuid
      return new Promise(function(resolve, reject) {
          db.all("SELECT * FROM amis WHERE uuid=?",[uuid], async (err, data) => {
              try{
                  if(data!=undefined){
                      let list=[]
                      await data.forEach(async e=>{
                          list.push(new Promise(function(resolve, reject) {
                            db.get("SELECT * FROM amis WHERE uuid=? and ami=?",[e.ami,uuid], (err, data2) => {
                              if(data2!=undefined){
                                if(data2.procuration==1){
                                  resolve({uuid:e.ami,IgiveProc:e.procuration,HeGiveMeProc:1})
                                }else{
                                  resolve({uuid:e.ami,IgiveProc:e.procuration,HeGiveMeProc:0})
                                }
                              }else{
                                resolve({uuid:e.ami,IgiveProc:e.procuration,HeGiveMeProc:null})
                              }
                            })
                          }))
                      })
                      resolve(await Promise.all(list))
                  }else{
                      resolve([])
                  }
              }catch(e){console.error("U");;console.log('d15');;resolve([])}
          })
          setTimeout(reject,10000)
      })
  }
  set amis(list){
      let uuid=this.uuid
      db.serialize(()=>{
        db.run("delete from amis WHERE uuid=?",[uuid])
        list.forEach(e=>{
            db.run("INSERT INTO amis(uuid,ami,procuration) VALUES (?,?,?)",[uuid,e.uuid,e.IgiveProc])
        })
      })
  }

  get groups(){
      let uuid=this.uuid
      return new Promise(function(resolve, reject) {
          db.all("SELECT * FROM user_groups where uuid=?",[uuid], (err, data) => {
              try{
                  if(data!=undefined){
                      let list=[]
                      data.forEach(e=>{
                          list.push(e.group2)
                      })
                      resolve(list)
                  }else{
                      resolve([])
                  }
              }catch(e){console.error("U");;console.log('d16');;resolve([])}
          })
          setTimeout(reject,10000)
      })
  }
  set groups(list){
      let uuid=this.uuid
      db.serialize(()=>{
          db.run("delete from user_groups where uuid=?",[uuid])
          list.forEach(e=>{
              db.run("INSERT INTO user_groups(uuid,group2) VALUES (?,?)",[uuid,e])
          })
      })
  }

  get admin_permission(){
    let uuid=this.uuid
    return new Promise(async function(resolve, reject) {
        db.get("SELECT * FROM admin_permission where uuid=?",[uuid], (err, data) => {
            try{
              data = User.obj_groupe_permission(data,uuid)
              resolve(data)
            }catch(e){console.error("U");;console.log('d16');;resolve([])}
        })
        setTimeout(reject,10000)
    })
  }

  static obj_groupe_permission(obj,uuid){
    if(obj==undefined || obj.groupe_permission==1){
      //DEV
      return {uuid:uuid,groupe_permission:1,pass:1,foyer_repas:2,foyer_perm:2,banderole:1,user_editor:1,messagerie:1,cookie:2,admin_only:0,localisation:2,CDI:2,Aumônerie:2,DOC:2,Audio:2,Tutorat:2,City_stade:2,"Bien_être":2}
    }else if(obj.groupe_permission==2){
      //Foyer
      return {uuid:uuid,groupe_permission:2,pass:1,foyer_repas:2,foyer_perm:2,banderole:1,user_editor:1,messagerie:0,cookie:2,admin_only:1,localisation:0,CDI:0,Aumônerie:0,DOC:0,Audio:0,Tutorat:0,City_stade:0,"Bien_être":0}
    }else if(obj.groupe_permission==3){
      //Perm
      return {uuid:uuid,groupe_permission:3,pass:1,foyer_repas:0,foyer_perm:1,banderole:0,user_editor:0,messagerie:0,cookie:1,admin_only:1,localisation:2,CDI:2,Aumônerie:1,DOC:1,Audio:2,Tutorat:2,City_stade:2,"Bien_être":2}
    }else if(obj.groupe_permission==4){
      //Responsable
      return {uuid:uuid,groupe_permission:4,pass:0,foyer_repas:0,foyer_perm:1,banderole:1,user_editor:1,messagerie:0,cookie:1,admin_only:1,localisation:2,CDI:2,Aumônerie:2,DOC:2,Audio:2,Tutorat:2,City_stade:2,"Bien_être":2}
    }
    return obj
  }

  set admin_permission(obj){
    let uuid = this.uuid
    let user = this
    obj = User.obj_groupe_permission(obj,uuid)
    db.get("SELECT * FROM admin_permission where uuid=?",[uuid], async (err, data) => {
      try {
        if(await user.admin == 0 || await user.admin == null) return
        if(data!=undefined){
          db.run("UPDATE admin_permission SET groupe_permission=?,pass=?,foyer_repas=?,foyer_perm=?,banderole=?,user_editor=?,messagerie=?,cookie=?,admin_only=?,localisation=?,CDI=?,Aumônerie=?,DOC=?,Audio=?,Tutorat=?,City_stade=?, Bien_être=? WHERE uuid=?"
          ,[obj.groupe_permission,obj.pass,obj.foyer_repas,obj.foyer_perm,obj.banderole,obj.user_editor,obj.messagerie,obj.cookie,obj.admin_only,obj.localisation,obj.CDI,obj.Aumônerie,obj.DOC,obj.Audio,obj.Tutorat,obj.City_stade,obj.Bien_être,uuid])
        }else{
          db.run("INSERT INTO admin_permission(uuid,groupe_permission,pass,foyer_repas,foyer_perm,banderole,user_editor,messagerie,cookie,admin_only,localisation,CDI,Aumônerie,DOC,Audio,Tutorat,City_stade,Bien_être) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
          ,[uuid,obj.groupe_permission,obj.pass,obj.foyer_repas,obj.foyer_perm,obj.banderole,obj.user_editor,obj.messagerie,obj.cookie,obj.admin_only,obj.localisation,obj.CDI,obj.Aumônerie,obj.DOC,obj.Audio,obj.Tutorat,obj.City_stade,obj.Bien_être])
        }
      }catch(e){console.error("U");;console.log('d17');}
    })
  }
//
  //demandes
  getMidiDemande(semaine,creneau){
    let uuid = this.uuid
    return new Promise(function(resolve, reject) {
      db.get("SELECT * FROM midi_list WHERE semaine=? and creneau=? and uuid=?",[semaine,creneau,uuid], (err, data) => {
        try {
          if(data!=undefined){
            db.all("SELECT * FROM midi_amis WHERE semaine=? and creneau=? and uuid=?",[semaine,creneau,uuid], (err2, data2) => {
              let list=[]
              if(!err2 && Array.isArray(data2)){
                data2.forEach(e=>{
                  list.push(e.amis)
                })
              }
              data["amis"]=list
              if(!data.statut){
                data.statut = data.DorI == 1 ? 'SELECTIONNEE' : 'EN_ATTENTE'
              }
              resolve(data)
            })
          }else{
            resolve({})
          }
        }catch(e){console.error("U");console.log('d17');resolve({})}
      })
      setTimeout(reject,10000)
    })
  }
  async setMidiDemande(semaine,creneau,amis,DorI,scan,sandwich,meta={}){
    const key = [semaine, creneau, this.uuid]
    const nowIso = new Date().toISOString()
    const existing = await get(db, 'SELECT * FROM midi_list WHERE semaine=? AND creneau=? AND uuid=?', key)
    const finalSandwich = sandwich ?? existing?.sandwich ?? null
    const optionId = meta?.menuOptionId !== undefined ? meta.menuOptionId : existing?.menu_option_id ?? null
    const repas = meta?.repas !== undefined ? meta.repas : existing?.repas ?? null
    const statut = meta?.statut || (DorI ? 'SELECTIONNEE' : 'EN_ATTENTE')

    if (existing) {
      const editable = meta?.requireEditable
        ? " AND COALESCE(DorI, 0) <> 1 AND COALESCE(statut, '') NOT IN ('SELECTIONNEE', 'NON_SELECTIONNEE')"
        : ''
      const result = await run(db,
        'UPDATE midi_list SET scan=?,DorI=?,sandwich=?,statut=?,menu_option_id=?,repas=?,updated_at=? WHERE semaine=? AND creneau=? AND uuid=?' + editable,
        [scan, DorI, finalSandwich, statut, optionId, repas, nowIso, ...key])
      if (meta?.requireEditable && result.changes === 0) return false
    } else {
      await run(db,
        'INSERT INTO midi_list(semaine,creneau,uuid,scan,DorI,sandwich,date,statut,menu_option_id,repas,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        [...key, scan, DorI, finalSandwich, nowIso, statut, optionId, repas, nowIso])
    }

    await run(db, 'DELETE FROM midi_amis WHERE semaine=? AND creneau=? AND uuid=?', key)
    for (const companion of Array.isArray(amis) ? amis : []) {
      await run(db, 'INSERT INTO midi_amis(semaine,creneau,uuid,amis) VALUES (?,?,?,?)', [...key, companion])
    }
    return true
  }

  async removeMidiCompanion(semaine, creneau, companion) {
    const key = [semaine, creneau, this.uuid]
    const result = await run(db, `
      DELETE FROM midi_amis WHERE semaine=? AND creneau=? AND uuid=? AND amis=?
      AND EXISTS (
        SELECT 1 FROM midi_list WHERE semaine=? AND creneau=? AND uuid=?
          AND COALESCE(DorI, 0) = 0 AND COALESCE(statut, '') IN ('', 'EN_ATTENTE')
      )
      AND NOT EXISTS (
        SELECT 1 FROM midi_list WHERE semaine=? AND creneau=? AND uuid=?
          AND (DorI = 1 OR statut IN ('SELECTIONNEE', 'NON_SELECTIONNEE'))
      )
    `, [...key, companion, ...key, ...key])
    return result.changes > 0
  }

  delMidiDemande(semaine,creneau, { soft = false } = {}){
    let uuid = this.uuid
    const nowIso = new Date().toISOString()
    return new Promise((resolve, reject) => {
      db.serialize(()=>{
        if(soft){
          db.run(
            "UPDATE midi_list SET DorI=0, scan=0, statut='ANNULEE', updated_at=? WHERE semaine=? and creneau=? and uuid=?",
            [nowIso,semaine,creneau,uuid],
            (err) => {
              if(err) return reject(err)
              db.run("delete from midi_amis WHERE semaine=? and creneau=? and uuid=?",[semaine,creneau,uuid], (err2) => {
                if(err2) return reject(err2)
                resolve(true)
              })
            }
          )
        } else {
          db.run("delete from midi_list where semaine=? and creneau=? and uuid=?",[semaine,creneau,uuid], (err) => {
            if(err) return reject(err)
            db.run("delete from midi_amis WHERE semaine=? and creneau=? and uuid=?",[semaine,creneau,uuid], (err2) => {
              if(err2) return reject(err2)
              resolve(true)
            })
          })
        }
      })
    })
  }

  //perm
  getPermDemande(semaine,day,creneau){
    let uuid = this.uuid
    return new Promise(function(resolve, reject) {
      db.get("SELECT * FROM perm_list WHERE semaine=? and day=? and creneau=? and uuid=? and DorI=false",[semaine,day,creneau,uuid], (err, data) => {
        try {
          if(data!=undefined){
            resolve(data)
          }else{
            resolve({})
          }
        }catch(e){console.error("U");;console.log('d18');;resolve({})}
      })
      setTimeout(reject,10000)
    })
  }
  async setPermDemande(semaine,day,creneau,group,nb){
    const key = [semaine, day, creneau, this.uuid]
    const existing = await get(db, 'SELECT 1 FROM perm_list WHERE semaine=? AND day=? AND creneau=? AND uuid=? AND DorI=false', key)
    if (existing) {
      await run(db, 'UPDATE perm_list SET group2=?,nb=? WHERE semaine=? AND day=? AND creneau=? AND uuid=? AND DorI=false',
        [group, nb, ...key])
    } else {
      await run(db, 'INSERT INTO perm_list(semaine,day,creneau,uuid,group2,nb,DorI) VALUES (?,?,?,?,?,?,false)',
        [...key, group, nb])
    }
  }
  delPermDemande(semaine,day,creneau){
    let uuid = this.uuid
    db.run("delete from perm_list where semaine=? and day=? and creneau=? and uuid=? and DorI=false",[semaine,day,creneau,uuid])
  }

  //point
  addPersonalPoint(date,name,value){
      db.run("INSERT INTO point_perso(uuid,date,name,value) VALUES (?,?,?,?)",[this.uuid,date,name,value])
  }
  delPersonalPoint(date){
      db.run("delete from point_perso where uuid=? and date=?",[this.uuid,date])
  }
  get listPoint(){
    let uuid=this.uuid
    let moi = this
    return new Promise(function(resolve, reject) {
      let lists={perso:[],global:[],midi:[]}
      db.all("SELECT * FROM point_perso WHERE uuid=?",[uuid], (err, data) => {
          try{
              if(data!=undefined){
                  data.forEach(e=>{
                      lists.perso.push(e)
                  }) 
              }
              db.all("SELECT * FROM point_global", (err, data) => {
                try{
                    if(data!=undefined){
                        data.forEach(e=>{
                          lists.global.push(e)
                        })
                    }
                    db.all("SELECT * FROM midi_list WHERE uuid=? and DorI=True",[uuid], async (err, data) => {
                      try{
                          if(data!=undefined){
                            for (let i in data){
                              let r = await new Promise(async function(resolve2, reject2) {
                                let info=await funcDB.getMidiInfo(data[i].semaine,data[i].creneau)
                                if(info==undefined){
                                  resolve2(undefined)
                                  return
                                }
                                if(info.gratuit_prio){
                                  let groups = await moi.groups
                                  let classe = await moi.classe
                                  if(info.prio.indexOf(classe)!=-1){
                                    info.cout=0
                                  }
                                  groups.forEach(e=>{
                                    if(info.prio.indexOf(e)!=-1){
                                      info.cout=0
                                    }
                                  })
                                }
                                  await new Promise((resolveDB, rejectDB) => {
                                      let dateRepas = data[i].date
                                      // on récupère les créneaux encore en cours
                                      db.all("SELECT * FROM midi_groups WHERE (date_debut IS NULL OR date_debut <= ?) AND (date_fin IS NULL OR date_fin > ?)",[dateRepas, dateRepas] , async (err, data2) => {
                                          try {
                                              if (err) return rejectDB(err)
                                              if (data2 !== undefined) {
                                                  let groups = await moi.groups
                                                  data2.forEach(e => {
                                                      if (groups.includes(e.group2) && e.creneau === info.creneau) {
                                                          info.cout = 0
                                                      }
                                                  })
                                              }
                                              resolveDB()
                                          } catch (e) {console.error("U");;console.log("d22");;resolveDB()}
                                      })
                                  })

                                  if(!data[i].scan && info.ouvert==4){
                                  info.penalite=true
                                  info.cout+=1
                                }
                                resolve2(info)
                              })
                              if(r!=undefined)
                                lists.midi.push(r)
                            }
                          }
                          resolve(lists)
                      }catch(e){console.error("U");;console.log('d19');;resolve([])}
                    })
                }catch(e){console.error("U");;console.log('d20');;resolve([])}
              })
          }catch(e){console.error("U");;console.log('d21');;resolve([])}
      })
      setTimeout(reject,10000)
    })
  }
  get score(){
    let uuid=this.uuid
    let moi = this
    return new Promise(function(resolve, reject) {
      let score=0
      db.all("SELECT * FROM point_perso WHERE uuid=?",[uuid], (err, data) => {
          try{
              if(data!=undefined){
                  data.forEach(e=>{
                      score+=e.value
                  })
              }
              db.all("SELECT * FROM point_global", (err, data) => {
                try{
                    if(data!=undefined){
                        data.forEach(e=>{
                            score+=e.value
                        })
                    }
                    db.all("SELECT * FROM midi_list WHERE uuid=? and DorI=True",[uuid], async (err, data) => {
                      try{
                          if(data!=undefined){
                              for (let i in data){
                                let r = await new Promise(async function(resolve2, reject2) {
                                  let info=await funcDB.getMidiInfo(data[i].semaine,data[i].creneau)
                                  if(info==undefined){
                                    resolve2(undefined)
                                    return
                                  }
                                  if(info.gratuit_prio){
                                    let groups = await moi.groups
                                    let classe = await moi.classe
                                    if(info.prio.indexOf(classe)!=-1){
                                      resolve2(undefined)
                                    }
                                    groups.forEach(e=>{
                                      if(info.prio.indexOf(e)!=-1){
                                        resolve2(undefined)
                                      }
                                    })
                                  }
                                  await new Promise((resolveDB, rejectDB) => {
                                      let dateRepas = data[i].date
                                      // on récupère les créneaux encore en cours
                                      db.all("SELECT * FROM midi_groups WHERE (date_debut IS NULL OR date_debut <= ?) AND (date_fin IS NULL OR date_fin > ?)",[dateRepas, dateRepas] , async (err, data2) => {
                                          try {
                                              if (err) return rejectDB(err)
                                              if (data2 !== undefined) {
                                                  let groups = await moi.groups
                                                  data2.forEach(e => {
                                                      if (groups.includes(e.group2) && e.creneau === info.creneau) {
                                                          info.cout = 0
                                                      }
                                                  })
                                              }
                                              resolveDB()
                                          } catch (e) {console.error("U");;console.log("d22");;resolveDB()}
                                      })
                                  })

                                  if(!data[i].scan && info.ouvert==4){
                                    info.cout+=1
                                  }
                                  resolve2(info)
                                })
                                if(r!=undefined){
                                  score-=r.cout
                                }
                              }
                          }
                          resolve(score)
                      }catch(e){console.error("U");;console.log('d23');;resolve(null)}
                    })
                }catch(e){console.error("U");;console.log('d24');;resolve(null)}
              })
          }catch(e){console.error("U");;console.log('d25');;resolve(null)}
      })
      setTimeout(reject,10000)
    })
  }

  get cookies(){
    let uuid=this.uuid
    return new Promise(function(resolve, reject) {
      let cookies = {ticket:[],abo:[],ban:[]}
      db.all("SELECT * FROM ticket_cookie WHERE uuid=? and date IS NULL",[uuid], (err, data) => {
          try{
              if(data!=undefined){
                  data.forEach(e=>{
                      cookies.ticket.push(e)
                  })
              }
              db.all("SELECT * FROM subscription_cookie WHERE uuid=? ORDER BY cumulatif DESC",[uuid], (err, data) => {
                try{
                    if(data!=undefined){
                      data.forEach(e=>{
                        cookies.abo.push(e)
                      })
                    }
                    db.all("SELECT * FROM ban WHERE uuid=?",[uuid], (err, data) => {
                      try{
                          if(data!=undefined){
                            data.forEach(e=>{
                              cookies.ban.push(e)
                            })
                          }
                          resolve(cookies)
                      }catch(e){console.error("U");;console.log('d24-1');;resolve(null)}
                    })
                }catch(e){console.error("U");;console.log('d24');;resolve(null)}
              })
          }catch(e){console.error("U");;console.log('d25');;resolve(null)}
      })
      setTimeout(reject,10000)
    })
  }

  get ban(){
    let uuid=this.uuid
    return new Promise(function(resolve, reject) {
      db.all("SELECT * FROM ban WHERE uuid=?",[uuid], (err, data) => {
          if (err) return reject(err)
          if(data!=undefined){
            for(const ban of data){
              if(new Date(ban.fin).getTime()>Date.now() && new Date(ban.debut).getTime()<Date.now()){
                resolve(ban)
                return
              }
            }
          }
          resolve(null)
      })
      setTimeout(reject,10000)
    })
  }

  async useCookie(){
    let cookies = await this.cookies
    if(await this.hasCookieBirthDay()){
      await funcDB.addTicketCookie(this.uuid,new Date(),"anniversaire")
      return true
    }
    for(let i in cookies.abo){
      if(cookies.abo[i].quantity>0){
        await funcDB.addTicketCookie(cookies.abo[i].uuid,new Date(),"Abonnement("+ cookies.abo[i].id +"):"+cookies.abo[i].justificatif)
        await funcDB.modifSubscriptionCookie(cookies.abo[i].id,cookies.abo[i].uuid,cookies.abo[i].debut,cookies.abo[i].fin,cookies.abo[i].justificatif,cookies.abo[i].period,cookies.abo[i].cumulatif,cookies.abo[i].nbAdd,cookies.abo[i].quantity-1,cookies.abo[i].maj)
        return true
      }
    }
    if(cookies.ticket.length!=0){
      await funcDB.modifTicketCookie(cookies.ticket[0].id,cookies.ticket[0].uuid,new Date(),cookies.ticket[0].justificatif)
      return true
    }
    return false
  }

  async hasCookie(){
    let cookies = await this.cookies
    if(await this.hasCookieBirthDay()){
      return true
    }
    for(let i in cookies.abo){
      if(cookies.abo[i].quantity>0){
        return true
      }
    }
    if(cookies.ticket.length!=0){
      return true
    }
    return false
  }

  async hasCookieBirthDay(){
    const uuid = this.uuid
    let birthday = await this.birthday
    let birthmonth = await this.birthmonth
    let dateToday = new Date()
    if(birthday==dateToday.getDate() && birthmonth==dateToday.getMonth()+1){
      return await new Promise(function(resolve, reject) {
        db.all("SELECT * FROM ticket_cookie WHERE uuid=?",[uuid], (err, data) => {
          try{
            let test = true
            if(data!=undefined){
                data.forEach(e=>{
                  if(e.justificatif=="anniversaire"){
                    test=false
                  }
                })
            }
            resolve(test)
          }catch(e){console.error(e)}
        })
      })
    }else{
      return false
    }
  }

  //lieu
  getLieu(semaine,day,creneau){
    let uuid=this.uuid
    return new Promise(function(resolve, reject) {
      db.get("SELECT * FROM lieu_list where uuid=? and semaine=? and day=? and creneau=?",[uuid,semaine,day,creneau], (err, data) => {
        try {
          if(data!=undefined){
            resolve(data)
          }else{
            resolve(null)
          }
        }catch(e){console.error("U");;console.log('a-3');resolve(null)}
      })
      setTimeout(reject,10000)
    })
  }

  async setLieu(lieu,semaine,day,creneau,scan){
    const key = [this.uuid, semaine, day, creneau]
    const existing = await get(db, 'SELECT 1 FROM lieu_list WHERE uuid=? AND semaine=? AND day=? AND creneau=?', key)
    if (existing) {
      await run(db, 'UPDATE lieu_list SET lieu=?, scan=? WHERE uuid=? AND semaine=? AND day=? AND creneau=?',
        [lieu, scan, ...key])
    } else {
      await run(db, 'INSERT INTO lieu_list(uuid,semaine,day,creneau,lieu,scan) VALUES (?,?,?,?,?,?)',
        [...key, lieu, scan])
    }
  }

  delLieu(semaine,day,creneau){
    db.run("DELETE FROM lieu_list WHERE uuid=? and semaine=? and day=? and creneau=?",[this.uuid,semaine,day,creneau])
  }

  removeUser(){
    db.run("DELETE FROM achievement WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM admin_permission WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM amis WHERE uuid=? or ami=?",[this.uuid,this.uuid])
    db.run("DELETE FROM ban WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM emprunt WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM lieu_list WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM midi_amis WHERE uuid=? or amis=?",[this.uuid,this.uuid])
    db.run("DELETE FROM midi_list WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM perm_list WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM point_perso WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM post_lu WHERE user=?",[this.uuid])
    db.run("DELETE FROM sondage_menu WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM token WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM user_groups WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM users WHERE uuid=?",[this.uuid])
    db.run("DELETE FROM users_notification_subscription WHERE uuid=?",[this.uuid])
    // post / cookie(ticket/abo)
  }

  //messagerie
  getAllMessages(){
    let uuid=this.uuid
    return new Promise(function(resolve, reject) {
      let msg = {mp:[],news:[],sondage:[]}
      db.all("SELECT * FROM messages WHERE from2=? or to2=?",[uuid,uuid], (err, data) => {
          try{
              if(data!=undefined){
                  msg.mp=data
              }
              db.all("SELECT * FROM news", async (err, data) => {
                try{
                    if(data!=undefined){
                      for (let i in data){
                        let r = await new Promise(async function(resolve2, reject2) {
                          db.get("SELECT * FROM news_lu WHERE id=? and user=?",[data[i].id,uuid], async (err, data2) => {
                            resolve2(data2)
                          })
                        })
                        if(r!=undefined){
                          data[i].lu=r
                        }
                        msg.news.push(data[i])
                      }
                    }
                    db.all("SELECT * FROM sondages", async (err, data) => {
                      try{
                          if(data!=undefined){
                              for (let i in data){
                                let r = await new Promise(async function(resolve2, reject2) {
                                  db.get("SELECT * FROM sondages_reponse WHERE id=? and user=?",[data[i].id,uuid], async (err, data2) => {
                                    resolve2(data2)
                                  })
                                })
                                if(r!=undefined){
                                  data[i].rep=r.reponse
                                }
                                msg.sondage.push(data[i])
                              }
                          }
                          resolve(msg)
                      }catch(e){console.error("U");;console.log('d25');;resolve(null)}
                    })
                }catch(e){console.error("U");;console.log('d26');;resolve(null)}
              })
          }catch(e){console.error("U");;console.log('d27');;resolve(null)}
      })
      setTimeout(reject,10000)
    })
  }

  messageLu(id){
    let uuid =this.uuid
    db.run("UPDATE messages SET lu=true WHERE id=? and to2=?",[id,uuid])
    db.get("SELECT * FROM news_lu WHERE id=? and user=?",[id,uuid], (err, data) => {
      if(data!=undefined){
        db.run("UPDATE news_lu SET lu=true WHERE id=? and user=?",[id,uuid])
      }else{
        db.run("INSERT INTO news_lu(lu,id,user) VALUES (true,?,?)",[id,uuid])
      }
    })
  }

  sondage_reponse(id,rep){
    let uuid = this.uuid
    db.get("SELECT * FROM sondages_reponse WHERE id=? and user=?",[id,uuid], (err, data) => {
      if(data!=undefined){
        db.run("UPDATE sondages_reponse SET reponse=? WHERE id=? and user=?",[rep,id,uuid])
      }else{
        db.run("INSERT INTO sondages_reponse(reponse,id,user) VALUES (?,?,?)",[rep,id,uuid])
      }
    })
  }

  /*addPDF(id,title,group){
    db.run("INSERT INTO pdf(id,from2,group2,title,date) VALUES (?,?,?,?,?)",[id,this.uuid,group,title,new Date()])
  }

  modifPDF(id,title){
    db.run("UPDATE pdf SET title=? where id=?",[title,id])
  }

  suppPDF(id){
    db.run("DELETE FROM pdf WHERE id=?",[id])
  }*/
}

const funcDB = require('./functionsDB.js')
const User = require('./User.js')
const { validate: validateUuid } = require('uuid')
const funcDate = require('./functionsDate.js')
const calendar = require('./midi/calendar.js')
const menuAdapter = require('./midi/menuAdapter.js')
const { get, withTransaction } = require('./midi/dbHelpers.js')

let db = null

function getMidiSlotAvailability(info, window, menuPublished, closure) {
    if (info?.ouvert != null && info.ouvert !== 2) {
        return { open: false, reason: 'Les réservations ne sont pas ouvertes sur ce créneau.' }
    }
    if (closure?.statut === 'CLOTURE') {
        return { open: false, reason: 'Ce créneau est définitivement clôturé.' }
    }
    if (!window.open) return { open: false, reason: window.reason }
    if (!menuPublished) {
        return { open: false, reason: 'Menu non encore publié pour cette journée.' }
    }
    return { open: true, reason: null }
}

async function getMidiDay(week, j, closedDates, now) {
    const date = calendar.dateStrFromWeekAndJ(week, j, now)
    const window = calendar.getSlotWindow(date, closedDates, now)
    const menuOptions = await menuAdapter.getAdapter().getOptionsForDate(date, { activeOnly: true })
    const menuPublished = menuOptions.length > 0
    const slots = await Promise.all([j * 2, j * 2 + 1].map(async creneau => {
        const [info, closure] = await Promise.all([
            funcDB.getMidiInfo(week, creneau),
            get(db, 'SELECT statut, closed_at FROM midi_clotures WHERE date=? AND creneau=?', [date, creneau]),
        ])
        return { info, closure, availability: getMidiSlotAvailability(info, window, menuPublished, closure) }
    }))
    return { j, date, window, menuOptions, menuPublished, slots }
}

async function checkMidiReservationWindow(week, j, h, now = new Date()) {
    const numW = Number(week)
    const numJ = Number(j)
    const numH = Number(h)
    if (!Number.isInteger(numJ) || numJ < 0 || numJ > 3 || (numH !== 0 && numH !== 1)) {
        return { allowed: false, error: 'Créneau invalide (lundi, mardi, jeudi ou vendredi uniquement).' }
    }
    const dateStr = calendar.dateStrFromWeekAndJ(numW, numJ, now)
    const closedDates = db ? await calendar.loadClosedDatesSet(db) : new Set()
    const check = calendar.canModifyReservation(dateStr, closedDates, now)
    if (!check.allowed) {
        return { allowed: false, dateStr, error: check.window.reason || 'Hors fenêtre de réservation.', window: check.window }
    }
    let closure
    if (db) {
        const creneau = numJ * 2 + numH
        closure = await get(db, "SELECT statut FROM midi_clotures WHERE date=? AND creneau=?", [dateStr, creneau])
        if (closure && closure.statut === 'CLOTURE') {
            return { allowed: false, dateStr, error: 'Ce créneau est définitivement clôturé.', window: check.window }
        }
    }
    return { allowed: true, dateStr, window: check.window, closure }
}

const listHoraires = [[7,50],[8,49],[10,1],[11,0],[12,20],[13,14],[14,13],[15,25],[16,24],[17,18]]
const maxMidiCompanions = 10
const maxPermParticipants = 100
const listGroups = ["Club info","Matches Heads","La pieuvre","BDL","Lycéens humanitaires"]
const srcs = {"Club info":"Club_Info","Matches Heads":"Matches_Heads","La pieuvre":"La_pieuvre","BDL":"BDL","Lycéens humanitaires":"humanitaire"}

function reservationError(error) {
    return { ok: false, error }
}

async function getProxyUser(user, uuid) {
    const friends = await user.amis
    return friends.some(friend => friend.uuid === uuid && friend.HeGiveMeProc == 1) ? new User(uuid) : null
}

async function notifyMidiProxy(target, user, title, action) {
    try {
        await target.sendNotif(title,
            "Votre demande a été " + action + " par " + await user.first_name + " " + await user.last_name,
            '/assets/nav_bar/midi.png',
            'midi')
    } catch (error) {
        console.error('Notification de réservation :', error)
    }
}

async function saveMidiReservation(target, req) {
    const { w, j, h, amis, menuOptionId } = req ?? {}
    if (!Number.isSafeInteger(w) || !Number.isInteger(j) || !Number.isInteger(h)) {
        return reservationError('Créneau invalide.')
    }
    if (!Array.isArray(amis) || amis.length > maxMidiCompanions ||
        !amis.every(validateUuid) || new Set(amis.map(uuid => uuid.toLowerCase())).size !== amis.length) {
        return reservationError('La demande doit contenir au maximum 10 accompagnants distincts.')
    }
    return withTransaction(db, async () => {
        if (await target.ban !== null) return reservationError('La réservation est suspendue pour ce compte.')
        const windowCheck = await checkMidiReservationWindow(w, j, h)
        if (!windowCheck.allowed) return reservationError(windowCheck.error)

        const creneau = j * 2 + h
        const [demande, info, dayOptions] = await Promise.all([
            target.getMidiDemande(w, creneau),
            funcDB.getMidiInfo(w, creneau),
            menuAdapter.getAdapter().getOptionsForDate(windowCheck.dateStr, { activeOnly: true }),
        ])
        const availability = getMidiSlotAvailability(info, windowCheck.window, dayOptions.length > 0, windowCheck.closure)
        if (!availability.open) return reservationError(availability.reason)
        if (demande.DorI == true || demande.statut === 'SELECTIONNEE' || demande.statut === 'NON_SELECTIONNEE') {
            return reservationError('La réservation est déjà figée pour ce créneau.')
        }
        const option = dayOptions.find(option => option.id === menuOptionId)
        if (!option) return reservationError('Veuillez sélectionner un plat ou un sandwich disponible dans le menu du jour.')

        const saved = await target.setMidiDemande(w, creneau, amis, false, false, option.categorie === 'SANDWICH' ? 1 : 0, {
            menuOptionId: option.id,
            repas: option.nom,
            statut: 'EN_ATTENTE',
            requireEditable: true,
        })
        return saved ? 'ok' : reservationError('La réservation est déjà figée pour ce créneau.')
    })
}

async function saveLieuReservation(target, req) {
    const { lieu, w, j, h } = req ?? {}
    if (typeof lieu !== 'string' || !lieu || !Number.isSafeInteger(w) ||
        !Number.isInteger(j) || j < 0 || j > 4 || !Number.isInteger(h) || h < 0 || h >= listHoraires.length - 1) {
        return reservationError('Créneau invalide.')
    }
    if (await target.ban !== null) return reservationError('La réservation est suspendue pour ce compte.')
    const info = await funcDB.getLieuInfo(lieu, w, j, h)
    if (info?.ouvert != 1) return reservationError('Ce lieu est fermé pour ce créneau.')
    if (lieu === 'DOC' && String((await target.classe) || '')[0] !== 'T') {
        return reservationError('Ce lieu est réservé aux élèves de terminale.')
    }

    const now = Date.now()
    const [endHour, endMinute] = listHoraires[h + 1]
    if (!(funcDate.generedDate(w, j + 1, 7, 30).getTime() < now &&
          funcDate.generedDate(w, j + 1, endHour, endMinute).getTime() > now)) {
        return reservationError('Ce créneau est hors de la période d’inscription.')
    }
    const [inscriptions, current] = await Promise.all([
        funcDB.getLieuList(lieu, w, j, h),
        target.getLieu(w, j, h),
    ])
    if (current?.scan == 1) return reservationError('Cette inscription est déjà pointée.')
    if (current?.lieu === lieu) return 'ok'
    if (!(info.places > inscriptions.length)) return reservationError('Ce lieu est complet.')
    await target.setLieu(lieu, w, j, h, 0)
    return 'ok'
}

function isPostId(id) {
    return (typeof id === 'string' && id.trim() !== '') || Number.isSafeInteger(id)
}

async function getPostAccess(user) {
    const [groups, admin] = await Promise.all([user.groups, user.admin])
    return { groups, isAdmin: admin > 0 }
}

module.exports = class funcSocket{
    static setDB(newdb){
        db = newdb
    }

    static checkMidiReservationWindow(week, j, h, now){
        return checkMidiReservationWindow(week, j, h, now)
    }

    static log(socket,user){
        socket.on('log', async req => {
            try{
                socket.emit('log',null)
                let d = new Date()
                let timecode =
                    d.getFullYear() + "-" + (String(d.getMonth()+1).length == 1?"0":"") + (d.getMonth()+1) + "-" + (String(d.getDate()).length == 1?"0":"") + d.getDate() + " " +
                    (String(d.getHours()).length == 1?"0":"") + d.getHours() + ":" + (String(d.getMinutes()).length == 1?"0":"") + d.getMinutes() + ":" + (String(d.getSeconds()).length == 1?"0":"") + d.getSeconds()
                console.log(timecode,"  ",req,"\t",await user.first_name + " " + await user.last_name)
            }catch(e){console.error("fs1");}
        });
    }

    static id_data(socket,user){
        socket.on('id_data', async req => {
            try{
                let id_data = await user.all
                if(id_data==null){
                    id_data="err"
                }
                socket.emit('id_data',id_data)
            }catch(e){console.error("fs2");}
        });
    }

    static score(socket,user){
        socket.on('score', async req => {
            try{
                let score = await user.score
                socket.emit('score',score)
            }catch(e){console.error("fs3");}
        });
    }

    static getScoreAmi(socket,user){
        socket.on('getScoreAmi', async req => {
            if (!Array.isArray(req) || req.length === 0 || req.length > 50 || user.uuid == null) {
                socket.emit('getScoreAmi', [])
                return
            }
            try{
                const allowed = new Set((await user.amis).map(ami => ami.uuid))
                allowed.add(user.uuid)
                const scores = []
                for (const uuid of new Set(req)) {
                    if (allowed.has(uuid)) {
                        const account = uuid === user.uuid ? user : new User(uuid)
                        scores.push({ uuid, score: await account.score })
                    }
                }
                socket.emit('getScoreAmi', scores)
            }catch(e){
                console.error("fs4")
                socket.emit('getScoreAmi', [])
            }
        });
    }

    static historiqueScore(socket,user){
        socket.on('historiqueScore', async req => {
            try{
                socket.emit('historiqueScore',await user.listPoint)
            }catch(e){console.error("fs5");}
        });    
    }

    static getDataThisCreneau(socket,user){
        socket.on('getDataThisCreneau', async req => {
            try{
                let info = await funcDB.getMidiInfo(req.w,req.j*2+req.h)
                socket.emit('getDataThisCreneau',info)
            }catch(e){console.error("fs7");}
        });
    }

    static getTuto(socket,user){
        socket.on('getTuto', req => {
            try{
                socket.emit('getTuto',user.tuto)
            }catch(e){console.error("fs8");}
        });
    }

    static setTuto(socket,user){
        socket.on('setTuto', req => {
            try{
                user.tuto = req
                socket.emit('setTuto','ok')
            }catch(e){console.error("fs9");}
        });
    }

    static getAmis(socket,user){
        socket.on('getAmis', async req => {
            try{
                socket.emit('getAmis',await user.amis)
            }catch(e){console.error("fs10");}
        });
    }

    static setAmis(socket,user){
        socket.on('setAmis', async req => {
            try{
                user.amis=req
                socket.emit('setAmis','ok')
            }catch(e){console.error("fs11");}
        });
    }

    static getListUserName(socket,user){
        socket.on('getListUserName', async req => {
            try{
                socket.emit('getListUserName',await User.listUserName())
            }catch(e){console.error("fs12");}
        });
    }

    static getBanderole(socket,user){
        socket.on('getBanderole', async req => {
            try{
                socket.emit('getBanderole',await funcDB.getVar('banderole'))
            }catch(e){console.error("fs13");}
        });
    }
  
    static getMyDemande(socket,user){
        socket.on('getMyDemande', async req => {
            try{
                socket.emit('getMyDemande',await user.getMidiDemande(req.w,req.j*2+req.h))
            }catch(e){console.error("fs14");}
        });
    }

    static setMyDemande(socket,user){
        socket.on('setMyDemande', async req => {
            try{
                socket.emit('setMyDemande', await saveMidiReservation(user, req))
            }catch(e){
                console.error("fs15", e)
                socket.emit('setMyDemande', reservationError('Erreur lors de l’enregistrement de la réservation.'))
            }
        });
    }

    static delMyDemande(socket,user){
        socket.on('delMyDemande', async req => {
            try{
                const creneau = req.j*2+req.h
                const windowCheck = await checkMidiReservationWindow(req.w, req.j, req.h)
                if(!windowCheck.allowed){
                    socket.emit('delMyDemande', { ok: false, error: windowCheck.error })
                    return
                }
                let demande = await user.getMidiDemande(req.w, creneau)
                if(demande.DorI == true || demande.statut === 'SELECTIONNEE'){
                    socket.emit('delMyDemande', { ok: false, error: 'Impossible d’annuler une réservation déjà retenue.' })
                    return
                }
                await user.delMidiDemande(req.w, creneau, { soft: true })
                socket.emit('delMyDemande', "ok")
            }catch(e){
                console.error("fs16", e)
                socket.emit('delMyDemande', { ok: false, error: 'Erreur lors de l’annulation.' })
            }
        });
    }

    static setAmiDemande(socket,user){
        socket.on('setAmiDemande', async req => {
            try{
                const ami = await getProxyUser(user, req?.uuidAmi)
                if (!ami) {
                    socket.emit('setAmiDemande', reservationError('Procuration requise.'))
                    return
                }
                const result = await saveMidiReservation(ami, req)
                socket.emit('setAmiDemande', result)
                if (result === 'ok') {
                    await notifyMidiProxy(ami, user, "Dépôt d'une demande", 'déposée')
                }
            }catch(e){
                console.error("fs17", e)
                socket.emit('setAmiDemande', reservationError('Erreur lors de l’enregistrement de la réservation.'))
            }
        });
    }

    static delAmiDemande(socket,user){
        socket.on('delAmiDemande', async req => {
            try{
                const windowCheck = await checkMidiReservationWindow(req.w, req.j, req.h)
                if(!windowCheck.allowed){
                    socket.emit('delAmiDemande', { ok: false, error: windowCheck.error })
                    return
                }
                let listAmisBrut = await user.amis
                let hasPermission=false
                listAmisBrut.forEach(child=>{
                    if(req.uuidAmi==child.uuid && child.HeGiveMeProc==1){
                        hasPermission=true
                    }
                })
                let ami = await new User(req.uuidAmi)
                const amiDemande = await ami.getMidiDemande(req.w,req.j*2+req.h)
                if(hasPermission && amiDemande.DorI!=true && amiDemande.statut!=='SELECTIONNEE'){
                    ami.sendNotif("Suppression d'une demande",
                        "Votre demande a été supprimé par " + await user.first_name + " " + await user.last_name,
                        '/assets/nav_bar/midi.png',
                        'midi')
                    await ami.delMidiDemande(req.w,req.j*2+req.h, { soft: true })
                    socket.emit('delAmiDemande',"ok")
                }
            }catch(e){console.error("fs18", e);}
        });
    }

    static removeMeFromMyFriendRequest(socket,user){
        socket.on('removeMeFromMyFriendRequest', async req => {
            try{
                const { w, j, h, uuidAmi } = req ?? {}
                if (!Number.isSafeInteger(w) || !Number.isInteger(j) || !Number.isInteger(h)) {
                    socket.emit('removeMeFromMyFriendRequest', reservationError('Créneau invalide.'))
                    return
                }
                const ami = await getProxyUser(user, uuidAmi)
                if (!ami) {
                    socket.emit('removeMeFromMyFriendRequest', reservationError('Procuration requise.'))
                    return
                }
                const result = await withTransaction(db, async () => {
                    const windowCheck = await checkMidiReservationWindow(w, j, h)
                    if (!windowCheck.allowed) return reservationError(windowCheck.error)

                    const changed = await ami.removeMidiCompanion(w, j * 2 + h, user.uuid)
                    return changed ? 'ok' : reservationError('Aucune demande modifiable pour ce créneau.')
                })
                socket.emit('removeMeFromMyFriendRequest', result)
                if (result === 'ok') {
                    await notifyMidiProxy(ami, user, "Modification d'une demande", 'modifiée')
                }
            }catch(e){
                console.error("fs52", e)
                socket.emit('removeMeFromMyFriendRequest', reservationError('Erreur lors de la modification de la réservation.'))
            }
        });
    }

    static listDemandes(socket,user){
        socket.on('listDemandes', async req => {
            try{
                socket.emit('listDemandes',await funcDB.listMidiDemandes(req.w,req.j*2+req.h))
            }catch(e){console.error("fs19");}
        });
    }

    static listDemandesPerm(socket,user){
        socket.on('listDemandesPerm', async req => {
            try{
                socket.emit('listDemandesPerm',await funcDB.listPermDemandes(req.w,req.j,req.h))
            }catch(e){console.error("fs20");}
        });
    }

    static getOuvertPerm(socket,user){
        socket.on("getOuvertPerm", async req => {
            try{
                socket.emit("getOuvertPerm",await funcDB.getPermOuvert(req.w,req.j,req.h))
            }catch(e){console.error("fs21");}
        });
    }
  
    static getMyDemandePerm(socket,user){
        socket.on("getMyDemandePerm", async req => {
            try{
                socket.emit("getMyDemandePerm",await user.getPermDemande(req.w,req.j,req.h))
            }catch(e){console.error("fs22");}
        });
    }

    static setMyDemandePerm(socket,user){
        socket.on("setMyDemandePerm", async req => {
            try{
                const { w, j, h, group, nb } = req ?? {}
                const count = typeof nb === 'string' && /^\d+$/.test(nb.trim()) ? Number(nb) : nb
                const requestedGroup = typeof group === 'string' ? group.trim() : ''
                if (!Number.isSafeInteger(w) || !Number.isInteger(j) || j < 0 || j >= 5 ||
                    !Number.isInteger(h) || h < 0 || h >= 8) {
                    socket.emit('setMyDemandePerm', reservationError('Créneau invalide.'))
                    return
                }
                if (!Number.isInteger(count) || count < 1 || count > maxPermParticipants) {
                    socket.emit('setMyDemandePerm', reservationError('Indiquez un nombre de personnes de 1 à 100.'))
                    return
                }
                const [classe, groups] = await Promise.all([user.classe, user.groups])
                const allowedGroup = [classe, ...groups].find(name =>
                    typeof name === 'string' && name.trim().toLowerCase() === requestedGroup.toLowerCase())
                if (!requestedGroup || !allowedGroup || /[<>\x00-\x1f\x7f]/.test(allowedGroup)) {
                    socket.emit('setMyDemandePerm', reservationError('Choisissez votre classe ou l’un de vos groupes.'))
                    return
                }
                const [demande, ouvert] = await Promise.all([
                    user.getPermDemande(w, j, h),
                    funcDB.getPermOuvert(w, j, h),
                ])
                if (demande.DorI == true || ouvert != 1) {
                    socket.emit('setMyDemandePerm', reservationError('Cette permanence est fermée aux demandes.'))
                    return
                }
                await user.setPermDemande(w, j, h, allowedGroup, count)
                socket.emit('setMyDemandePerm', 'ok')
            }catch(e){
                console.error("fs23", e)
                socket.emit('setMyDemandePerm', reservationError('Erreur lors de la demande de permanence.'))
            }
        });
    }

    static delMyDemandePerm(socket,user){
        socket.on("delMyDemandePerm", async req => {
            try{
                let demande = await user.getPermDemande(req.w,req.j,req.h)
                let ouvert = await funcDB.getPermOuvert(req.w,req.j,req.h)
                if(demande.DorI!=true && ouvert==1){
                    await user.delPermDemande(req.w,req.j,req.h)
                    socket.emit('delMyDemandePerm',"ok")
                }
            }catch(e){console.error("fs24");}
        });
    }

    static suppAllToken(socket,user){
        socket.on("suppAllToken", async req => {
            try{
                user.suppAllToken()
                socket.emit('suppAllToken',"ok")
            }catch(e){console.error("fs25");}
        });
    }

    static getCookies(socket,user){
        socket.on('getCookies', async req => {
            try{
                socket.emit('getCookies',await user.cookies)
            }catch(e){console.error("fs26");}
        });
    }

    static setPost(socket,user){
        socket.on('setPost', async req => {
            const { id, group, title, text, date } = req ?? {}
            if (!isPostId(id) || !listGroups.includes(group) || !Object.prototype.hasOwnProperty.call(srcs, group) ||
                typeof title !== 'string' || title.length > 255 || typeof text !== 'string') {
                socket.emit('setPost', 'error')
                return
            }
            try{
                const { groups, isAdmin } = await getPostAccess(user)
                if (!isAdmin && !groups.includes(group)) {
                    socket.emit('setPost', 'error')
                    return
                }
                const existing = await funcDB.getPostGroup(id)
                if (existing && existing.group2 !== group) {
                    socket.emit('setPost', 'error')
                    return
                }
                const { sanitizePostText } = await import('./postContent.mjs')
                const safeText = sanitizePostText(text)
                if (!await funcDB.setPost({ id, from: user.uuid, group, title, text: safeText, date }, existing)) {
                    socket.emit('setPost', 'error')
                    return
                }
                if (!existing) {
                    const src = srcs[group]
                    await User.sendNotifAll(title, safeText, '/asso/' + src + '/Images/logo.jpg', 'asso/' + src)
                        .catch(error => console.error('Notification de publication :', error))
                }
                socket.emit('setPost', 'ok')
            }catch(e){
                console.error("fs29")
                socket.emit('setPost', 'error')
            }
        });
    }

    static getPostWithAllLu(socket,user){
        socket.on('getPostWithAllLu', async req => {
            try{
                const existing = isPostId(req?.id) ? await funcDB.getPostGroup(req.id) : null
                if (existing) {
                    const { groups, isAdmin } = await getPostAccess(user)
                    if (isAdmin || groups.includes(existing.group2)) {
                        const post = await funcDB.getPostWithAllLu(req.id, existing.group2)
                        const { sanitizePostText } = await import('./postContent.mjs')
                        socket.emit('getPostWithAllLu', post && { ...post, text: sanitizePostText(post.text) })
                        return
                    }
                }
                socket.emit('getPostWithAllLu', null)
            }catch(e){
                console.error("fs30")
                socket.emit('getPostWithAllLu', null)
            }
        });
    }

    static getPost(socket,user){
        socket.on('getPost', async req => {
            try{
                const posts = await funcDB.getPost(user.uuid)
                const { sanitizePostText } = await import('./postContent.mjs')
                socket.emit('getPost', posts?.map(post => ({ ...post, text: sanitizePostText(post.text) })) ?? [])
            }catch(e){console.error("fs31");}
        });
    }

    static postLu(socket,user){
        socket.on('postLu', async req => {
            try{
                await funcDB.postLu(req.id,user.uuid)
                socket.emit('postLu',"ok")
            }catch(e){console.error("fs32");}
        });
    }

    static delPost(socket,user){
        socket.on('delPost', async req => {
            try{
                const existing = isPostId(req?.id) ? await funcDB.getPostGroup(req.id) : null
                if (existing) {
                    const { groups, isAdmin } = await getPostAccess(user)
                    if ((isAdmin || groups.includes(existing.group2)) && await funcDB.delPost(req.id, existing.group2)) {
                        socket.emit('delPost', 'ok')
                        return
                    }
                }
                socket.emit('delPost', 'error')
            }catch(e){
                console.error("fs33")
                socket.emit('delPost', 'error')
            }
        });
    }

    static allHoraireMidi(socket,user){
        socket.on('allHoraireMidi', async req => {
            try{
                let info_horaire = [[undefined,undefined],[undefined,undefined],[undefined,undefined],[undefined,undefined]]
                let my_demande = [[undefined,undefined],[undefined,undefined],[undefined,undefined],[undefined,undefined]]
                let list_demandes = [[undefined,undefined],[undefined,undefined],[undefined,undefined],[undefined,undefined]]
                let calendar_days = [undefined,undefined,undefined,undefined]
                const now = new Date()
                const closedDates = await calendar.loadClosedDatesSet(db)
                for (let j = 0; j < 4; j++) {
                    const { slots, ...day } = await getMidiDay(req.w, j, closedDates, now)
                    calendar_days[j] = { ...day, availability: slots.map(s => s.availability) }
                    for (let h = 0; h < 2; h++) {
                        info_horaire[j][h] = slots[h].info || { prio: [] }
                        my_demande[j][h] = user.getMidiDemande(req.w,j*2+h)
                        list_demandes[j][h] = funcDB.listMidiDemandes(req.w,j*2+h)
                    }
                }
                for (let j = 0; j < 4; j++) {
                    for (let h = 0; h < 2; h++) {
                        my_demande[j][h] = await my_demande[j][h]
                        list_demandes[j][h] = await list_demandes[j][h]
                    }
                }
                socket.emit('allHoraireMidi',{info_horaire:info_horaire,my_demande:my_demande,list_demandes:list_demandes,calendar_days:calendar_days})
            }catch(e){console.error("fs34", e);}
        });
    }

    static getMidiCalendar(socket,user){
        socket.on('getMidiCalendar', async req => {
            try{
                const now = new Date()
                const w = req && req.w !== undefined ? Number(req.w) : calendar.getSchoolWeekFromNow(now)
                const closedDates = await calendar.loadClosedDatesSet(db)
                const days = []
                for(let j = 0; j < 4; j++){
                    const { slots, ...day } = await getMidiDay(w, j, closedDates, now)
                    days.push({
                        ...day,
                        closures: slots.map(s => s.closure),
                        availability: slots.map(s => s.availability),
                    })
                }
                socket.emit('getMidiCalendar', { week: w, days })
            }catch(e){
                console.error("getMidiCalendar", e)
                socket.emit('getMidiCalendar', { week: req ? req.w : 0, days: [] })
            }
        })
    }

    static allHorairePerm(socket,user){
        socket.on('allHorairePerm', async req => {
            try{
                let listDemandes = []
                let ouvert = []
                for (let j = 0; j < 5; j++) {
                    listDemandes.push([])
                    ouvert.push([])
                    for (let h = 0; h < 8; h++) {
                        listDemandes[j].push(await funcDB.listPermDemandes(req.w,j,h))
                        let ouv = await funcDB.getPermOuvert(req.w,j,h)
                        if (ouv == null){
                            ouv = 0
                        }
                        ouvert[j].push(ouv)
                    }
                }
                socket.emit('allHorairePerm',{listDemandes:listDemandes,ouvert:ouvert})
            }catch(e){console.error("fs35");}
        });
    }

    //notification
    static subscribeNotification(socket,user){
        socket.on('subscribeNotification', async req => {
            try{
                user.subscribeNotification(req)
                socket.emit('subscribeNotification',"ok")
            }catch(e){console.error("fs36");}
        });
    }
    
    static existNotificationSubscription(socket,user){
        socket.on('existNotificationSubscription', async req => {
            try{
                socket.emit('existNotificationSubscription',await user.existNotificationSubscription())
            }catch(e){console.error("fs37");}
        });
    }

    //Lieu
    //dépôt inscription
    static getMyLieu(socket,user){
        socket.on("getMyLieu", async req => {
            try{
                socket.emit("getMyLieu",await user.getLieu(req.w,req.j,req.h))
            }catch(e){console.error("fs38");}
        });
    }

    static setMyLieu(socket,user){
        socket.on("setMyLieu", async req => {
            try{
                socket.emit('setMyLieu', await saveLieuReservation(user, req))
            }catch(e){
                console.error("fs39", e)
                socket.emit('setMyLieu', reservationError('Erreur lors de l’inscription.'))
            }
        });
    }

    static delMyLieu(socket,user){
        socket.on("delMyLieu", async req => {
            try{
                let myLieu = await user.getLieu(req.w,req.j,req.h)
                if((myLieu==null || myLieu.scan!=1) && funcDate.generedDate(req.w,req.j+1,7,30).getTime() < Date.now()
                && funcDate.generedDate(req.w,req.j+1,listHoraires[req.h][0],listHoraires[req.h][1]).getTime() > Date.now()){
                    await user.delLieu(req.w,req.j,req.h)
                }
                socket.emit("delMyLieu","ok")
            }catch(e){console.error("fs40");}
        });
    }

    static setAmiLieu(socket,user){
        socket.on("setAmiLieu", async req => {
            try{
                const ami = await getProxyUser(user, req?.uuidAmi)
                const result = ami ? await saveLieuReservation(ami, req) : reservationError('Procuration requise.')
                socket.emit('setAmiLieu', result)
            }catch(e){
                console.error("fs41", e)
                socket.emit('setAmiLieu', reservationError('Erreur lors de l’inscription.'))
            }
        });
    }

    static delAmiLieu(socket,user){
        socket.on("delAmiLieu", async req => {
            try{
                let listAmisBrut = await user.amis
                let hasPermission=false
                listAmisBrut.forEach(child=>{
                    if(req.uuidAmi==child.uuid && child.HeGiveMeProc==1){
                        hasPermission=true
                    }
                })
                let ami = await new User(req.uuidAmi)
                let amiLieu = await ami.getLieu(req.w,req.j,req.h)
                if(hasPermission && (amiLieu==null || amiLieu.scan!=1) && funcDate.generedDate(req.w,req.j+1,7,30).getTime() < Date.now()
                && funcDate.generedDate(req.w,req.j+1,listHoraires[req.h][0],listHoraires[req.h][1]).getTime() > Date.now()){
                    await ami.delLieu(req.w,req.j,req.h)
                }
                socket.emit("delAmiLieu","ok")
            }catch(e){console.error("fs42");}
        });
    }


    //obtenir list d'inscription + info
    static getLieuList(socket,user){
        socket.on("getLieuList", async req => {
            try{
                socket.emit("getLieuList",await funcDB.getLieuList(req.lieu,req.w,req.j,req.h))
            }catch(e){console.error("fs43");}
        });
    }

    static getAllLieuList(socket,user){
        socket.on("getAllLieuList", async req => {
            try{
                socket.emit("getAllLieuList",await funcDB.getAllLieuList(req.w,req.j,req.h))
            }catch(e){console.error("fs44");}
        });
    }

    static getLieuInfo(socket,user){
        socket.on("getLieuInfo", async req => {
            try{
                socket.emit("getLieuInfo",await funcDB.getLieuInfo(req.lieu,req.w,req.j,req.h))
            }catch(e){console.error("fs45");}
        });
    }

    static allHoraireLieu(socket,user){
        socket.on('allHoraireLieu', async req => {
            try{
                let LieuInfo = []
                let inscriptions = []
                for (let j = 0; j < 5; j++) {
                    LieuInfo.push([])
                    inscriptions.push([])
                    for (let h = 0; h < 9; h++) {
                        let ouv = await funcDB.getLieuInfo(req.lieu,req.w,j,h)
                        LieuInfo[j].push(ouv)
                        let inscription = await funcDB.getLieuList(req.lieu,req.w,j,h)
                        inscriptions[j].push(inscription)
                    }
                }
                socket.emit('allHoraireLieu',{inscriptions:inscriptions,info:LieuInfo})
            }catch(e){console.error("fs46");}
        });
    }




    static setAchievement(socket,user){
        socket.on("setAchievement", async req => {
            try{
                if(User.isAllowedAchievement(req.event)){
                    user.achievement = [req.event,req.value]
                }
                socket.emit("setAchievement","ok")
            }catch(e){console.error("fs47");}
        });
    }











    static m1(socket,user){
        socket.on("my msgs", async req => {
            try{
                socket.emit("my msgs",await user.getAllMessages())
            }catch(e){console.error("fs48");}
        });
    }

    static m2(socket,user){
        socket.on("msg lu", async req => {
            try{
                user.messageLu(req)
                socket.emit("msg lu",'ok')
            }catch(e){console.error("fs49");}
        });
    }

    static m3(socket,user){
        socket.on("add msg", async req => {
            try{
                funcDB.addMessage(user.uuid,"admin",false,req.texte,req.title,hashHour())
                socket.emit("add msg",'ok')
            }catch(e){console.error("fs50");}
        });
    }

    static m4(socket,user){
        socket.on("rep sondage", async req => {
            try{
                user.sondage_reponse(req.id,req.rep)
                socket.emit("rep sondage",'ok')
            }catch(e){console.error("fs51");}
        });
    }
}

const day = ["Lundi", "Mardi", "Jeudi", "Vendredi"]

const STATUT_LABELS = {
    EN_ATTENTE: "En attente de clôture (15h00)",
    SELECTIONNEE: "Sélectionnée",
    NON_SELECTIONNEE: "Non sélectionnée (liste d'attente)",
    ANNULEE: "Annulée",
}

class Ami{
    static common;

    constructor(uuid,first_name,last_name,procuration,pris,inMyFriendList,DorI){
        this.uuid = uuid
        this.first_name = first_name
        this.last_name = last_name
        this.procuration = procuration
        this.pris = pris
        this.inMyFriendList = inMyFriendList
        this.DorI = DorI
        this.score = null
    }

    static searchAmiUUID(list,uuid){
        for(let i in list){
            if(list[i].uuid==uuid){
                return list[i]
            }
        }
        return null;
    }

    static allPris(list){
        list.forEach(e=>{
            e.pris=1
        })
    }

    static allNonPris(list){
        list.forEach(e=>{
            e.pris=0
        })
    }

    static listPrisNonAmi(list,list_pris){
        list.forEach(ami=>{
            list_pris.forEach(uuid=>{
                if(ami.uuid==uuid){
                    ami.pris = 1
                }
            })
        })

        list_pris.forEach(uuid=>{
            if(Ami.searchAmiUUID(list,uuid) == null){
                list.push(new Ami(uuid,"","",null,1,0,null))
            }
        })
    }

    bouton(update){
        let moi = this

        let button = document.createElement("button")
        button.classList.add("ami")
        button.textContent = Ami.common.name(this.first_name,this.last_name)
        if (this.score !== null) button.textContent += " (" + this.score + "pts)"

        if(this.DorI == 0){
            button.innerHTML += "<br>(a fait une demande)"
        }else if(this.DorI == 1){
            button.innerHTML += "<vert> (est inscrit)</vert>"
        }else{
            button.innerHTML += "<br><rouge>(doit faire une demande)</rouge>"
        }
        if(this.inMyFriendList == 0){
            button.classList.add('partiel')
        }

        button.addEventListener("click", function() {
            moi.pris = moi.pris ? 0 : 1
            update()
        })

        let divListeAmis = document.getElementById("listeAmis")
        let divAmisAjoute = document.getElementById("listeMange")

        if(this.pris){
            divAmisAjoute.appendChild(button);
        }else{
            divListeAmis.appendChild(button);
        }
    }
}

export async function init(common){
    try {
        Ami.common = common
        document.getElementById("btn_retour").classList.remove("cache")
        document.getElementById("btn_retour").setAttribute("url","/midi")

        const params = new Proxy(new URLSearchParams(window.location.search), {
            get: (searchParams, prop) => searchParams.get(prop),
        });
        let j = params.j != null ? parseInt(params.j) : 0
        let h = params.h != null ? parseInt(params.h) : 0
        let w = params.w != null ? parseInt(params.w) : common.week

        const formErrorEl = document.getElementById("formError")
        const showError = (msg) => {
            formErrorEl.textContent = msg || ""
            formErrorEl.classList.toggle("cache", !msg)
        }

        let listDemandes = await common.socketAsync('listDemandes',{w:w,j:j,h:h}) || []
        let my_demande = await common.socketAsync("getMyDemande",{w:w,j:j,h:h}) || {}
        let calResp = await common.socketAsync("getMidiCalendar",{w:w})
        let dayCal = (calResp && calResp.days) ? calResp.days.find(d => d.j === j) : null
        let menuOptions = (dayCal && Array.isArray(dayCal.menuOptions)) ? dayCal.menuOptions : []
        let windowInfo = dayCal ? dayCal.window : null
        let availability = dayCal?.availability?.[h]

        // Affiche l'heure de fermeture et l'état.
        const cutoffEl = document.getElementById("cutoffInfo")
        if (windowInfo) {
            if (availability?.open) {
                cutoffEl.textContent = "Clôture : " + windowInfo.closeLabel
                cutoffEl.classList.remove("closed")
            } else {
                cutoffEl.textContent = availability?.reason || "Réservations fermées."
                cutoffEl.classList.add("closed")
            }
        }

        const statutEl = document.getElementById("statutBadge")
        if (my_demande && my_demande.statut) {
            statutEl.textContent = "Statut : " + (STATUT_LABELS[my_demande.statut] || my_demande.statut)
            statutEl.className = "statut-badge " + my_demande.statut
        }

        // Affiche les plats et les sandwichs proposés.
        const mealOptionsList = document.getElementById("mealOptionsList")
        const menuStatusMsg = document.getElementById("menuStatusMsg")
        mealOptionsList.innerHTML = ""

        if (menuOptions.length === 0) {
            menuStatusMsg.textContent = "Menu non encore publié."
            menuStatusMsg.classList.remove("cache")
        } else {
            menuStatusMsg.classList.add("cache")
            const renderGroup = (title, items) => {
                if (items.length === 0) return
                const hEl = document.createElement("div")
                hEl.className = "meal-category-title"
                hEl.textContent = title
                mealOptionsList.appendChild(hEl)
                items.forEach(opt => {
                    const row = document.createElement("div")
                    row.className = "meal-option-item"
                    const input = document.createElement("input")
                    input.type = "radio"
                    input.name = "menuOption"
                    input.id = "opt_" + opt.id
                    input.value = opt.id
                    if (my_demande.menu_option_id && my_demande.menu_option_id === opt.id) {
                        input.checked = true
                    }
                    if (!availability?.open || my_demande.statut === 'SELECTIONNEE' || my_demande.statut === 'NON_SELECTIONNEE') {
                        input.disabled = true
                    }
                    const label = document.createElement("label")
                    label.setAttribute("for", input.id)
                    label.textContent = opt.nom
                    row.appendChild(input)
                    row.appendChild(label)
                    row.addEventListener("click", (e) => {
                        if (e.target !== input && !input.disabled) {
                            input.checked = true
                        }
                    })
                    mealOptionsList.appendChild(row)
                })
            }
            renderGroup("Plats", menuOptions.filter(o => o.categorie === 'PLAT'))
            renderGroup("Sandwichs", menuOptions.filter(o => o.categorie === 'SANDWICH'))
        }

        const getSelectedMenuOptionId = () => {
            const checked = document.querySelector('input[name="menuOption"]:checked')
            return checked ? checked.value : null
        }

        const suppMyDemande = async function() {
            showError("")
            common.popUp_Active('Procuration:','',async (bnt)=>{
                bnt.innerHTML='Confirmer'
                let from = document.createElement('from')
                let textIntro = document.createElement('p')
                textIntro.innerHTML="Supprimer la demande de:"
                document.getElementById('popup-body').appendChild(textIntro)
                document.getElementById('popup-body').appendChild(from)
                let passProcuration=true
                listAmis.forEach(ami=>{
                    if(ami.procuration==1 && ami.DorI!=1){
                        passProcuration=false
                        let box = document.createElement('input')
                        box.setAttribute("type","checkbox")
                        box.setAttribute("name","procuration")
                        box.setAttribute("value",ami.uuid)
                        from.appendChild(box)
                        let label = document.createElement('label')
                        label.setAttribute("for","procuration")
                        label.innerHTML = common.name(ami.first_name,ami.last_name)
                        from.appendChild(label)
                        from.innerHTML+='<br>'
                    }
                })
                const finishDel = async () => {
                    const res = await common.socketAsync('delMyDemande',{w:w,j:j,h:h})
                    common.popUp_Stop()
                    if (res && res.ok === false) {
                        showError(res.error || "Annulation impossible.")
                        return
                    }
                    common.loadpage("/midi")
                }
                if(passProcuration){
                    await finishDel()
                }else{
                    bnt.addEventListener('click',async ()=>{
                        const checkBoxs = document.querySelectorAll('input[name="procuration"]');
                        for (const checkBox of checkBoxs) {
                            if (checkBox.checked) {
                                await common.socketAsync('delAmiDemande',{uuidAmi:checkBox.value,w:w,j:j,h:h})
                            }else{
                                await common.socketAsync('removeMeFromMyFriendRequest',{uuidAmi:checkBox.value,w:w,j:j,h:h})
                            }
                        }
                        await finishDel()
                    }, { once: true })
                }
            })
        }

        const setMyDemande = async function() {
            showError("")
            const menuOptionId = getSelectedMenuOptionId()
            if (menuOptions.length === 0) {
                showError("Menu non encore publié pour ce jour.")
                return
            }
            if (!menuOptionId) {
                showError("Veuillez choisir un plat ou un sandwich avant de confirmer.")
                return
            }

            const listAmisPris = listAmis.filter(ami => ami.pris == 1).map(ami => ami.uuid)
            if (listAmisPris.length > 10) {
                showError("Choisis au maximum 10 accompagnants.")
                return
            }
            common.writeCookie("derniere demande", listAmisPris.map(uuid => uuid + "/").join(""))

            common.popUp_Active('Procuration:','attente',async (bnt)=>{
                bnt.innerHTML='Confirmer'
                let from = document.createElement('from')
                document.getElementById('popup-body').innerHTML=''
                let textIntro = document.createElement('p')
                textIntro.innerHTML="Déposer une demande pour:"
                document.getElementById('popup-body').appendChild(textIntro)
                document.getElementById('popup-body').appendChild(from)
                const proxyMenus = new Map()
                let passProcuration=true
                listAmis.forEach(ami=>{
                    const existing = listDemandes.find(demande => demande.uuid === ami.uuid)
                    if(ami.procuration==1 && ami.DorI!=1 && ami.pris==1 && existing?.statut !== 'NON_SELECTIONNEE'){
                        passProcuration=false
                        let box = document.createElement('input')
                        box.setAttribute("type","checkbox")
                        box.setAttribute("name","procuration")
                        box.setAttribute("value",ami.uuid)
                        if(ami.DorI==null) box.setAttribute("checked",true)
                        from.appendChild(box)
                        let label = document.createElement('label')
                        label.setAttribute("for","procuration")
                        const name = common.name(ami.first_name,ami.last_name)
                        label.textContent = name
                        from.appendChild(label)
                        const menu = document.createElement('select')
                        menu.setAttribute('aria-label', 'Repas pour ' + name)
                        for (const option of menuOptions) menu.add(new Option(option.nom, option.id))
                        menu.value = menuOptions.some(option => option.id === existing?.menu_option_id)
                            ? existing.menu_option_id
                            : menuOptionId
                        menu.disabled = !box.checked
                        box.addEventListener('change', () => { menu.disabled = !box.checked })
                        proxyMenus.set(ami.uuid, menu)
                        from.append(menu, document.createElement('br'))
                    }
                })
                const finishSave = async (proxyErrors = []) => {
                    const res = await common.socketAsync('setMyDemande',{w:w,j:j,h:h,amis:listAmisPris,menuOptionId:menuOptionId})
                    common.popUp_Stop()
                    if (res && res.ok === false) {
                        showError(res.error || "Impossible d'enregistrer la réservation.")
                        return
                    }
                    if (proxyErrors.length) {
                        showError("Ta réservation est enregistrée. " + proxyErrors.join(" "))
                        return
                    }
                    common.loadpage("/midi")
                }
                if(passProcuration){
                    await finishSave()
                }else{
                    bnt.addEventListener('click',async ()=>{
                        const checkBoxs = document.querySelectorAll('input[name="procuration"]');
                        const proxyErrors = []
                        for (const checkBox of checkBoxs) {
                            if (checkBox.checked) {
                                const amis = [...new Set([...listAmisPris.filter(uuid => uuid !== checkBox.value), common.uuid])]
                                const res = await common.socketAsync('setAmiDemande', {
                                    uuidAmi: checkBox.value, w, j, h, amis, menuOptionId: proxyMenus.get(checkBox.value).value,
                                })
                                if (res?.ok === false) proxyErrors.push(res.error)
                            }
                        }
                        await finishSave(proxyErrors)
                    }, { once: true })
                }
            })
        }

        const quitDemande = async function() {
            common.loadpage("/midi")
        }

        document.getElementById("toutAjouter").addEventListener("click", function() {
            Ami.allPris(listAmis)
            update()
        })

        document.getElementById("toutRetirer").addEventListener("click", function() {
            Ami.allNonPris(listAmis)
            update()
        })

        let divListeAmis = document.getElementById("listeAmis")
        let divAmisAjoute = document.getElementById("listeMange")

        let listUsers = await common.socketAsync('getListUserName',null)
        let listAmisBrut = await common.socketAsync('getAmis',null)
        let listAmis=[]
        listAmisBrut.forEach(child=>{
            listAmis.push(new Ami(child.uuid,"","",child.HeGiveMeProc,0,1,null))
        })

        const otherSlotDemande = await common.socketAsync('getMyDemande',{w:w,j:j,h:Math.abs(h-1)}) || {}
        const otherActive = otherSlotDemande && Object.keys(otherSlotDemande).length > 0 && otherSlotDemande.statut !== 'ANNULEE'
        const hasExisting = my_demande && Object.keys(my_demande).length > 0 && my_demande.statut !== 'ANNULEE'
        const canEdit = availability?.open && !otherActive

        if (hasExisting && (my_demande.DorI == 1 || my_demande.statut === 'SELECTIONNEE')) {
            document.getElementById("DIVinscrit").classList.remove("cache")
            Ami.listPrisNonAmi(listAmis, my_demande.amis || [])
        } else if (canEdit) {
            if (!hasExisting) {
                document.getElementById("DIVdepot").classList.remove("cache")
                if (menuOptions.length === 0) {
                    document.getElementById("envoyer").disabled = true
                }
                const AllAmis = common.readBoolCookie("allAmis")
                if(AllAmis){
                    Ami.allPris(listAmis)
                }else{
                    try{
                        let listAmisPris = common.readCookie("derniere demande").split("/")
                        listAmisPris.pop()
                        Ami.listPrisNonAmi(listAmis,listAmisPris)
                    }catch(Exception){}
                }
            } else {
                document.getElementById("DIVmodif").classList.remove("cache")
                if (menuOptions.length === 0) {
                    document.getElementById("modif").disabled = true
                }
                Ami.listPrisNonAmi(listAmis, my_demande.amis || [])
            }
        } else {
            // Empêche les changements quand les réservations sont fermées.
            if (hasExisting) {
                Ami.listPrisNonAmi(listAmis, my_demande.amis || [])
            } else {
                quitDemande()
                return
            }
        }

        listUsers.forEach(user=>{
            listAmis.forEach(ami=>{
                if(ami.uuid == user.uuid){
                    ami.first_name = user.first_name
                    ami.last_name = user.last_name
                }
            })
        })

        const friendIds = listAmisBrut.map(ami => ami.uuid)
        const scores = new Map()
        for (let offset = 0; offset < friendIds.length; offset += 50) {
            const batch = await common.socketAsync("getScoreAmi", friendIds.slice(offset, offset + 50))
            for (const { uuid, score } of batch) scores.set(uuid, score)
        }
        for (const ami of listAmis) ami.score = scores.get(ami.uuid) ?? null

        common.nameOrder(listAmis)

        let score = await common.socketAsync("score",null)
        let textScore = score < 2 ? score + " pt" : score + " pts"
        let inscrits = 0
        let demandes = 0
        listDemandes.forEach(function(child) {
            if (child.statut === 'ANNULEE') return
            let ami = Ami.searchAmiUUID(listAmis,child.uuid)
            if(child.DorI==true || child.statut === 'SELECTIONNEE'){
                inscrits++
                if(ami != null) ami.DorI = 1
            }else if (child.statut !== 'NON_SELECTIONNEE') {
                demandes++
                if(ami != null) ami.DorI = 0
            }
        });

        document.getElementById("info").innerHTML = "Réservation pour le " + day[j] + " à " + (h+11) + "h<br>"
            + inscrits + " sélectionnée(s) • " + demandes + " en attente<br>Votre score : " + textScore

        document.getElementById("envoyer").addEventListener("click", setMyDemande);
        document.getElementById("annuler").addEventListener("click", quitDemande);
        document.getElementById("retirer").addEventListener("click", suppMyDemande);
        document.getElementById("modif").addEventListener("click", setMyDemande);
        document.getElementById("PASmodif").addEventListener("click", quitDemande);
        document.getElementById("pass").addEventListener("click", async () => {
            common.loadpage("/pass")
        });

        function update(){
            let pb = 0
            listAmis.forEach(child=>{
                if(child.DorI==null && child.pris==1) pb++
            })
            let p = document.getElementById("attentionAmis")
            if(pb == 0) p.innerHTML = ""
            else if(pb == 1) p.innerHTML = "Attention, un ami n'a pas encore fait de demande"
            else p.innerHTML = "Attention, " + pb + " amis n'ont pas encore fait de demande"

            divListeAmis.innerHTML=""
            divAmisAjoute.innerHTML=""
            listAmis.forEach(function(child) {
                child.bouton(update)
            })
        }

        update()
    } catch (error) {
        console.error(error)
        common.delCookie("derniere demande")
    }
}

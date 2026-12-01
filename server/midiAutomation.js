const funcDB = require('./functionsDB.js')
const funcDate = require('./functionsDate.js')
const UserSelect = require('./UserSelect.js')

let running = false

async function run(){
  if(running) return
  running=true

  try{
    const currentWeek=funcDate.actualWeek
    for(const week of [currentWeek-1,currentWeek]){
      for(let creneau=0;creneau<8;creneau++){
        try{
          const info=await funcDB.getMidiInfo(week,creneau)
          if(!info || info.ouvert!=2 || new Date()<funcDate.midiBookingTimes(week,creneau).fermeture) continue

          const result=await UserSelect.algoDeSelection(week,creneau,false)
          if(typeof result!=="string" || !result.startsWith("Fini,")){
            console.error("[midi auto] sélection non terminée",week,creneau,result)
            continue
          }

          const closed=await funcDB.closeMidiSlot(week,creneau)
          if(closed){
            console.log("[midi auto] semaine "+week+", créneau "+creneau+" fermé après sélection")
          }
        }catch(error){
          console.error("[midi auto] erreur pour le créneau",week,creneau,error)
        }
      }
    }
  }catch(error){
    console.error("[midi auto] erreur du planificateur",error)
  }finally{
    running=false
  }
}

function scheduleNextRun(){
  const nextRun=new Date()
  nextRun.setSeconds(0,0)
  nextRun.setMinutes(nextRun.getMinutes()+1)

  setTimeout(async ()=>{
    await run()
    scheduleNextRun()
  },nextRun-new Date())
}

module.exports = {
  start(){
    run().finally(scheduleNextRun)
  }
}

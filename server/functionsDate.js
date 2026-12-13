Date.prototype.getWeek = function() {
  let now = new Date(this.getFullYear(), this.getMonth(), this.getDate());
  let firstSept = new Date(now.getFullYear(), 8, 4);

  if(now.getTime()+7*86400000<firstSept.getTime()){
    firstSept = new Date(now.getFullYear()-1, 8, 4);
  }

  let diff = now - firstSept
  //diff en ms, prenant compte du décalage de jour de la semaine
  diff = diff + firstSept.getDay() * 86400000 - now.getDay() *86400000
  //diff en jour
  diff = diff/86400000
  //diff en semaine
  diff = diff/7
  if(now.getDay()==0) diff-=1
  return parseInt(diff+1)
}

module.exports = class funcDate{
  static get actualWeek(){
    return new Date().getWeek();
  }

  static today(){
    let date = new Date()
    let today = date.getTime()
                -date.getHours()*3600000
                -date.getMinutes()*60000
                -date.getSeconds()*1000
    return new Date(today);
  }
  
  static generedDate(week,jour,h,min,s){
    if(h==undefined) h=0
    if(min==undefined) min=0
    if(s==undefined) s=0
    let nowDate = new Date()
    let jourActuel = nowDate.getDay();
    if (jourActuel==0) jourActuel=7
    if (jour==0) jour=7
    let date_in_ms=(Date.now()+604800000*(week - this.actualWeek))-(jourActuel-jour)*86400000;
    date_in_ms+= (h-nowDate.getHours())*3600000 + (min-nowDate.getMinutes())*60000 + (s-nowDate.getSeconds())*1000
    return new Date(date_in_ms);
  }

  static midiDayDate(week,creneau){
    if(!Number.isInteger(week) || !Number.isInteger(creneau) || creneau<0 || creneau>7){
      throw new RangeError("Invalid lunch week or slot")
    }

    const jour=Math.floor(creneau/2)+1
    const jourDeSemaine=jour>2 ? jour+1 : jour
    const date=this.generedDate(week,jourDeSemaine,12,0,0)
    date.setHours(0,0,0,0)
    return date
  }

  static midiBookingTimes(week,creneau){
    const serviceDate=this.midiDayDate(week,creneau)
    const joursAvantLundi=[0,1,3,4][Math.floor(creneau/2)]
    const lundi=new Date(serviceDate)
    lundi.setDate(lundi.getDate()-joursAvantLundi)

    const ouverture=new Date(lundi)
    ouverture.setDate(ouverture.getDate()-7)
    ouverture.setHours(0,0,0,0)

    const joursAvantFermeture=[3,1,2,1][Math.floor(creneau/2)]
    const fermeture=new Date(serviceDate)
    fermeture.setDate(fermeture.getDate()-joursAvantFermeture)
    fermeture.setHours(15,0,0,0)
    return {ouverture,fermeture}
  }

  static isMidiBookingOpen(week,creneau,now=new Date()){
    if(!Number.isInteger(creneau) || creneau<0 || creneau>7) return false
    const {ouverture,fermeture}=this.midiBookingTimes(week,creneau)
    return now>=ouverture && now<fermeture
  }
}

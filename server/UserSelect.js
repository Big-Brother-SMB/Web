const User = require('./User.js');
const funcDB = require('./functionsDB.js');
const calendar = require('./midi/calendar.js');

// Choisit les élèves selon les points, les priorités et les amis.
class SelectionRun {
  constructor(usersList = []) {
    this.usersList = usersList;
  }

  searchAmi(uuid) {
    for (let i = 0; i < this.usersList.length; i++) {
      if (this.usersList[i].uuid === uuid) return this.usersList[i];
    }
    return null;
  }

  amisComplete(node, moi) {
    node.amis.forEach((a) => {
      if (a !== moi.uuid && !moi.amisEloigner.includes(a)) {
        moi.amisEloigner.push(a);
        const ami = this.searchAmi(a);
        if (ami !== null) this.amisComplete(ami, moi);
      }
    });
  }

  boucleInscription(inscrits, places) {
    let count = inscrits;
    bloc1: {
      while (count < places) {
        bloc2: {
          for (let i = 0; i < this.usersList.length; i++) {
            const candidate = this.usersList[i];
            if (candidate.pass === 0) {
              if (candidate.vipActif) {
                count++;
                candidate.pass = 1;
                break bloc2;
              }

              let amisAccepte = true;
              candidate.amisEloigner.forEach((a) => {
                const ami = this.searchAmi(a);
                if (ami && candidate.NumPlace < ami.NumPlace && ami.pass < 1) {
                  amisAccepte = false;
                }
              });

              let nbAmisNonInscrit = candidate.amisEloigner.length + 1;
              candidate.amisEloigner.forEach((a) => {
                const ami = this.searchAmi(a);
                if (ami && ami.pass >= 1) nbAmisNonInscrit--;
              });

              if (amisAccepte && nbAmisNonInscrit + count <= places) {
                count += nbAmisNonInscrit;
                candidate.pass = 1;
                candidate.amisEloigner.forEach((a) => {
                  const ami = this.searchAmi(a);
                  if (ami && ami.pass < 1) ami.pass = 1;
                });
                break bloc2;
              }
            }
          }
          break bloc1;
        }
      }
    }
    return count;
  }
}

class UserSelect {
  static setDB(_newdb) {
    // Utilisé au démarrage du site.
  }

  constructor(uuid, score, prio, amis, date, pass, vip) {
    this.uuid = uuid;
    this.score = score;
    this.prio = prio;
    this.amis = Array.isArray(amis) ? [...amis] : [];
    this.amisEloigner = [];
    this.date = new Date(date);
    // -1 = refusé ; 0 = en attente ; 1 = choisi ; 2 = déjà inscrit
    this.pass = pass;
    this.vip = vip;
    this.vipActif = vip;
    this.NumPlace = 0;
  }

  // Calcule qui est choisi sans modifier la base.
  static async computeSelection(semaine, creneau, { ISM = false, mealDateStr = null } = {}) {
    const infoRaw = await funcDB.getMidiInfo(semaine, creneau);
    const allDemandes = await funcDB.listMidiDemandes(semaine, creneau);

    // Ignore les réservations annulées.
    const listDemandes = allDemandes.filter((d) => d.statut !== 'ANNULEE');

    // Pour un créneau automatique, reprend les capacités proposées dans l'administration.
    const info = infoRaw || {
      semaine,
      creneau,
      places: creneau % 2 === 0 ? 30 : 120,
      prio: [],
      prio_mode: 0,
      perMin: 75,
      bonus_avance: 0,
    };

    const hasPlaceCap = info.places !== null && info.places !== undefined && Number(info.places) > 0;
    const places = hasPlaceCap ? Number(info.places) : Math.max(listDemandes.length, 1);

    let dateToday;
    if (mealDateStr) {
      dateToday = calendar.dateTimeFromStr(mealDateStr, 0, 0, 0);
    } else {
      const j = Math.floor(creneau / 2);
      try {
        dateToday = calendar.dateTimeFromStr(calendar.dateStrFromWeekAndJ(semaine, j), 0, 0, 0);
      } catch {
        dateToday = new Date();
      }
    }

    const birthday = calendar.getDateParts(dateToday).day;
    const birthmonth = calendar.getDateParts(dateToday).month;
    const prioList = Array.isArray(info.prio) ? info.prio : [];

    const usersList = [];
    for (const d of listDemandes) {
      const user = new User(d.uuid);
      const score = Number(await user.score) || 0;
      const classe = await user.classe;
      const groups = (await user.groups) || [];
      let prio = prioList.indexOf(classe) !== -1;

      let vip = false;
      if (await user.birthday == birthday && await user.birthmonth == birthmonth && !ISM) {
        vip = true;
      }
      groups.forEach((child) => {
        if (prioList.indexOf(child) !== -1) prio = true;
        if (child === 'VIP' && !ISM) vip = true;
      });

      const alreadySelected = (d.statut === 'SELECTIONNEE' || d.DorI == 1) && !ISM;
      const pass = alreadySelected ? 2 : 0;

      usersList.push(new UserSelect(d.uuid, score, prio, d.amis || [], d.date || new Date(), pass, vip));
    }

    const run = new SelectionRun(usersList);

    // Ajoute des points aux demandes faites à l'avance.
    const bonusAvance = Number(info.bonus_avance) || 0;
    if (bonusAvance !== 0) {
      for (const u of run.usersList) {
        if (u.date.getTime() < dateToday.getTime()) {
          u.score += bonusAvance;
        }
      }
    }

    // Garde seulement les amis qui ont aussi fait une demande.
    for (const u of run.usersList) {
      for (let a = u.amis.length - 1; a >= 0; a--) {
        if (u.amis[a] === u.uuid) {
          u.amis.splice(a, 1);
        } else if (run.searchAmi(u.amis[a]) === null) {
          u.amis.splice(a, 1);
          u.pass = -1;
        }
      }
    }

    // Traite d'abord les amis qui ont le moins de points.
    for (const u of run.usersList) {
      u.amis.sort((aUUID, bUUID) => {
        const a = run.searchAmi(aUUID);
        const b = run.searchAmi(bUUID);
        if (!a || !b) return 0;
        if (a.score < b.score) return -1;
        if (a.score > b.score) return 1;
        return 0;
      });
    }

    for (const u of run.usersList) {
      let vipMax = 4;
      for (const aUUID of u.amis) {
        const ami = run.searchAmi(aUUID);
        if (u.pass !== -1 && u.vip && vipMax > 0 && ami && ami.vipActif != 1) {
          ami.vipActif = true;
          vipMax--;
        }
      }
    }

    // Refuse les demandes avec des points négatifs, sauf les VIP.
    for (const u of run.usersList) {
      if (u.score < 0 && !u.vipActif) {
        u.pass = -1;
      }
    }

    // Classe les demandes selon les VIP, les points et l'heure d'envoi.
    run.usersList.sort((a, b) => {
      if (a.vipActif !== b.vipActif) return a.vipActif ? -1 : 1;
      if (a.score < b.score) return 1;
      if (a.score > b.score) return -1;
      if (a.date.getTime() < b.date.getTime()) return -1;
      if (a.date.getTime() > b.date.getTime()) return 1;
      return 0;
    });

    for (let idx = 0; idx < run.usersList.length; idx++) {
      run.amisComplete(run.usersList[idx], run.usersList[idx]);
      run.usersList[idx].NumPlace = idx;
    }

    // Donne la priorité si assez d'amis proches l'ont aussi.
    const perMin = info.perMin !== null && info.perMin !== undefined ? Number(info.perMin) : 75;
    for (const u of run.usersList) {
      if (u.amis.length === 0) continue;
      let nbAmisPrio = 0;
      for (const aUUID of u.amis) {
        const ami = run.searchAmi(aUUID);
        if (ami && ami.prio) nbAmisPrio++;
      }
      if (Math.ceil((nbAmisPrio / u.amis.length) * 100) >= perMin) {
        u.prio = true;
      }
    }

    if (info.prio_mode == 2) {
      for (const u of run.usersList) {
        if (!u.prio) u.pass = -1;
      }
    } else if (info.prio_mode == 3) {
      for (const u of run.usersList) {
        if (u.prio) u.pass = -1;
      }
    }

    let inscrits = 0;
    for (const u of run.usersList) {
      u.amisEloigner.forEach((aUUID) => {
        const ami = run.searchAmi(aUUID);
        if (ami && ami.pass === -1) u.pass = -1;
      });
      if (u.pass >= 1) inscrits++;
    }
    const dejaInscrits = inscrits;

    if (info.prio_mode == 1) {
      const wasEligible = run.usersList.map((u) => u.pass !== -1);
      for (const u of run.usersList) {
        if (!u.prio) u.pass = -1;
      }
      for (const u of run.usersList) {
        u.amisEloigner.forEach((aUUID) => {
          const ami = run.searchAmi(aUUID);
          if (ami && ami.pass === -1) u.pass = -1;
        });
      }
      inscrits = run.boucleInscription(inscrits, places);
      for (let i = 0; i < run.usersList.length; i++) {
        if (wasEligible[i] && run.usersList[i].pass === -1) {
          run.usersList[i].pass = 0;
        }
      }
    }

    inscrits = run.boucleInscription(inscrits, places);

    const selectedUuids = [];
    const newlySelectedUuids = [];
    const notSelectedUuids = [];
    let indicePointsMin = 1000;
    let invalidCount = 0;

    for (const u of run.usersList) {
      if (u.pass >= 1) {
        selectedUuids.push(u.uuid);
        if (u.pass === 1) newlySelectedUuids.push(u.uuid);
        if (u.score < indicePointsMin) indicePointsMin = u.score;
      } else {
        notSelectedUuids.push(u.uuid);
        if (u.pass === -1) invalidCount++;
      }
    }

    return {
      totalDemandes: run.usersList.length,
      inscrits,
      dejaInscrits,
      places,
      selectedUuids,
      newlySelectedUuids,
      notSelectedUuids,
      invalidCount,
      ism: run.usersList.length === 0 ? 0 : indicePointsMin,
    };
  }

  // Sert à l'aperçu du résultat dans la page admin.
  static async algoDeSelection(semaine, creneau, ISM) {
    try {
      const infoRaw = await funcDB.getMidiInfo(semaine, creneau);
      if (infoRaw == undefined && ISM) {
        return 'err';
      }
      const result = await UserSelect.computeSelection(semaine, creneau, { ISM: Boolean(ISM) });
      if (ISM) {
        return (
          `ISM: ${result.ism}pts<br>${result.inscrits}/${result.places} inscrits<br>` +
          `${result.invalidCount} demandes invalides<br>Appuyer pour relancer.`
        );
      }
      for (const uuid of result.newlySelectedUuids) {
        const user = new User(uuid);
        const infoD = await user.getMidiDemande(semaine, creneau);
        user.sendNotif('Accepter au foyer', 'Vous êtes accepté au foyer.', '/assets/pass/ok.png', 'pass');
        await user.setMidiDemande(semaine, creneau, infoD.amis || [], true, infoD.scan, undefined, {
          statut: 'SELECTIONNEE',
        });
      }
      return (
        `Fini, ${result.newlySelectedUuids.length} inscriptions<br>` +
        `il reste ${Math.max(0, result.places - result.inscrits)} places<br>Appuyer pour relancer.`
      );
    } catch (error) {
      console.error(error);
      console.log('error algo');
      return 'error algo';
    }
  }
}

module.exports = UserSelect;

const DAY_OFFSETS = [
  { label: 'Lundi', offset: 0 },
  { label: 'Mardi', offset: 1 },
  { label: 'Jeudi', offset: 3 },
  { label: 'Vendredi', offset: 4 },
]

const weekDateFormat = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
  year: "numeric",
})
const dayDateFormat = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
})

function addDaysYmd(ymd, delta) {
  const [y, m, d] = ymd.split('-').map(Number)
  const date = new Date(y, m - 1, d + delta)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function mondayOfToday() {
  const now = new Date()
  const offset = now.getDay() === 0 ? -6 : 1 - now.getDay()
  now.setDate(now.getDate() + offset)
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]))
}

export async function init(common) {
  if (common.admin_permission["foyer_repas"] == 0) {
    common.loadpage("/options")
    return
  }

  document.getElementById("btn_retour").classList.remove("cache")
  document.getElementById("btn_retour").setAttribute("url", "/admin/midi")

  const hub = document.querySelector(".carte-hub")
  const msgEl = document.getElementById("carteMsg")
  const showMsg = (text, isError = false) => {
    msgEl.className = "repas-notice carte-feedback " + (isError ? "repas-error" : "repas-success")
    msgEl.textContent = text
  }

  const navButtons = hub.querySelectorAll(".carte-nav-button")
  navButtons.forEach((button) => {
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-pressed") === "true") return
      showMsg("")
      navButtons.forEach((item) => {
        const selected = item === button
        item.setAttribute("aria-pressed", selected)
        document.getElementById(item.getAttribute("aria-controls")).hidden = !selected
      })
      if (button.dataset.tab === "menus") loadMenus()
      if (button.dataset.tab === "clotures") loadClosuresTab()
      if (button.dataset.tab === "acces") loadTokensTab()
    })
  })

  const startMondayInput = document.getElementById("startMondayInput")
  const optionTitle = document.getElementById("carteOptionTitle")
  const optionId = document.getElementById("optId")
  const optionDate = document.getElementById("optDate")
  const optionCategory = document.getElementById("optCat")
  const optionName = document.getElementById("optNom")
  const optionActive = document.getElementById("optActif")
  const cancelEdit = document.getElementById("btnCancelEdit")
  const grid = document.getElementById("menuGrid6w")
  hub.addEventListener("click", (event) => {
    const menu = event.target.closest(".carte-option-menu")
    grid.querySelectorAll(".carte-option-menu[open]").forEach((openMenu) => {
      if (openMenu !== menu) openMenu.open = false
    })
  })

  grid.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return
    const menu = event.target.closest(".carte-option-menu[open]")
    if (!menu) return
    event.preventDefault()
    menu.open = false
    menu.querySelector("summary").focus()
  })

  grid.addEventListener("focusout", (event) => {
    const menu = event.target.closest(".carte-option-menu[open]")
    if (menu && event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false
  })

  let menuLoading = false
  let menuReload = false

  startMondayInput.value = mondayOfToday()
  optionDate.value = startMondayInput.value

  function setOptionForm({ id, date, categorie = "PLAT", nom = "", actif = true }) {
    optionId.value = id ?? ""
    optionDate.value = date
    optionCategory.value = categorie
    optionName.value = nom
    optionActive.checked = actif
    cancelEdit.hidden = id == null
    optionTitle.textContent = id == null ? "Ajouter un choix" : "Modifier le choix"
  }

  async function loadMenus() {
    const startDate = startMondayInput.value || mondayOfToday()
    const day = new Date(startDate + "T12:00:00").getDay()
    const startMonday = addDaysYmd(startDate, -((day + 6) % 7))
    startMondayInput.value = startMonday
    if (menuLoading) {
      menuReload = true
      return
    }

    menuLoading = true
    grid.setAttribute("aria-busy", "true")
    const data = await common.socketAdminAsync("getMenuRange", { startDate: startMonday, weeks: 6 }).catch(() => null)
    menuLoading = false
    if (!hub.isConnected) return
    if (menuReload) {
      menuReload = false
      return loadMenus()
    }
    grid.setAttribute("aria-busy", "false")
    if (!data || data.error) {
      grid.innerHTML = '<p class="repas-notice repas-error">Impossible de charger les menus.</p>'
      return
    }
    const optionsByDate = new Map()
    ;(data.options || []).forEach((o) => {
      if (!optionsByDate.has(o.date)) optionsByDate.set(o.date, [])
      optionsByDate.get(o.date).push(o)
    })
    const closedMap = new Map((data.fermetures || []).map((f) => [f.date, f.motif || 'Fermé']))

    grid.innerHTML = ""

    for (let w = 0; w < 6; w++) {
      const weekMonday = addDaysYmd(startMonday, w * 7)
      const nextMonday = addDaysYmd(weekMonday, 7)
      const weekCard = document.createElement("section")
      weekCard.className = "carte-week"

      const header = document.createElement("div")
      header.className = "repas-row carte-week-header"
      const weekStart = new Date(weekMonday + "T12:00:00")
      const weekEnd = new Date(addDaysYmd(weekMonday, 6) + "T12:00:00")
      const weekTitle = document.createElement("h3")
      weekTitle.textContent = weekDateFormat.formatRange(weekStart, weekEnd)
      header.appendChild(weekTitle)
      const dupWeekBtn = document.createElement("button")
      dupWeekBtn.type = "button"
      dupWeekBtn.className = "carte-calendar-action"
      dupWeekBtn.textContent = "Copier vers la semaine suivante"
      dupWeekBtn.addEventListener("click", async () => {
        const res = await common.socketAdminAsync("duplicateMenuWeek", { sourceMonday: weekMonday, targetMonday: nextMonday })
        showMsg(res && res.ok ? `${res.copied} option(s) dupliquée(s).` : (res && res.error) || "Erreur", !(res && res.ok))
        loadMenus()
      })
      header.appendChild(dupWeekBtn)
      weekCard.appendChild(header)

      const weekGrid = document.createElement("div")
      weekGrid.className = "carte-week-grid"

      for (const dayDef of DAY_OFFSETS) {
        const dateStr = addDaysYmd(weekMonday, dayDef.offset)
        const box = document.createElement("div")
        const isClosed = closedMap.has(dateStr)
        box.className = "carte-day"

        const title = document.createElement("div")
        title.className = "repas-row carte-day-heading"
        const dayLabel = dayDateFormat.format(new Date(dateStr + "T12:00:00"))
        title.innerHTML = `<h4 class="carte-day-title">${dayDef.label} <time datetime="${dateStr}">${esc(dayLabel)}</time></h4>`
        const addBtn = document.createElement("button")
        addBtn.type = "button"
        addBtn.className = "carte-calendar-action carte-calendar-icon"
        addBtn.textContent = "+"
        addBtn.title = `Ajouter un choix pour le ${dayDef.label.toLowerCase()} ${dayLabel}`
        addBtn.setAttribute("aria-label", addBtn.title)
        addBtn.addEventListener("click", () => {
          setOptionForm({ date: dateStr, categorie: optionCategory.value })
          optionName.focus()
        })
        title.appendChild(addBtn)
        box.appendChild(title)

        if (isClosed) {
          const note = document.createElement("div")
          note.className = "carte-day-info"
          const reason = closedMap.get(dateStr)
          note.textContent = reason === "Fermé" ? reason : "Fermé · " + reason
          box.appendChild(note)
        }

        const opts = optionsByDate.get(dateStr) || []
        if (opts.length === 0 && !isClosed) {
          const empty = document.createElement("div")
          empty.className = "carte-day-empty"
          empty.textContent = "Aucun choix publié"
          box.appendChild(empty)
        }
        if (opts.length) {
          const choices = document.createElement("ul")
          choices.className = "carte-option-list"
          opts.forEach((opt) => {
            const row = document.createElement("li")
            row.className = "carte-option"
            const category = opt.categorie === "SANDWICH" ? "Sandwich" : "Plat"
            const reservations = Number(opt.reservationCount)
            const detail = [category]
            if (reservations > 0) detail.push(`${reservations} réservation${reservations > 1 ? "s" : ""}`)
            row.innerHTML = `<div class="carte-option-label"><div class="carte-option-name">${esc(opt.nom)}</div>` +
              `<div class="carte-option-meta">${detail.join(" · ")}` +
              (opt.actif ? "" : ' <span class="carte-option-status">Inactif</span>') +
              '</div></div>'

            const menu = document.createElement("details")
            menu.className = "carte-option-menu"
            const summary = document.createElement("summary")
            summary.className = "carte-calendar-action carte-calendar-icon"
            summary.setAttribute("aria-label", "Actions pour " + opt.nom)
            summary.title = "Actions"
            summary.textContent = "⋯"
            const actions = document.createElement("div")
            actions.className = "carte-option-actions"

            const editBtn = document.createElement("button")
            editBtn.type = "button"
            editBtn.textContent = "Modifier"
            editBtn.addEventListener("click", () => {
              menu.open = false
              setOptionForm(opt)
              optionName.focus()
            })

            const toggleBtn = document.createElement("button")
            toggleBtn.type = "button"
            toggleBtn.textContent = opt.actif ? "Désactiver" : "Activer"
            toggleBtn.addEventListener("click", async () => {
              menu.open = false
              summary.focus()
              const res = await common.socketAdminAsync("saveMenuOption", { ...opt, actif: !opt.actif })
              if (res && res.ok) {
                const warn = res.impactedReservations > 0 ? ` (attention : ${res.impactedReservations} réservation(s) existante(s))` : ""
                showMsg("Option mise à jour" + warn)
                loadMenus()
              } else {
                showMsg((res && res.error) || "Erreur", true)
              }
            })

            const delBtn = document.createElement("button")
            delBtn.type = "button"
            delBtn.className = "carte-option-delete"
            delBtn.textContent = "Supprimer"
            delBtn.addEventListener("click", async () => {
              menu.open = false
              summary.focus()
              const res = await common.socketAdminAsync("deleteMenuOption", { id: opt.id })
              if (res && res.deleted) {
                showMsg("Option supprimée.")
                loadMenus()
              } else {
                showMsg((res && res.message) || "Suppression impossible.", true)
              }
            })

            actions.appendChild(editBtn)
            actions.appendChild(toggleBtn)
            actions.appendChild(delBtn)
            menu.append(summary, actions)
            row.appendChild(menu)
            choices.appendChild(row)
          })
          box.appendChild(choices)

          const dupDayBtn = document.createElement("button")
          dupDayBtn.type = "button"
          dupDayBtn.className = "carte-calendar-action carte-day-duplicate"
          dupDayBtn.textContent = "Dupliquer ce jour…"
          dupDayBtn.addEventListener("click", async () => {
            const target = prompt("Dupliquer le menu du " + dateStr + " vers quelle date (YYYY-MM-DD) ?", addDaysYmd(dateStr, 7))
            if (!target) return
            const res = await common.socketAdminAsync("duplicateMenuDay", { sourceDate: dateStr, targetDate: target.trim() })
            showMsg(res && res.ok ? `${res.copied} option(s) copiée(s) vers ${target}.` : (res && res.error) || "Erreur", !(res && res.ok))
            loadMenus()
          })
          box.appendChild(dupDayBtn)
        }

        weekGrid.appendChild(box)
      }
      weekCard.appendChild(weekGrid)
      grid.appendChild(weekCard)
    }
  }

  document.getElementById("btnPrev6w").addEventListener("click", () => {
    startMondayInput.value = addDaysYmd(startMondayInput.value || mondayOfToday(), -7)
    loadMenus()
  })
  document.getElementById("btnNext6w").addEventListener("click", () => {
    startMondayInput.value = addDaysYmd(startMondayInput.value || mondayOfToday(), 7)
    loadMenus()
  })
  document.getElementById("btnRefreshMenus").addEventListener("click", loadMenus)
  startMondayInput.addEventListener("change", loadMenus)

  cancelEdit.addEventListener("click", () => {
    setOptionForm({ date: optionDate.value, categorie: optionCategory.value, actif: optionActive.checked })
    optionName.focus()
  })

  document.getElementById("optionForm").addEventListener("submit", async (e) => {
    e.preventDefault()
    const payload = {
      id: optionId.value || undefined,
      date: optionDate.value,
      categorie: optionCategory.value,
      nom: optionName.value.trim(),
      actif: optionActive.checked,
    }
    const res = await common.socketAdminAsync("saveMenuOption", payload)
    if (res && res.ok) {
      const warn = res.impactedReservations > 0 ? ` (attention : ${res.impactedReservations} réservation(s) existante(s) impactée(s))` : ""
      showMsg("Option enregistrée." + warn)
      setOptionForm({ date: payload.date, categorie: payload.categorie, actif: payload.actif })
      loadMenus()
    } else {
      showMsg((res && res.error) || "Erreur lors de l'enregistrement.", true)
    }
  })

  document.getElementById("btnDownloadCsvTpl").addEventListener("click", async () => {
    const csv = await common.socketAdminAsync("getMenuCsvTemplate", null)
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = "modele_menu_6semaines.csv"
    a.click()
    URL.revokeObjectURL(url)
  })

  const csvFileInput = document.getElementById("csvFileInput")
  document.getElementById("btnImportCsv").addEventListener("click", () => csvFileInput.click())
  csvFileInput.addEventListener("change", async (e) => {
    const file = e.target.files[0]
    if (!file) return
    const text = await file.text()
    const res = await common.socketAdminAsync("importMenuCsv", { csvText: text })
    if (res && res.ok) {
      let msg = `Import terminé : ${res.inserted} ajoutée(s), ${res.updated} mise(s) à jour.`
      if (res.errors && res.errors.length > 0) msg += ` Erreurs ignorées : ${res.errors.join(' | ')}`
      if (res.warnings && res.warnings.length > 0) msg += ` Avertissements : ${res.warnings.join(' | ')}`
      showMsg(msg, (res.errors && res.errors.length > 0))
      loadMenus()
    } else {
      showMsg("Import échoué : " + ((res && res.errors) ? res.errors.join(' | ') : "erreur inconnue"), true)
    }
    e.target.value = ""
  })

  // Jours fériés et fermetures
  async function loadClosuresTab() {
    const fBox = document.getElementById("fermeturesList")
    const lBox = document.getElementById("closureLogsBox")
    const [fermetures, logs] = await Promise.all([
      common.socketAdminAsync("getMidiFermetures", null).catch(() => null),
      common.socketAdminAsync("getClosureLogs", { limit: 40 }).catch(() => null),
    ])

    if (!Array.isArray(fermetures)) {
      fBox.innerHTML = '<p class="repas-notice repas-error">Impossible de charger les fermetures.</p>'
    } else if (fermetures.length === 0) {
      fBox.innerHTML = "<p class='carte-muted'>Aucune fermeture.</p>"
    } else {
      fBox.innerHTML = `<table class="repas-table"><thead><tr><th>Date</th><th>Motif</th><th>Actions</th></tr></thead><tbody>` +
        fermetures.map((f) => `<tr><td>${esc(f.date)}</td><td>${esc(f.motif)}</td><td><button type="button" class="btn repas-secondary" data-del-fermeture="${esc(f.date)}">Supprimer</button></td></tr>`).join("") +
        `</tbody></table>`
      fBox.querySelectorAll("[data-del-fermeture]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          await common.socketAdminAsync("removeMidiFermeture", { date: btn.getAttribute("data-del-fermeture") })
          showMsg("Fermeture supprimée.")
          loadClosuresTab()
        })
      })
    }

    if (!Array.isArray(logs)) {
      lBox.innerHTML = '<p class="repas-notice repas-error">Impossible de charger l’historique.</p>'
    } else if (logs.length === 0) {
      lBox.innerHTML = "<p class='carte-muted'>Aucun historique.</p>"
    } else {
      lBox.innerHTML = `<table class="repas-table"><thead><tr><th>Date</th><th>Service</th><th>Origine</th><th>Statut</th><th>Dem.</th><th>Sél.</th><th>Non sél.</th><th>Exécuté le</th></tr></thead><tbody>` +
        logs.map((l) => `<tr><td>${esc(l.date)}</td><td>${l.creneau % 2 === 0 ? '11h' : '12h'}</td><td>${esc(l.trigger_type)}</td><td>${esc(l.status)}</td><td>${l.total_demandes}</td><td>${l.total_selectionnes}</td><td>${l.total_non_selectionnes}</td><td>${esc(l.executed_at)}</td></tr>`).join("") +
        `</tbody></table>`
    }
  }

  document.getElementById("fermetureForm").addEventListener("submit", async (e) => {
    e.preventDefault()
    const res = await common.socketAdminAsync("addMidiFermeture", {
      date: document.getElementById("fermetureDate").value,
      motif: document.getElementById("fermetureMotif").value.trim() || "Jour férié / fermeture",
    })
    showMsg(res && res.ok ? "Fermeture enregistrée." : (res && res.error) || "Erreur", !(res && res.ok))
    document.getElementById("fermetureMotif").value = ""
    loadClosuresTab()
  })

  const today = new Date()
  document.getElementById("manualCloseDate").value =
    `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  document.getElementById("manualCloseForm").addEventListener("submit", async (e) => {
    e.preventDefault()
    const date = document.getElementById("manualCloseDate").value
    if (!date || !confirm("Clôturer définitivement la journée du " + date + " ?")) return
    const res = await common.socketAdminAsync("forceCloseMidiDay", { date }, 60000)
    if (res && res.ok) {
      const total = res.totals ? res.totals.totalGeneral : 0
      showMsg(`Journée ${date} clôturée (total retenu : ${total} repas).`)
    } else {
      showMsg((res && res.error) || "Erreur de clôture", true)
    }
    loadClosuresTab()
  })

  // Accès restauration
  function showCreatedToken(res) {
    const box = document.getElementById("newTokenBox")
    const fullUrl = window.location.origin + res.path
    box.innerHTML =
      `<code id="createdLinkCode">${esc(fullUrl)}</code> ` +
      `<button type="button" id="copyCreatedLink" class="btn repas-secondary">Copier</button>`
    box.hidden = false
    document.getElementById("copyCreatedLink").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(fullUrl)
        showMsg("Lien copié.")
      } catch {
        showMsg("Copie indisponible. Sélectionnez le lien pour le copier.", true)
      }
    })
  }

  async function loadTokensTab() {
    const tBox = document.getElementById("tokensList")
    const tokens = await common.socketAdminAsync("listRestaurationTokens", null).catch(() => null)

    if (!Array.isArray(tokens)) {
      tBox.innerHTML = '<p class="repas-notice repas-error">Impossible de charger les liens.</p>'
    } else if (tokens.length === 0) {
      tBox.innerHTML = "<p class='carte-muted'>Aucun lien.</p>"
    } else {
      tBox.innerHTML = `<table class="repas-table"><thead><tr><th>Libellé</th><th>Créé le</th><th>Dernier accès</th><th>État</th><th>Actions</th></tr></thead><tbody>` +
        tokens.map((t) => {
          const active = !t.revoked_at
          return `<tr>` +
            `<td>${esc(t.label)}</td>` +
            `<td>${esc(t.created_at)}</td>` +
            `<td>${esc(t.last_used_at || '—')}</td>` +
            `<td>${active ? '<span class="repas-badge repas-success">Actif</span>' : '<span class="repas-badge repas-error">Révoqué</span>'}</td>` +
            `<td>` + (active
              ? `<div class="repas-row"><button type="button" class="btn repas-secondary" data-rotate="${esc(t.id)}">Renouveler</button> <button type="button" class="btn repas-danger" data-revoke="${esc(t.id)}">Révoquer</button></div>`
              : '—') +
            `</td></tr>`
        }).join("") + `</tbody></table>`

      tBox.querySelectorAll("[data-revoke]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!confirm("Révoquer ce lien ?")) return
          await common.socketAdminAsync("revokeRestaurationToken", { id: btn.getAttribute("data-revoke") })
          showMsg("Lien révoqué.")
          loadTokensTab()
        })
      })
      tBox.querySelectorAll("[data-rotate]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!confirm("Renouveler ce lien ?")) return
          const res = await common.socketAdminAsync("rotateRestaurationToken", { id: btn.getAttribute("data-rotate") })
          if (res && res.ok) showCreatedToken(res)
          loadTokensTab()
        })
      })
    }
  }

  document.getElementById("tokenForm").addEventListener("submit", async (e) => {
    e.preventDefault()
    const label = document.getElementById("tokenLabelInput").value.trim() || "Équipe restauration"
    const res = await common.socketAdminAsync("createRestaurationToken", { label })
    if (res && res.ok) {
      showCreatedToken(res)
      document.getElementById("tokenLabelInput").value = ""
      showMsg("Nouveau lien externe généré.")
      loadTokensTab()
    } else {
      showMsg((res && res.error) || "Erreur", true)
    }
  })

  // Charge les menus au démarrage
  loadMenus()
}
